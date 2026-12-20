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
  assert.equal(store.text("ctx-grant"), PROMPT_DEFAULTS["ctx-grant"]);
  await store.set("ctx-grant", "令牌 {{token}}", "u_owner", 5);
  assert.equal(store.text("ctx-grant"), "令牌 {{token}}");
  assert.deepEqual([...s.m.keys()], ["prompt_overrides"]);
  const again = new PromptStore(s);
  assert.equal(again.text("ctx-grant"), PROMPT_DEFAULTS["ctx-grant"], "load 之前只有默认");
  await again.load();
  assert.deepEqual(again.items().find((i) => i.def.id === "ctx-grant")?.override, { text: "令牌 {{token}}", at: 5, by: "u_owner" });
  assert.equal(await again.reset("ctx-grant"), true);
  assert.equal(await again.reset("ctx-grant"), false, "没改过的恢复默认返回 false");
  assert.equal(again.text("ctx-grant"), PROMPT_DEFAULTS["ctx-grant"]);
});

test("覆盖存储: 存成与默认一样等于恢复默认; 列表带默认, 生效正文与预览", async () => {
  const store = new PromptStore(kv());
  await store.set("ctx-grant", PROMPT_DEFAULTS["ctx-grant"], "u");
  const item = store.items().find((i) => i.def.id === "ctx-grant")!;
  assert.equal(item.override, undefined);
  assert.equal(item.effective, item.default);
  assert.match(item.preview, /hxaioa ctx login https:\/\/aioa\.example\.com hxc_xxx/);
});

test("覆盖专属指令后版本变, Agent 会按 guide 帧重新拉取", async () => {
  const store = new PromptStore(kv());
  const before = agentGuide("https://h", "c1", "群", AGENT, undefined, undefined, [], store);
  await store.set("guide", `${PROMPT_DEFAULTS["guide"]}\n- 新规矩`, "u");
  const after = agentGuide("https://h", "c1", "群", AGENT, undefined, undefined, [], store);
  assert.notEqual(after.version, before.version);
  assert.ok(after.text.endsWith("- 新规矩") && after.text.includes(`(版本 ${after.version})`));
  await store.set("ctx-grant", "别的 {{token}}", "u");
  assert.equal(agentGuide("https://h", "c1", "群", AGENT, undefined, undefined, [], store).version, after.version, "改不进指令的提示词不动版本");
});

test("失效的覆盖: 注册表里没了或对不上现在的变量, 不生效, 列出来, 能清掉", async () => {
  const s = kv();
  s.m.set("prompt_overrides", { "setup-role-task": { text: "旧的一段", at: 1, by: "u" }, "ctx-connect-claude": { text: "没有令牌了", at: 2, by: "u" }, guide: { text: "新指令 {{install}}", at: 3, by: "u" } });
  const store = new PromptStore(s);
  await store.load();
  assert.equal(store.text("ctx-connect-claude"), PROMPT_DEFAULTS["ctx-connect-claude"], "缺必填变量的覆盖不生效");
  assert.equal(store.text("guide"), "新指令 {{install}}");
  const stale = store.stale();
  assert.deepEqual(stale.map((x) => x.id).sort(), ["ctx-connect-claude", "setup-role-task"]);
  assert.match(stale.find((x) => x.id === "setup-role-task")!.reason, /已经没有这条/);
  assert.match(stale.find((x) => x.id === "ctx-connect-claude")!.reason, /缺少必填变量/);
  assert.equal(store.items().find((i) => i.def.id === "ctx-connect-claude")!.override, undefined);
  assert.equal(await store.reset("setup-role-task"), true);
  assert.deepEqual(store.stale().map((x) => x.id), ["ctx-connect-claude"]);
});
