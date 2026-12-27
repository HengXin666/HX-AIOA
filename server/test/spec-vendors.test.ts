import assert from "node:assert/strict";
import { test } from "node:test";
import { PATH_PROMPT_MODELS, SPEC_DEFAULT, SPEC_HARK, vendorChanged, vendorKey, vendorModel, vendorSteps, type SpecModelsState } from "@hx-aioa/protocol";
import { handleHttp } from "../src/api";
import type { Core, Principal } from "../src/core";
import { agentBook, DEFAULT_BOOK } from "../src/prompts/book";
import { PromptStore } from "../src/prompts/store";
import { OWNER_UID } from "./chat-core";

// 按厂商特化 (#2049 方案 C): 提示词页左边选厂商, 改一步只对这个厂商生效; 发给 Agent 的提示词按授权的种类与产品取
const BASE = "https://hub.test";
const OWNER: Principal = { owner: true };
const HARK = vendorKey("cloud", "hark");
const CODEX = vendorKey("local", "codex");
const MUSE = vendorKey("cloud", "muse");
const BOT = "connect-parts#bot";

function hub() {
  const m = new Map<string, unknown>();
  const prompts = new PromptStore({ get: async <T>(k: string) => m.get(k) as T | undefined, put: async (k: string, v: unknown) => void m.set(k, v) } as never);
  const core = { prompts, l2a: { routes: () => [], grants: () => false }, registry: { allow: () => true }, sockets: { toV1Clients: () => undefined }, users: { ownerId: () => OWNER_UID } } as unknown as Core;
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await handleHttp(core, new Request(BASE + path, { method, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) }), OWNER);
    return { status: res.status, body: (await res.json()) as Record<string, unknown> };
  };
  return { prompts, call };
}
const stepPath = (v: string, step: string) => `/api/v1/prompt-vendors/${encodeURIComponent(v)}/steps/${encodeURIComponent(step)}`;
const bodyOf = (p: PromptStore, g: { kind: "local" | "cloud-user"; product: string }) => agentBook(p, g as never).text("connect-parts");

test("厂商收哪些步: 云 Agent 是网页指引一套, 本地专用写法只嵌任务段, 通用的带全部片段", () => {
  assert.ok(vendorSteps(HARK).includes("cloud-user") && vendorSteps(HARK).includes(BOT));
  assert.deepEqual(vendorSteps(CODEX), ["ctx-connect-codex", "connect-parts#task", "agent-kb-guide", "agent-workspaces", "agent-workspace-line"]);
  // 只列这个厂商真会收到的: Hark 适配器不给「与 Hark 交流的指南」(#1167), 别的云 Agent 给
  assert.ok(!vendorSteps(HARK).includes("agent-hark-guide"));
  assert.ok(vendorSteps(vendorKey("cloud", "grok")).includes("agent-hark-guide"));
  assert.ok(vendorSteps(HARK).includes("agent-setup-hxoa") && vendorSteps(HARK).includes("agent-workspaces"));
  assert.ok(vendorSteps(vendorKey("local", "opencode")).includes("ctx-grant"));
  assert.deepEqual(vendorSteps("bad"), []);
});

test("预设绑定: Hark 默认吃 Hark 特化, 别的厂商仍是默认; 页面状态带上每个厂商用的模型", async () => {
  const h = hub();
  const st = (await h.call("GET", PATH_PROMPT_MODELS)).body as unknown as SpecModelsState;
  assert.equal(st.vendors[HARK], SPEC_HARK);
  assert.equal(st.vendors[CODEX], SPEC_DEFAULT);
  assert.deepEqual(vendorChanged({ active: SPEC_DEFAULT, models: [] }, HARK).map((c) => c.step).sort(), ["connect-parts#bot", "connect-parts#listen"]);
  assert.match(bodyOf(h.prompts, { kind: "cloud-user", product: "hark" }), /回复先给结论再给细节/);
  assert.doesNotMatch(bodyOf(h.prompts, { kind: "cloud-user", product: "muse" }), /回复先给结论再给细节/);
});

test("只给 Muse 改一步: 自动建 Muse 自己的模型并绑上, Muse 收到改后的, Hark 与 Codex 不变; 还原回到继承的", async () => {
  const h = hub();
  const before = { hark: bodyOf(h.prompts, { kind: "cloud-user", product: "hark" }), codex: bodyOf(h.prompts, { kind: "local", product: "codex" }) };
  const put = await h.call("PUT", stepPath(MUSE, BOT), { text: "- 你是 Muse, 只在被 @ 时回复。MUSE-ONLY" });
  assert.equal(put.status, 200, JSON.stringify(put.body));
  const st = put.body.state as SpecModelsState;
  const own = st.models.find((m) => m.vendor === MUSE)!;
  assert.equal(st.vendors[MUSE], own.id);
  assert.deepEqual(Object.keys(own.steps), [BOT]);
  assert.match(bodyOf(h.prompts, { kind: "cloud-user", product: "muse" }), /MUSE-ONLY/);
  assert.equal(bodyOf(h.prompts, { kind: "cloud-user", product: "hark" }), before.hark);
  assert.equal(bodyOf(h.prompts, { kind: "local", product: "codex" }), before.codex);
  // 第二次改同一个厂商不再建模型
  await h.call("PUT", stepPath(MUSE, "agent-kb-guide"), { text: "KB-MUSE" });
  assert.equal(((await h.call("GET", PATH_PROMPT_MODELS)).body as unknown as SpecModelsState).models.length, 1);
  assert.equal((await h.call("DELETE", stepPath(MUSE, BOT))).status, 200);
  assert.doesNotMatch(bodyOf(h.prompts, { kind: "cloud-user", product: "muse" }), /MUSE-ONLY/);
  assert.equal((await h.call("DELETE", stepPath(CODEX, BOT))).status, 404, "没给 Codex 改过");
});

test("改 Hark 继承 Hark 特化; 收不到的步与坏厂商拒收, 拒收时不留空模型", async () => {
  const h = hub();
  const ok = await h.call("PUT", stepPath(HARK, "agent-kb-guide"), { text: "KB-HARK" });
  assert.equal(ok.status, 200);
  const st = ok.body.state as SpecModelsState;
  assert.equal(st.models[0]!.extends, SPEC_HARK, "继承 Hark 原来用的");
  assert.match(bodyOf(h.prompts, { kind: "cloud-user", product: "hark" }), /回复先给结论再给细节/, "Hark 特化的改写还在");
  assert.equal(vendorModel({ active: SPEC_DEFAULT, models: st.models, vendors: { [HARK]: st.models[0]!.id } }, HARK), st.models[0]!.id);
  assert.equal((await h.call("PUT", stepPath(CODEX, "cloud-user"), { text: "x" })).status, 400);
  assert.equal((await h.call("PUT", stepPath("nope", BOT), { text: "x" })).status, 404);
  const n = ((await h.call("GET", PATH_PROMPT_MODELS)).body as unknown as SpecModelsState).models.length;
  assert.equal(n, 1);
});

test("单测里的假书 (没有 forAgent) 照旧用它自己", () => {
  assert.equal(agentBook(DEFAULT_BOOK, { kind: "local", product: "codex" }), DEFAULT_BOOK);
});
