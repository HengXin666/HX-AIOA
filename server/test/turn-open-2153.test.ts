import assert from "node:assert/strict";
import { test } from "node:test";
import { ctxMention, turnConvFocus, turnConvPath, TURN_CONV_MSG_SEG, type CtxGrant, type CtxGrantTarget, type EventInput, type TurnRecord } from "@hx-aioa/protocol";
import { messageInput } from "../src/api-events";
import { SESSION_SEND_ASPECTS } from "../src/cloud-agent/session-send";
import { CTX_GRANT_ROUTES } from "../src/ctx/grants-api";
import { CtxService } from "../src/ctx/service";
import { turnSide } from "../src/ctx/replace-side";
import { OWNER_UID, call, chatCore, memberWho } from "./chat-core";

// #2153 回合卡 打开对话: 链接只由服务端按身份下发, 只给接入人; 非接入人 (哪怕能 @ 它, 能看执行记录) 拿不到任何网关账号 id
const G1 = "1001";
const ISSUER = "u_in";
const PEER = "u_two";
const ROUTE_ROOM = { action: "push", channels: ["ws"], reason: "测试" } as const;
const TARGET: CtxGrantTarget = { gateway: "gw", agentId: "a1", accountId: "acc", projectId: "p1" };
const LINK = { gateway: "gw", accountId: "acc", projectId: "p1", mid: "m1" };
const tick = () => new Promise((r) => setTimeout(r, 20));

function setup() {
  const t = chatCore([ISSUER, PEER]);
  const ctx = new CtxService(t.sql, null, () => t.core);
  const gateway = { plugin: "test", run: async (x: { projectId?: string }) => ({ accountId: "acc", projectId: x.projectId, messageId: "m1" }) };
  // 不管看的人是谁都给 link 的坏切面: 内核那道门要把它挡在非接入人外面
  const leaky = { plugin: "leaky", run: async () => ({ items: [], link: LINK }) };
  Object.assign(t.core, { ctx, config: { settings: async () => ({}) }, l2a: { aspects: (p: string) => (p === "agent.session.send" ? [gateway] : p === "agent.turn.record" ? [leaky] : []) } });
  t.core.pipeline.onSaved = (ev) => ctx.onSaved(ev);
  t.projects.ensureWorkspace({ id: "w:team", name: "团队", createProject: "anyone", builtin: false, ord: 1 });
  for (const u of [ISSUER, PEER]) t.projects.joinWorkspace("w:team", u, "member");
  t.projects.ensureProject({ id: "j:a", workspace: "w:team", name: "j:a", access: "workspace", status: "active", createdBy: OWNER_UID, created: 1, ord: 0 });
  t.projects.place(G1, "j:a", 0);
  const grant = async () => {
    const r = await ctx.store.issue(ISSUER, { kind: "cloud-user", name: "Hark", product: "hark", scope: { kind: "room", channel: G1 }, perms: ["read"], mention: { mode: "all" }, ttlMs: 86_400_000 });
    ctx.store.update({ ...ctx.store.grant(r.grant.id)!, target: TARGET, delivered: 1 });
    ctx.store.join(ctx.store.grant(r.grant.id)!);
    return r.grant.id;
  };
  const say = async (from: string, id: string, text: string) => {
    const input = messageInput({ text }) as EventInput;
    Object.assign(input, { channel: G1, mentions: [ctxMention(id)] });
    const ev = await t.core.pipeline.fromInput(input, { source: { id: `user:${from}`, name: from, type: "user" }, by: from } as never, ROUTE_ROOM);
    await tick();
    return (ev as { seq: number }).seq;
  };
  const get = (who: string, seq: number, q = "") => call(t.core, CTX_GRANT_ROUTES, memberWho(who), "GET", `/api/v1/chats/${G1}/turns/${seq}/record${q}`);
  return { ...t, ctx, grant, say, get };
}

test("接入人拿到 link (网关 / 账号 / 会话 / 首条消息), 能 @ 它的群成员看得到执行记录但没有 link; only=link 也一样", async () => {
  const t = setup();
  const id = await t.grant();
  const seq = await t.say(PEER, id, "@Hark 查一下");
  const mine = (await t.get(ISSUER, seq)).body as TurnRecord;
  assert.deepEqual(mine.link, LINK);
  const peer = await t.get(PEER, seq);
  assert.equal(peer.status, 200, "能 @ 它的照样看执行记录");
  assert.equal((peer.body as TurnRecord).link, undefined, "非接入人不下发 link");
  assert.ok(!JSON.stringify(peer.body).includes("acc"), "响应里没有网关账号 id");
  const only = await t.get(PEER, seq, "?only=link");
  assert.equal((only.body as TurnRecord).link, undefined);
  assert.deepEqual(((await t.get(ISSUER, seq, "?only=link")).body as TurnRecord).link, LINK);
});

test("云 Agent 插件的切面: 只在看的人是接入人时给 link; limit 0 只给 link 不拉网关消息", async () => {
  let pulled = 0;
  const hub = { ownerOf: () => ISSUER, of: () => ({ messages: async () => (pulled++, []) }) };
  const g = { id: "g1", uid: ISSUER, target: TARGET } as unknown as CtxGrant;
  const run = (by: string, limit: number) => SESSION_SEND_ASPECTS["agent.turn.record"]!(hub as never, { input: { grant: g, channel: G1, seq: 1, by, mid: "m1", allowed: true, limit } } as never, (async () => ({})) as never, {} as never) as Promise<{ link?: unknown; items?: unknown[] }>;
  assert.deepEqual((await run(ISSUER, 0)).link, LINK);
  assert.equal(pulled, 0, "limit 0 不拉网关消息");
  assert.equal((await run(PEER, 100)).link, undefined, "看的人不是接入人不给");
  assert.equal(pulled, 1);
});

test("地址: <网关>/<账号>/<会话>/m/<消息id>, 云 Agent 页第 4 段是 m 时取第 5 段定位; 别的第 4 段 (如原始记录 raw) 不当定位", () => {
  const p = turnConvPath(LINK);
  assert.deepEqual(p, ["gw", "acc", "p1", TURN_CONV_MSG_SEG, "m1"]);
  assert.equal(turnConvFocus(p), "m1");
  assert.equal(turnConvFocus(["gw", "acc", "p1", "raw"]), undefined);
  assert.equal(turnConvFocus(["gw", "acc"]), undefined);
});

test("替换后: 切换之前开始的回合仍指向旧账号的旧对话, 之后的指向新的; 撤回过的按现在的", () => {
  const g = { id: "g1", uid: ISSUER, target: { gateway: "gw", agentId: "b2", accountId: "acc2", projectId: "q1" }, replace: { phase: "done", step: 7, at: 1, deadline: 3, shadow: "s", wait: "turn", switched: 100, from: { target: TARGET, sessions: { [G1]: { accountId: "acc", projectId: "p_room" } } }, to: { target: { gateway: "gw", agentId: "b2" } } } } as unknown as CtxGrant;
  const old = turnSide(g, 50, G1);
  assert.equal(old.grant.target?.accountId, "acc");
  assert.deepEqual(old.session, { accountId: "acc", projectId: "p_room" });
  assert.equal(turnSide(g, 150, G1).grant.target?.accountId, "acc2");
  assert.equal(turnSide({ ...g, replace: { ...g.replace!, phase: "undone" } }, 50, G1).grant.target?.accountId, "acc2");
});
