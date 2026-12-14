import assert from "node:assert/strict";
import { test } from "node:test";
import { AGENT_NAME_MAX, PATH_PLUGIN_INSTALL, agentNameKey, parseManifest, pluginChannel, type ChatAgent, type CtxChatBots } from "@hx-aioa/protocol";
import { CTX_GRANT_ROUTES } from "../src/ctx/grants-api";
import { CTX_MENTION_ROUTES } from "../src/ctx/mention";
import { CtxService } from "../src/ctx/service";
import { PLUGIN_ROUTES } from "../src/plugins/api";
import { call, chatCore, ownerWho } from "./chat-core";

// 插件安装新建的定时巡群 Agent 也守同群不重名 (#598): 撞名时取不撞的名字, 不让安装失败
const ID = "hengxin666.demo";
const CH = pluginChannel(ID);

function fakeRegistry() {
  let n = 0;
  const key = () => ({ info: { id: `k${++n}` }, key: `secret${n}` });
  return { createSource: (s: object) => ({ ...s, id: `s${++n}` }), addKey: key, saveSource() {}, deleteKey() {}, deleteSource() {}, source: () => null, key: () => null };
}

function setup(agentName: string) {
  const t = chatCore();
  const m = parseManifest({ id: ID, name: "演示", version: "1.0.0", summary: "s", readme: "README.md", prompt: "prompt.md", group: { title: "演示" }, agent: { name: agentName, task: "看帖" } });
  if (typeof m === "string") throw new Error(m);
  const row = { meta: { id: ID, version: "1.0.0" }, manifest: m, prompt: "" };
  Object.assign(t.core, {
    ctx: new CtxService(t.sql, null, () => t.core),
    config: { settings: async () => ({}) },
    registry: fakeRegistry(),
    kernel: { get: () => row, usable: () => true, setEnabled: () => false },
    l2a: { unmet: () => [], aspects: () => [] },
    plugins: { get: () => undefined, list: () => [], save() {} },
  });
  // 已接入的令牌才占名 (#661)
  const grant = async (name: string) => {
    const r = await call(t.core, CTX_GRANT_ROUTES, ownerWho, "POST", "/api/v1/ctx-grants", { scope: { kind: "room", channel: CH }, perms: ["read"], kind: "local", name });
    const ctx = (t.core as unknown as { ctx: CtxService }).ctx;
    ctx.store.join(ctx.store.grant(r.body.grant.id)!);
    return r;
  };
  const install = () => call(t.core, PLUGIN_ROUTES, ownerWho, "POST", PATH_PLUGIN_INSTALL.replace("{id}", ID));
  const agents = () => (t.chats.chat(CH)?.agents ?? []) as ChatAgent[];
  const names = async () => {
    const r = (await call(t.core, CTX_MENTION_ROUTES, ownerWho, "GET", `/api/v1/chats/${CH}/ctx`)).body as CtxChatBots;
    return [...r.bots.map((b) => b.label), ...agents().map((a) => a.name)];
  };
  return { grant, install, agents, names };
}

test("群里已有在读的外接令牌 X 时, 装 agent.name 为 X 的插件成功, Agent 叫 X 2, 群里没有两个同名", async () => {
  const t = setup("X");
  assert.equal((await t.grant("X")).status, 200);
  assert.equal((await t.install()).status, 200);
  assert.equal(t.agents()[0]?.name, "X 2");
  const keys = (await t.names()).map(agentNameKey);
  assert.equal(new Set(keys).size, keys.length, `群里同名: ${keys.join(", ")}`);
});

test("群里没有同名时, 装出来的名字与清单一致", async () => {
  const t = setup("早报");
  assert.equal((await t.install()).status, 200);
  assert.equal(t.agents()[0]?.name, "早报");
});

test("清单名超过上限时截断, 加序号后也不超", async () => {
  const long = "字".repeat(AGENT_NAME_MAX + 5);
  const t = setup(long);
  assert.equal((await t.grant("字".repeat(AGENT_NAME_MAX))).status, 200);
  assert.equal((await t.install()).status, 200);
  const name = t.agents()[0]?.name ?? "";
  assert.ok([...name].length <= AGENT_NAME_MAX, `超长: ${name}`);
  assert.equal(name, `${"字".repeat(AGENT_NAME_MAX - 2)} 2`);
});

test("清单名只有空白时拒收, 首尾空白去掉", async () => {
  assert.equal(typeof parseManifest({ id: ID, name: "演示", version: "1.0.0", summary: "s", readme: "README.md", prompt: "prompt.md", group: { title: "演示" }, agent: { name: "  ", task: "看帖" } }), "string");
  const t = setup(" 早报 ");
  assert.equal((await t.install()).status, 200);
  assert.equal(t.agents()[0]?.name, "早报");
});
