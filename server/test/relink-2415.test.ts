import assert from "node:assert/strict";
import { test } from "node:test";
import { ctxMention, ctxOnlineOf, RELINK_PENDING, type CtxChatBots, type CtxGrant, type CtxGrantTarget, type EventInput } from "@hx-aioa/protocol";
import { messageInput } from "../src/api-events";
import { CtxService } from "../src/ctx/service";
import { initOrigin } from "../src/ctx/bridge-init";
import { OFF_ANCHOR_HUMAN, WHY_LOST } from "../src/ctx/bridge-anchor";
import { CTX_GRANT_ROUTES } from "../src/ctx/grants-api";
import { CTX_RELINK_ROUTES, relinkDue } from "../src/ctx/relink";
import { mentionStatus } from "../src/ctx/grant-points";
import { OWNER_UID, call, chatCore, memberWho } from "./chat-core";

// #2415 (群 100008 测试议题 #35670): 人 @ 一个接入说明对话已不在的桥接 Agent, 改前一个字不发, 红字让人去跑 hxaioa ctx dispatch, 右栏还写在线 · 待命。
// 改后: 服务端照重置接入的路自动重接 (同一令牌, 同一网关账号新开对话直送接入说明) 再把这条送进新对话; 重接没成才给人话原因, 标需重接, 投递状态带 "重接" 按钮
const WS = "w:team";
const G1 = "1001";
const ISSUER = "u_in";
const PEER = "u_two";
const ROUTE_ROOM = { action: "push", channels: ["ws"], reason: "测试" } as const;
// 老令牌: 直送过接入说明, 但没记 anchor / inits, 接入目标的对话也被清掉了 (换过议题或回过群), 就是截图里的 WHY_LOST
const LOST: CtxGrantTarget = { gateway: "gw", agentId: "a1", accountId: "acc" };
const CONNECT = /^接入 /;
const tick = () => new Promise((r) => setTimeout(r, 30));
const until = async (ok: () => boolean) => {
  for (let i = 0; i < 100 && !ok(); i++) await tick();
};

type Sent = { projectId?: string; accountId?: string; title?: string; text: string };
function setup() {
  const t = chatCore([ISSUER, PEER]);
  const ctx = new CtxService(t.sql, null, () => t.core);
  initOrigin.base = "https://aioa.example.com";
  const sent: Sent[] = [];
  const gw = { down: false, n: 0 };
  const gateway = {
    plugin: "test",
    run: async (x: Sent) => {
      if (gw.down && CONNECT.test(x.title ?? "")) throw new Error("网关没送到 (502)");
      await tick(); // 送接入说明要一会儿, 并发的两条 @ 才撞得上
      sent.push(x);
      return { accountId: x.accountId ?? "acc", projectId: x.projectId ?? `p_new${++gw.n}`, messageId: `m${sent.length}` };
    },
  };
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
  const say = async (id: string, text: string, who = PEER) => {
    const input = messageInput({ text }) as EventInput;
    Object.assign(input, { channel: G1, mentions: [ctxMention(id)] });
    const ev = await t.core.pipeline.fromInput(input, { source: { id: `user:${who}`, name: who, type: "user" }, by: who } as never, ROUTE_ROOM);
    await tick();
    return (ev as { seq: number }).seq;
  };
  const bot = async (id: string) => ((await call(t.core, CTX_GRANT_ROUTES, memberWho(ISSUER), "GET", `/api/v1/chats/${G1}/ctx`)).body as CtxChatBots).bots.find((b) => b.id === ctxMention(id))!;
  return { ...t, ctx, grant, say, sent, gw, bot };
}

test("接入说明的对话已不在: 右栏先标需重接; 人 @ 它自动重接 (新对话直送接入说明) 再把这条送进去, 不丢, 不让人跑命令", async () => {
  const t = setup();
  const id = await t.grant("服务端开发-小享", { target: LOST, delivered: 1 });
  assert.equal(relinkDue(t.ctx.store.grant(id)!), WHY_LOST);
  const before = await t.bot(id);
  assert.equal(before.relink, RELINK_PENDING);
  assert.equal(ctxOnlineOf({ reach: { ok: true, at: 1 }, relink: before.relink }, 2).label, "需重接", "不是在线 · 待命");
  const seq = await t.say(id, "@服务端开发-小享 你来看看?");
  await until(() => t.sent.length >= 2);
  assert.equal(t.sent.length, 2, "先接入说明, 再这句, 没有第三条");
  assert.match(t.sent[0]!.title ?? "", CONNECT, "第一条是接入说明");
  assert.equal(t.sent[0]!.projectId, undefined, "接入说明开新对话");
  assert.equal(t.sent[1]!.projectId, "p_new1", "这句进接入说明送到的那个新对话");
  assert.match(t.sent[1]!.text, /u_two 在群「[^」]+」说: 你来看看\?$/);
  const g = t.ctx.store.grant(id)!;
  assert.equal(g.id, id, "同一把令牌, 成员与这条 @ 的投递状态跟着走");
  assert.equal(g.anchor, "p_new1");
  assert.equal(g.stale, undefined);
  assert.equal(relinkDue(g), "");
  assert.equal((await t.bot(id)).relink, undefined, "重接后右栏不再标需重接");
  const st = await mentionStatus(t.core, { id, channel: G1, seq, by: PEER });
  assert.notEqual(st.state, "failed");
  assert.equal(st.retry, undefined);
  await t.say(id, "@服务端开发-小享 再一句");
  await until(() => t.sent.length >= 3);
  assert.match(t.sent[2]!.text, /^u_two 在群「[^」]+」说: 再一句$/, "#2350 新对话补过一次初始化后只转一行, 不再注入");
  assert.equal(t.sent[2]!.projectId, "p_new1");
});

test("同一把接入并发两条 @: 只重接一次, 两条都进新对话", async () => {
  const t = setup();
  const id = await t.grant("小享", { target: LOST, delivered: 1 });
  await Promise.all([t.say(id, "@小享 一"), t.say(id, "@小享 二")]);
  await until(() => t.sent.length >= 3);
  assert.equal(t.sent.filter((x) => CONNECT.test(x.title ?? "")).length, 1, "接入说明只送一次");
  assert.deepEqual(t.sent.filter((x) => !CONNECT.test(x.title ?? "")).map((x) => x.projectId), ["p_new1", "p_new1"]);
});

test("重接本身没成: 人话原因 (不带命令), 标需重接, 投递状态给重接按钮; 点重接 (服务端接口) 成了自动重投这条", async () => {
  const t = setup();
  const id = await t.grant("小享", { target: LOST, delivered: 1 });
  t.gw.down = true;
  const seq = await t.say(id, "@小享 三");
  await until(() => t.ctx.store.bridgeOf(id, seq)?.state === "failed");
  const row = t.ctx.store.bridgeOf(id, seq)!;
  assert.equal(row.state, "failed");
  assert.match(row.reason, /^小享 的接入失效了, 自动重接没成: .*网关没送到/);
  assert.doesNotMatch(row.reason, /hxaioa|ctx dispatch|命令/, "给人看的不写命令");
  assert.ok(t.ctx.store.grant(id)!.stale, "标需重接");
  assert.equal((await t.bot(id)).relink, RELINK_PENDING, "右栏需重接");
  const st = await mentionStatus(t.core, { id, channel: G1, seq, by: PEER });
  assert.equal(st.state, "failed");
  assert.equal(st.retry, "relink", "两端给重接按钮");
  assert.equal(t.sent.length, 0);

  await assert.rejects(call(t.core, CTX_RELINK_ROUTES, memberWho("u_x"), "POST", `/api/v1/ctx-grants/${id}/relink`, { channel: G1, seq }), (e: { status?: number }) => e.status === 403, "不是发这条的人也不是接入人, 不让点");
  t.gw.down = false;
  const r = await call(t.core, CTX_RELINK_ROUTES, memberWho(PEER), "POST", `/api/v1/ctx-grants/${id}/relink`, { channel: G1, seq });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { ok: true });
  assert.equal(t.sent.length, 2);
  assert.match(t.sent[1]!.text, /说: 三$/, "重接成了自动重投这条");
  assert.equal(t.ctx.store.grant(id)!.stale, undefined);
  const after = await mentionStatus(t.core, { id, channel: G1, seq, by: PEER });
  assert.notEqual(after.state, "failed");
});

test("硬拦时给人看的原因也不带命令 (调度方 409 仍给命令)", () => {
  assert.doesNotMatch(OFF_ANCHOR_HUMAN(WHY_LOST), /hxaioa|ctx dispatch/);
  assert.match(OFF_ANCHOR_HUMAN(WHY_LOST), /重接/);
});
