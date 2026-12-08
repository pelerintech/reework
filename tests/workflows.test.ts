// The CI contract: one verify run per pull request (drafts included), no duplicate run on
// main, package checks on the verified build, a release that only packages the merged tree,
// and a security scan that starts only after verify succeeded on a ready PR.
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parse } from "yaml";
import { describe, expect, it } from "vitest";

const ROOT = resolve(import.meta.dirname, "..");

interface Step {
  readonly name?: string;
  readonly run?: string;
  readonly uses?: string;
  readonly if?: string;
}

interface Job {
  readonly if?: string;
  readonly needs?: string | string[];
  readonly steps?: Step[];
}

interface Workflow {
  readonly on?: Record<string, unknown>;
  readonly concurrency?: {
    readonly group?: string;
    readonly "cancel-in-progress"?: boolean | string;
  };
  readonly jobs?: Record<string, Job>;
}

const workflow = (name: string): Workflow =>
  parse(readFileSync(join(ROOT, ".github/workflows", name), "utf8")) as Workflow;

const commands = (job: Job): string[] =>
  (job.steps ?? []).map((step) => step.run?.trim() ?? "").filter(Boolean);

const allCommands = (config: Workflow): string[] =>
  Object.values(config.jobs ?? {}).flatMap((job) => commands(job));

/** Index of the step whose command contains `text`; fails if there is no such step. */
const position = (steps: string[], text: string): number => {
  const index = steps.findIndex((command) => command.includes(text));
  expect(index, `missing step: ${text}`).toBeGreaterThanOrEqual(0);
  return index;
};

describe("CI verify workflow", () => {
  const ci = workflow("ci.yml");

  it("runs on pull requests only and skips docs-only changes", () => {
    expect(Object.keys(ci.on ?? {})).toEqual(["pull_request", "workflow_dispatch"]);
    const pullRequest = ci.on?.pull_request as {
      branches?: string[];
      types?: string[];
      "paths-ignore"?: string[];
    };
    expect(pullRequest.branches).toEqual(["main"]);
    // Opened covers drafts; ready_for_review re-verifies so the scan can follow.
    expect(pullRequest.types).toEqual(
      expect.arrayContaining(["opened", "synchronize", "reopened", "ready_for_review"]),
    );
    expect(pullRequest["paths-ignore"]).toEqual(
      expect.arrayContaining(["**/*.md", "docs/**", "reespec/**"]),
    );
  });

  it("verifies each pull request in one job with a single install", () => {
    expect(Object.keys(ci.jobs ?? {})).toEqual(["verify"]);
    expect(allCommands(ci).filter((command) => command.includes("pnpm install"))).toHaveLength(1);
  });

  it("checks the PR title before the fail-fast quality gates on one build", () => {
    const steps = commands(ci.jobs?.verify ?? {});
    const title = position(steps, "commitlint");
    expect(steps[title]).toContain("github.event.pull_request.title");

    const check = position(steps, "vp check");
    const build = position(steps, "pnpm build");
    const test = position(steps, "vp test --coverage");
    const dist = position(steps, "scripts/check-dist.mjs");
    const publint = position(steps, "publint");
    const attw = position(steps, "attw");
    const slow = position(steps, "test:slow");
    const smoke = position(steps, "pack-smoke");
    expect(title).toBeLessThan(check);
    expect(check).toBeLessThan(build);
    expect(build).toBeLessThan(test);
    expect(test).toBeLessThan(dist);
    expect(dist).toBeLessThan(publint);
    expect(publint).toBeLessThan(attw);
    expect(attw).toBeLessThan(slow);
    expect(slow).toBeLessThan(smoke);
  });

  it("includes draft pull requests and cancels superseded PR runs", () => {
    // Drafts emit the same pull_request events; the job must not filter them out.
    expect(ci.jobs?.verify?.if ?? "").not.toMatch(/draft/i);
    expect(ci.concurrency?.["cancel-in-progress"]).toBeTruthy();
    expect(ci.concurrency?.group).toContain("github.event.pull_request.number");
  });
});

describe("release workflow", () => {
  it("packages the merged tree without a second full test run", () => {
    const release = workflow("release.yml");
    const steps = allCommands(release);
    expect(steps.some((command) => command.includes("vp test"))).toBe(false);
    expect(steps).toContain("pnpm build");
    expect(steps.some((command) => command.includes("check:packages"))).toBe(true);
    expect(steps.some((command) => command.includes("smoke:pack"))).toBe(true);
  });
});

describe("security scan workflow", () => {
  it("scans ready pull requests only after verify succeeded", () => {
    const scan = workflow("reesec.yml");
    const trigger = scan.on?.workflow_run as { workflows?: string[]; types?: string[] };
    expect(trigger.workflows).toEqual(["CI"]);
    expect(trigger.types).toEqual(["completed"]);

    const gate = scan.jobs?.gate;
    expect(gate?.if).toContain("conclusion == 'success'");
    expect(commands(gate ?? {}).join("\n")).toContain(".draft");
    expect(scan.jobs?.reesec?.needs).toBe("gate");
    expect(scan.jobs?.reesec?.if).toContain("ready == 'true'");
  });
});
