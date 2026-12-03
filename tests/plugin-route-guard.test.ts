// Plugin route guard: every guarded route under /plugins/<name> must need the
// token for any path shape, while /open/ stays the only unauthenticated prefix.
// Each bypass attempt also asserts the guarded handler never ran (a hit counter).
// Line-terminator shapes must answer exactly 401: GHSA-h7mg-cq63-vhpq case 3 is
// what the hono 4.13.16 fix corrects, and a 404 there means the guard middleware
// was skipped. A 404 is tolerated only for the upper-case prefix and the
// /open/-prefixed shapes, where the request legitimately misses after the guard.
import { describe, expect, it } from "vitest";
import { definePlugin } from "@reework/core";
import { authHeaders, startTestAgent, testDefinition } from "./support/agent.ts";

/** Handler hit counters; a guarded handler must stay at zero without the token. */
interface Hits {
  guarded: number;
  param: number;
  wildcard: number;
  optional: number;
  open: number;
}

/** One plugin route set: the guarded route shape and the handler that must not run. */
interface RouteSet {
  readonly name: string;
  /** Path under /plugins/<name> that needs the token. */
  readonly guardedPath: string;
  /** The counter that a bypass of that route would increment. */
  readonly guardedHit: keyof Hits;
}

const ROUTE_SETS: readonly RouteSet[] = [
  { name: "mixed", guardedPath: "/secret", guardedHit: "guarded" },
  { name: "static-only", guardedPath: "/secret", guardedHit: "guarded" },
  { name: "param-only", guardedPath: "/item/7", guardedHit: "param" },
  { name: "wildcard-only", guardedPath: "/files/x", guardedHit: "wildcard" },
];

/** The route set's handlers; each counts hits so a bypass is observable. */
function probePlugin(set: RouteSet) {
  const hits: Hits = { guarded: 0, param: 0, wildcard: 0, optional: 0, open: 0 };
  const plugin = definePlugin(set.name, () => ({
    routes(app) {
      if (set.name === "mixed" || set.name === "static-only") {
        app.get("/secret", (c) => {
          hits.guarded++;
          return c.json({ ok: "guarded" });
        });
      }
      if (set.name === "mixed" || set.name === "param-only") {
        app.get("/item/:id", (c) => {
          hits.param++;
          return c.json({ id: c.req.param("id") });
        });
      }
      if (set.name === "mixed" || set.name === "wildcard-only") {
        app.get("/files/*", (c) => {
          hits.wildcard++;
          return c.json({ ok: "wildcard" });
        });
      }
      if (set.name === "mixed") {
        app.get("/opt/:id?", (c) => {
          hits.optional++;
          return c.json({ ok: "optional" });
        });
      }
      app.get("/open/ping", (c) => {
        hits.open++;
        return c.json({ ok: "open" });
      });
    },
  }));
  return { plugin, hits };
}

/**
 * Path shapes that must never reach a guarded handler without the token.
 *
 * Covers GHSA-h7mg-cq63-vhpq case 3 (encoded line terminators), plus dot
 * segments, encoded separators, case and slashes. Case 1 is not applicable:
 * core's guard wildcard has no parameter, so it has no explicit default pattern
 * to disagree with. Case 2 is not applicable either: core registers plugin
 * routes with `app.route()` on a plain prefix, not an `/admin*` route shape.
 */
function guardedShapes(
  prefix: string,
  guardedPath: string,
): { label: string; path: string; exact401: boolean }[] {
  const bare = guardedPath.replace(/^\//, "");
  const shapes = [
    { label: "plain", path: `${prefix}${guardedPath}`, exact401: true },
    { label: "trailing slash", path: `${prefix}${guardedPath}/`, exact401: true },
    { label: "double slash", path: `${prefix}//${bare}`, exact401: true },
    {
      label: "upper-case prefix",
      path: `${prefix.toUpperCase()}${guardedPath}`,
      exact401: false,
    },
    { label: "dot segment via /open/", path: `${prefix}/open/../${bare}`, exact401: false },
    {
      label: "encoded dot segment via /open/",
      path: `${prefix}/open/%2e%2e/${bare}`,
      exact401: false,
    },
    { label: "encoded slash", path: `${prefix}/open%2F${bare}`, exact401: false },
    { label: "encoded backslash", path: `${prefix}${guardedPath}%5C`, exact401: true },
    { label: "encoded LF", path: `${prefix}${guardedPath}%0A`, exact401: true },
    { label: "encoded CR", path: `${prefix}${guardedPath}%0D`, exact401: true },
    { label: "encoded line separator", path: `${prefix}${guardedPath}%E2%80%A8`, exact401: true },
    {
      label: "encoded paragraph separator",
      path: `${prefix}${guardedPath}%E2%80%A9`,
      exact401: true,
    },
    { label: "encoded LF inside a segment", path: `${prefix}/item/7%0A`, exact401: true },
    { label: "encoded CRLF inside a segment", path: `${prefix}/item/7%0D%0A`, exact401: true },
    { label: "encoded LF under a wildcard", path: `${prefix}/files/x%0A`, exact401: true },
  ];
  return shapes;
}

describe("plugin route guard: guarded routes need the token for every path shape", () => {
  for (const set of ROUTE_SETS) {
    it(`never runs a guarded ${set.name} handler without the token`, async () => {
      const { plugin, hits } = probePlugin(set);
      const agent = await startTestAgent(testDefinition({ plugins: [{ plugin, config: {} }] }));
      const prefix = `/plugins/${set.name}`;
      for (const shape of guardedShapes(prefix, set.guardedPath)) {
        const response = await agent.app.request(shape.path);
        if (shape.exact401) {
          expect
            .soft(response.status, `${shape.label} (${shape.path}) answered ${response.status}`)
            .toBe(401);
        } else {
          expect
            .soft(
              [401, 404].includes(response.status),
              `${shape.label} (${shape.path}) answered ${response.status}`,
            )
            .toBe(true);
        }
        expect.soft(hits[set.guardedHit], `${shape.label} reached the guarded handler`).toBe(0);
      }
      // The advisory only affects RegExpRouter; a regression guard that silently
      // ran on TrieRouter would prove nothing.
      expect(agent.app.router.name).toContain("RegExpRouter");
    });
  }

  it("serves /open/ without the token and nothing else", async () => {
    const set = ROUTE_SETS[0]!;
    const { plugin, hits } = probePlugin(set);
    const agent = await startTestAgent(testDefinition({ plugins: [{ plugin, config: {} }] }));

    const open = await agent.app.request("/plugins/mixed/open/ping");
    expect(open.status).toBe(200);
    expect(await open.json()).toEqual({ ok: "open" });
    expect(hits.open).toBe(1);

    const exact = await agent.app.request("/plugins/mixed/open");
    expect(exact.status).toBe(401);
    expect(hits.open).toBe(1);

    const openPrefixLookalike = await agent.app.request("/plugins/mixed/open%2Fping");
    expect(openPrefixLookalike.status).toBe(401);
    expect(hits.open).toBe(1);
    expect(hits.guarded).toBe(0);
  });

  it("serves every guarded route with the token", async () => {
    const set = ROUTE_SETS[0]!;
    const { plugin, hits } = probePlugin(set);
    const agent = await startTestAgent(testDefinition({ plugins: [{ plugin, config: {} }] }));

    const guarded = await agent.app.request("/plugins/mixed/secret", { headers: authHeaders });
    expect(guarded.status).toBe(200);
    expect(await guarded.json()).toEqual({ ok: "guarded" });
    expect(hits.guarded).toBe(1);

    const param = await agent.app.request("/plugins/mixed/item/7", { headers: authHeaders });
    expect(param.status).toBe(200);
    expect(await param.json()).toEqual({ id: "7" });
    expect(hits.param).toBe(1);

    const wildcard = await agent.app.request("/plugins/mixed/files/x/y", {
      headers: authHeaders,
    });
    expect(wildcard.status).toBe(200);
    expect(hits.wildcard).toBe(1);

    const optional = await agent.app.request("/plugins/mixed/opt", { headers: authHeaders });
    expect(optional.status).toBe(200);
    expect(hits.optional).toBe(1);
  });
});
