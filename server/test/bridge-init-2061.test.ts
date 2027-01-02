import assert from "node:assert/strict";
import { test } from "node:test";
import { AGENT_INIT_VERSION, ctxMention, type CtxGrant, type CtxGrantTarget, type EventInput } from "@hx-aioa/protocol";
import { messageInput } from "../src/api-events";
import { CtxService } from "../src/ctx/service";
import { agentInitText, inited, initOrigin, CURRENT_SESSION } from "../src/ctx/bridge-init";
import { OWNER_UID, chatCore } from "./chat-core";

// #2061 (议题 #28376 P0): 上游对话没收过初始化说明就只收到一句转述, 新接入的同事把正常工作当外部派单拒了
const WS = "w:team";
const G1 = "1001";
const ISSUER = "u_in";
const PEER = "u_two";
const ROUTE_ROOM = { action: "push", channels: ["ws"], reason: "测试" } as const;
const TARGET: CtxGrantTarget = { gateway: "gw", agentId: "a1", accountId: "acc", projectId: "p1" };
const tick = () => new Promise((r) => setTimeout(r, 30));

function setup() {
  const t = chatCore([ISSUER, PEER]);
  const ctx = new CtxService(t.sql, null, () => t.core);
  initOrigin.base = "https://aioa.example.com";
  const sent: { projectId?: string; accountId?: string; text: string }[] = [];
  let n = 0;
  const gateway = { plugin: "test", run: async (x: { projectId?: string; accountId?: string; text: string }) => (sent.push(x), { accountId: x.accountId ?? "acc", projectId: x.projectId ?? `p_new${n + 1}`, messageId: `m${++n}` }) };
  Object.assign(t.core, { ctx, config: { settings: async () => ({}) }, l2a: { aspects: (p: string) => (p === "agent.session.send" ? [gateway] : []) } });
  t.core.pipeline.onSaved = (ev) => ctx.onSaved(ev);
  t.projects.ensureWorkspace({ id: WS, name: "团队", createProject: "anyone", builtin: false, ord: 1 });
  for (const u of [ISSUER, PEER]) t.projects.joinWorkspace(WS, u, "member");
  t.projects.ensureProject({ id: "j:a", workspace: WS, name: "j:a", access: "workspace", status: "active", createdBy: OWNER_UID, created: 1, ord: 0 });
  t.projects.place(G1, "j:a", 0);
  const grant = async (name: string, more: Partial<CtxGrant>) => {
    const r = await ctx.store.issue(ISSUER, { kind: "cloud-user", name, product: "hark", scope: { kind: "room", channel: G1 }, perms: ["read"], mention: { mode: "all" }, ttlMs: 86_400_000 });
    ctx.store.update({ ...ctx.store.grant(r.grant.id)!, ...more });
    ctx.store.join(ctx.store.grant(r.grant.id)!);
    return r.grant.id;
  };
  const say = async (id: string, text: string) => {
    const input = messageInput({ text }) as EventInput;
    Object.assign(input, { channel: G1, mentions: [ctxMention(id)] });
    await t.core.pipeline.fromInput(input, { source: { id: `user:${PEER}`, name: PEER, type: "user" }, by: PEER } as never, ROUTE_ROOM);
    await tick();
  };
  return { ...t, ctx, grant, say, sent };
}

const LINE = /^u_two 在群「[^」]+」说: /;

test("接入说明直送过的对话: 只转一行, 不重复注入", async () => {
  const t = setup();
  const id = await t.grant("已接", { target: TARGET, delivered: 1, inits: ["p1"], told: { p1: { v: AGENT_INIT_VERSION } } }); // 已是最新版初始化 (#2350), 不补增量
  await t.say(id, "@已接 一");
  assert.match(t.sent[0]!.text, /^u_two 在群「[^」]+」说: 一$/);
});

test("从没初始化过的老对话: 第一句先带 agent-init 原文 (与会话派活同一份渲染), 再转这句; 补过一次不再带", async () => {
  const t = setup();
  const id = await t.grant("老接入", { target: { ...TARGET, projectId: "p_old" } });
  await t.say(id, "@老接入 二");
  await t.say(id, "@老接入 三");
  const want = await agentInitText(t.core, t.ctx.store.grant(id)!, "https://aioa.example.com", "");
  assert.ok(t.sent[0]!.text.startsWith(want), "原文一字不改不省");
  assert.match(want, /^你是 HX-AIOA \(服务地址 https:\/\/aioa\.example\.com\) 里的云 Agent "老接入"。以后我要你做的事都发在这个对话里/);
  assert.match(t.sent[0]!.text.slice(want.length + 2), LINE, "再转那一句");
  assert.match(t.sent[1]!.text, /^u_two 在群「[^」]+」说: 三$/, "同一对话补过一次就不再带");
  assert.deepEqual(t.ctx.store.grant(id)!.inits, ["p_old"]);
});

test("#2107 + #2415 直送过接入说明的桥接要新开对话 (改了网关账号 #640): 不再丢活, 先照重置接入的路自动重接 (新对话直送接入说明), 这句再进那个新对话", async () => {
  const t = setup();
  const { projectId: _p, ...moved } = { ...TARGET, accountId: "acc2" };
  const id = await t.grant("改目标", { target: moved, delivered: 1, inits: ["p1"] });
  await t.say(id, "@改目标 四");
  for (let i = 0; i < 100 && t.sent.length < 2; i++) await tick(); // 重接走一次动态导入与接入说明渲染, 比一跳久
  assert.equal(t.sent.length, 2, "先接入说明, 再这句");
  assert.equal(t.sent[0]!.accountId, "acc2");
  assert.equal(t.sent[0]!.projectId, undefined, "接入说明开新对话");
  assert.equal(t.sent[1]!.projectId, "p_new1", "这句进接入说明送到的新对话");
  assert.match(t.sent[1]!.text, /u_two 在群「[^」]+」说: 四$/);
  const g = t.ctx.store.grant(id)!;
  assert.equal(g.stale, undefined);
  assert.equal(g.anchor, "p_new1");
  assert.notEqual(t.ctx.store.bridgeLatestMany([id]).get(id)!.state, "failed");
});

test("#2107 旧接入换了范围 (议题回到群里 / 跟回): 活仍进接入说明送到的对话, 只转一行", async () => {
  const t = setup();
  const { moveBridge } = await import("../src/ctx/pool");
  const id = await t.grant("旧接入", { target: TARGET, delivered: 1, inits: ["p1"], anchor: "p1", told: { p1: { v: AGENT_INIT_VERSION } } });
  moveBridge(t.core, { ...t.ctx.store.grant(id)!, scope: { kind: "room", channel: G1, topic: 7 } }, G1);
  await t.say(id, "@旧接入 六");
  assert.equal(t.sent[0]!.projectId, "p1");
  assert.match(t.sent[0]!.text, /^u_two 在群「[^」]+」说: 六$/);
  assert.equal(t.ctx.store.grant(id)!.stale, undefined);
});

test("inited: 有 inits 只认 inits; 老令牌认接入直送的那个对话", () => {
  const g = { delivered: 1, target: TARGET } as CtxGrant;
  assert.equal(inited(g, "p1"), true);
  assert.equal(inited(g, "p2"), false);
  assert.equal(inited({ ...g, target: { gateway: "gw", agentId: "a1" } }, CURRENT_SESSION), true);
  assert.equal(inited({ ...g, delivered: undefined }, "p1"), false, "没直送过的老对话算没初始化");
  assert.equal(inited({ ...g, inits: ["p2"] }, "p1"), false);
});
