import assert from "node:assert/strict";
import { test } from "node:test";
import type { ChatAgent } from "@hx-aioa/protocol";
import { agentGuide } from "../src/agent-prompt";
import { PROMPT_DEFAULTS } from "../src/prompts/defaults";
import { PromptStore } from "../src/prompts/store";

const AGENT: ChatAgent = { keyId: "k", sourceId: "s", name: "羊毛助手", reads: ["c1"], created: 1 };

function kv() {
  const m = new Map<string, unknown>();
  return { m, get: async <T>(k: string) => m.get(k) as T | undefined, put: async (k: string, v: unknown) => void m.set(k, v) } as never as { m: Map<string, unknown> } & ConstructorParameters<typeof PromptStore>[0];
}

test("覆盖存储: 存一个键, 有覆盖用覆盖, 恢复默认后回到默认, 重启后读回", async () => {
  const s = kv();
  const store = new PromptStore(s);
  assert.equal(store.text("setup-role-task"), PROMPT_DEFAULTS["setup-role-task"]);
  await store.set("setup-role-task", "你按定时干活。", "u_owner", 5);
  assert.equal(store.text("setup-role-task"), "你按定时干活。");
  assert.deepEqual([...s.m.keys()], ["prompt_overrides"]);
  const again = new PromptStore(s);
  assert.equal(again.text("setup-role-task"), PROMPT_DEFAULTS["setup-role-task"], "load 之前只有默认");
  await again.load();
  assert.deepEqual(again.items().find((i) => i.def.id === "setup-role-task")?.override, { text: "你按定时干活。", at: 5, by: "u_owner" });
  assert.equal(await again.reset("setup-role-task"), true);
  assert.equal(await again.reset("setup-role-task"), false, "没改过的恢复默认返回 false");
  assert.equal(again.text("setup-role-task"), PROMPT_DEFAULTS["setup-role-task"]);
});

test("覆盖存储: 存成与默认一样等于恢复默认; 列表带默认, 生效正文与预览", async () => {
  const store = new PromptStore(kv());
  await store.set("trigger-task", PROMPT_DEFAULTS["trigger-task"], "u");
  const item = store.items().find((i) => i.def.id === "trigger-task")!;
  assert.equal(item.override, undefined);
  assert.equal(item.effective, item.default);
  assert.equal(item.preview, "每轮任务: 整理最新帖子");
});

test("覆盖专属指令后版本变, Agent 会按 guide 帧重新拉取", async () => {
  const store = new PromptStore(kv());
  const before = agentGuide("https://h", "c1", "群", AGENT, undefined, undefined, [], store);
  await store.set("chat-agent-guide", `${PROMPT_DEFAULTS["chat-agent-guide"]}\n- 新规矩`, "u");
  const after = agentGuide("https://h", "c1", "群", AGENT, undefined, undefined, [], store);
  assert.notEqual(after.version, before.version);
  assert.ok(after.text.endsWith("- 新规矩") && after.text.includes(`(版本 ${after.version})`));
  await store.set("setup-role-task", "别的提示词", "u");
  assert.equal(agentGuide("https://h", "c1", "群", AGENT, undefined, undefined, [], store).version, after.version, "改不进指令的提示词不动版本");
});
