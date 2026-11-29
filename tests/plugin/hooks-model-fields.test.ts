import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { definePlugin, defineTool, section, Type } from "@reework/core";
import type { AgentDefinition, PluginHooks } from "@reework/core";
import { startTestAgent } from "../support/agent.ts";
import { offeredTools, startFakeLlm, systemText } from "../support/fake-llm.ts";
import type { FakeLlm, FakeReply } from "../support/fake-llm.ts";

const KEY_ENV = "REEWORK_TEST_LLM_KEY";
beforeEach(() => {
  process.env[KEY_ENV] = "k";
});
afterEach(() => {
  delete process.env[KEY_ENV];
});

type HookMessage = Parameters<
  NonNullable<PluginHooks["beforeModelRequest"]>
>[0]["messages"][number];

interface Harness {
  readonly llm: FakeLlm;
  readonly submit: (text: string) => Promise<void>;
}

/** An agent with one tool and one section, plus the hooks given. */
async function agentWith(
  hooks: readonly PluginHooks[] = [],
  script: readonly FakeReply[] = [{ text: "ok" }],
): Promise<Harness> {
  const llm = await startFakeLlm();
  llm.script(...script);
  const base = definePlugin("base", () => ({
    tools: [
      defineTool({
        name: "echo",
        description: "Echo.",
        parameters: Type.Object({ text: Type.String() }),
        async execute(args) {
          return `echo:${args.text}`;
        },
      }),
    ],
    sections: [section("alpha", () => "ALPHA-SECTION", { tag: false })],
  }));
  const def: AgentDefinition = {
    name: "fields",
    model: { provider: { baseUrl: llm.url, apiKeyEnv: KEY_ENV }, modelId: "m1" },
    plugins: [
      { plugin: base, config: {} },
      ...hooks.map((hook, index) => ({
        plugin: definePlugin(`hook${index}`, () => ({ hooks: hook })),
        config: {},
      })),
    ],
    channels: [],
    mission: { role: "MISSION-MARKER: you are a probe.", tools: ["echo"] },
  };
  const agent = await startTestAgent(def, { models: undefined });
  const { id } = await agent.host.createConversation();
  return {
    llm,
    submit: async (text) => {
      await agent.host.submitInput(id, text, { wait: true });
    },
  };
}

describe("plugin hook semantics: beforeModelRequest keeps the durable message fields", () => {
  it("sends the system prompt and every tool when a hook returns its input unchanged", async () => {
    const seen: HookMessage[] = [];
    const withHook = await agentWith([
      {
        async beforeModelRequest({ messages }) {
          seen.push(...messages);
          return { messages };
        },
      },
    ]);
    await withHook.submit("go");

    const plain = await agentWith();
    await plain.submit("go");

    const request = withHook.llm.requests[0]!;
    expect(systemText(request)).toContain("MISSION-MARKER");
    expect(systemText(request)).toContain("ALPHA-SECTION");
    expect(offeredTools(request)).toEqual(["echo"]);
    expect(request.body.messages).toEqual(plain.llm.requests[0]!.body.messages);
    expect(request.body.tools).toEqual(plain.llm.requests[0]!.body.tools);

    const system = seen.find((message) => message.role === "system");
    expect(system?.sections).toMatchObject({
      mission: "MISSION-MARKER: you are a probe.",
      alpha: "ALPHA-SECTION",
    });
    expect(system?.toolsAdded?.map((tool) => tool.name)).toEqual(["echo"]);
    expect(system?.toolsRemoved ?? []).toEqual([]);
    expect(typeof system?.timestamp).toBe("number");
  });

  it("keeps the sections and tools when a hook rewrites the system text without carrying them", async () => {
    const withHook = await agentWith([
      {
        async beforeModelRequest({ messages }) {
          return {
            messages: messages.map((message) =>
              message.role === "system"
                ? {
                    role: "system" as const,
                    content: `${typeof message.content === "string" ? message.content : ""}\nEDITED-SYSTEM`,
                  }
                : message,
            ),
          };
        },
      },
    ]);
    await withHook.submit("go");

    const request = withHook.llm.requests[0]!;
    const text = systemText(request);
    expect(text).toContain("MISSION-MARKER");
    expect(text).toContain("ALPHA-SECTION");
    expect(text).toContain("EDITED-SYSTEM");
    expect(offeredTools(request)).toEqual(["echo"]);
  });

  it("keeps the sections and tools when a hook copies the system message and rewrites its text", async () => {
    const withHook = await agentWith([
      {
        async beforeModelRequest({ messages }) {
          return {
            messages: messages.map((message) =>
              message.role === "system"
                ? {
                    ...message,
                    content: `${
                      typeof message.content === "string"
                        ? message.content
                        : JSON.stringify(message.content)
                    }\nEDITED-SYSTEM`,
                  }
                : message,
            ),
          };
        },
      },
    ]);
    await withHook.submit("go");

    const request = withHook.llm.requests[0]!;
    expect(systemText(request)).toContain("ALPHA-SECTION");
    expect(systemText(request)).toContain("EDITED-SYSTEM");
    expect(offeredTools(request)).toEqual(["echo"]);
  });

  it("carries system, user and assistant fields across a hook chain", async () => {
    const seen: HookMessage[] = [];
    const withHook = await agentWith(
      [
        {
          async beforeModelRequest({ messages }) {
            return {
              messages: messages.map((message) =>
                message.role === "assistant" && Array.isArray(message.content)
                  ? { ...message, content: [...message.content, { type: "text", text: "EDITED" }] }
                  : message,
              ),
            };
          },
        },
        {
          async beforeModelRequest({ messages }) {
            seen.push(...messages);
            return { messages };
          },
        },
      ],
      [{ toolCall: { name: "echo", args: { text: "hi" } } }, { text: "ok" }],
    );
    await withHook.submit("go");

    const system = seen.find((message) => message.role === "system");
    expect(system?.sections).toMatchObject({ alpha: "ALPHA-SECTION" });
    expect(system?.toolsAdded?.map((tool) => tool.name)).toEqual(["echo"]);
    expect(typeof system?.timestamp).toBe("number");

    const user = seen.find((message) => message.role === "user");
    expect(typeof user?.timestamp).toBe("number");

    const assistant = seen.filter((message) => message.role === "assistant").at(-1);
    expect(assistant?.api).toBe("openai-completions");
    expect(assistant?.provider).toBe("reework.custom");
    expect(assistant?.model).toBe("m1");
    expect(assistant?.stopReason).toBe("toolUse");
    expect(typeof assistant?.timestamp).toBe("number");
    expect(assistant?.usage).toMatchObject({
      input: expect.any(Number),
      output: expect.any(Number),
      totalTokens: expect.any(Number),
    });

    const content = assistant?.content;
    const call = Array.isArray(content)
      ? content.find((block) => block.type === "toolCall")
      : undefined;
    expect(call).toMatchObject({ name: "echo", args: { text: "hi" } });
  });

  it("carries tool-result details and usage across a hook chain", async () => {
    const seen: HookMessage[] = [];
    const llm = await startFakeLlm();
    llm.script({ toolCall: { name: "ledger", args: {} } }, { text: "ok" });
    const ledger = definePlugin("ledger", () => ({
      tools: [
        defineTool({
          name: "ledger",
          description: "Return a result with details.",
          parameters: Type.Object({}),
          async execute() {
            return { output: "ledger done", details: { note: "kept" } };
          },
        }),
      ],
    }));
    const def: AgentDefinition = {
      name: "ledger",
      model: { provider: { baseUrl: llm.url, apiKeyEnv: KEY_ENV }, modelId: "m1" },
      plugins: [
        { plugin: ledger, config: {} },
        {
          plugin: definePlugin("first", () => ({
            hooks: {
              async beforeModelRequest({ messages }) {
                return { messages };
              },
            },
          })),
          config: {},
        },
        {
          plugin: definePlugin("second", () => ({
            hooks: {
              async beforeModelRequest({ messages }) {
                seen.push(...messages);
                return { messages };
              },
            },
          })),
          config: {},
        },
      ],
      channels: [],
      mission: { role: "MISSION-MARKER: you are a probe.", tools: ["ledger"] },
    };
    const agent = await startTestAgent(def, { models: undefined });
    const { id } = await agent.host.createConversation();
    await agent.host.submitInput(id, "go", { wait: true });

    const result = seen.filter((message) => message.role === "toolResult").at(-1);
    expect(result?.toolName).toBe("ledger");
    expect(result?.details).toMatchObject({ note: "kept" });
    expect(typeof result?.timestamp).toBe("number");
  });
});
