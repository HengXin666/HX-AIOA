import assert from "node:assert/strict";
import { test } from "node:test";
import { MENTION_REASON, ctxMention, type CtxChatBots, type CtxGrantTarget, type CtxPerm, type EventInput, type MentionDeliveries, type Project } from "@hx-aioa/protocol";
import { messageInput } from "../src/api-events";
import type { Principal } from "../src/core";
import { CTX_GRANT_ROUTES } from "../src/ctx/grants-api";
import { CtxService } from "../src/ctx/service";
import { groupOf } from "../src/store";
import { OWNER_UID, call, chatCore, memberWho } from "./chat-core";

// #672: 经网关接入的 Agent 是桥接: 群里 @ 以接入人身份经网关转给它, 回复以它身份发回群
const WS = "w:team";
const G1 = "1001";
const ISSUER = "u_in";
const PEER = "u_two";
const ROUTE_ROOM = { action: "push", channels: ["ws"], reason: "测试" } as const;
const TARGET: CtxGrantTarget = { gateway: "gw", agentId: "a1", accountId: "acc", projectId: "p1" };
const proj: Project = { id: "j:a", workspace: WS, name: "j:a", access: "workspace", status: "active", createdBy: OWNER_UID, created: 1, ord: 0 };
const tick = () => new Promise((r) => setTimeout(r, 20));

function setup(fail = false) {
  const t = chatCore([ISSUER, PEER]);
  const ctx = new CtxService(t.sql, null, () => t.core);
  const sent: { uid: string; gateway: string; projectId?: string; text: string }[] = [];
  let n = 0;
  const gateway = {
    plugin: "test",
    run: async (x: { uid: string; gateway: string; projectId?: string; text: string }) => {
      if (fail) throw new Error("网关离线");
      sent.push(x);
      return { accountId: "acc", projectId: x.projectId, messageId: `m${++n}` };
    },
  };
  Object.assign(t.core, { ctx, config: { settings: async () => ({}) }, l2a: { aspects: (p: string) => (p === "agent.session.send" ? [gateway] : []) } });
  t.core.pipeline.onSaved = (ev) => ctx.onSaved(ev);
  t.projects.ensureWorkspace({ id: WS, name: "团队", createProject: "anyone", builtin: false, ord: 1 });
  for (const u of [ISSUER, PEER]) t.projects.joinWorkspace(WS, u, "member");
  t.projects.ensureProject(proj);
  t.projects.place(G1, "j:a", 0);
  const grant = async (name: string, perms: CtxPerm[], target?: CtxGrantTarget) => {
    const r = await ctx.store.issue(ISSUER, { kind: "cloud-user", name, product: "hark", scope: { kind: "room", channel: G1 }, perms, mention: { mode: "all" }, ttlMs: 86_400_000 });
    const g = ctx.store.grant(r.grant.id)!;
    if (target) ctx.store.update({ ...g, target });
    ctx.store.join(ctx.store.grant(g.id)!);
    return g.id;
  };
  const say = async (from: string, ids: string[], text: string) => {
    const input = messageInput({ text }) as EventInput;
    Object.assign(input, { channel: G1, mentions: ids.map(ctxMention) });
    const ev = await t.core.pipeline.fromInput(input, { source: { id: `user:${from}`, name: from, type: "user" }, by: from } as never, ROUTE_ROOM);
    await tick();
    return (ev as { seq: number }).seq;
  };
  const status = async (who: Principal, seq: number) => ((await call(t.core, CTX_GRANT_ROUTES, who, "GET", `/api/v1/chats/${G1}/mentions/${seq}`)).body as MentionDeliveries).items;
  return { ...t, ctx, grant, say, status, sent };
}

test("桥接: 进候选标桥接, 别人 @ 以接入人身份经网关转进它的对话, 回复以它身份发回群并引用, 状态 已转发 → 已回复", async () => {
  const t = setup();
  const hark = await t.grant("Hark", ["read"], TARGET);
  const ro = await t.grant("读报", ["read"]);
  const bots = (await call(t.core, CTX_GRANT_ROUTES, memberWho(PEER), "GET", `/api/v1/chats/${G1}/ctx`)).body as CtxChatBots;
  assert.deepEqual(Object.fromEntries(bots.bots.map((b) => [b.name, [b.mode, b.canMention]])), { Hark: ["bridge", true], 读报: ["readonly", false] }, "网关接入的是桥接能 @, 别人也能");
  const seq = await t.say(PEER, [hark], "@Hark 帮看下这个报错");
  assert.equal(t.sent.length, 1, "转了一条");
  assert.equal(t.sent[0]!.uid, ISSUER, "以接入人的身份 (他的网关)");
  assert.equal(t.sent[0]!.projectId, "p1", "进它接入时的对话");
  assert.match(t.sent[0]!.text, /^u_two 在群「.+」@你:\n@Hark 帮看下这个报错/);
  assert.match(t.sent[0]!.text, /以 "Hark" 的身份发回这个群/);
  assert.deepEqual((await t.status(memberWho(PEER), seq)).map((d) => [d.state, d.reason]), [["forwarded", MENTION_REASON.forwarded]]);
  const before = t.store.groupBefore(G1, Number.MAX_SAFE_INTEGER, 50).length;
  assert.equal(await t.ctx.bridged("gw", "m1", "看了, 是空指针", true), true);
  const msgs = t.store.groupBefore(G1, Number.MAX_SAFE_INTEGER, 50);
  assert.equal(msgs.length, before + 1, "群里多一条回复");
  const reply = msgs.find((e) => e.seq > seq)!;
  assert.equal(groupOf(reply), G1);
  assert.equal(reply.source?.id, `ctx:${hark}`, "以它的身份");
  assert.equal(reply.reply?.seq, seq, "引用原 @");
  assert.deepEqual((await t.status(memberWho(PEER), seq)).map((d) => d.state), ["replied"]);
  assert.equal(await t.ctx.bridged("gw", "m_other", "x", true), false, "对不上的不接 (照归档)");
  assert.equal(t.sent.length, 1, "回复本身 (它发的) 不再转回去");
  void ro;
});

test("桥接: 网关发不出去与回复出错是失败带原因; 只读的不转; 插话并成一条回复一起标已回复", async () => {
  const down = setup(true);
  const h1 = await down.grant("Hark", ["read"], TARGET);
  const s1 = await down.say(ISSUER, [h1], "@Hark 在吗");
  assert.deepEqual((await down.status(memberWho(ISSUER), s1)).map((d) => [d.state, d.reason]), [["failed", MENTION_REASON.sendFail]]);
  const t = setup();
  const h = await t.grant("Hark", ["read"], TARGET);
  const ro = await t.grant("读报", ["read"]);
  const a = await t.say(ISSUER, [h, ro], "@Hark @读报 一");
  const b = await t.say(ISSUER, [h], "@Hark 二");
  assert.equal(t.sent.length, 2, "只读的不转");
  assert.deepEqual((await t.status(memberWho(ISSUER), a)).map((d) => d.state), ["forwarded", "failed"]);
  await t.ctx.bridged("gw", "m2", "一起回了", true);
  assert.deepEqual((await t.status(memberWho(ISSUER), a)).map((d) => d.state)[0], "replied", "更早还没回的一起标");
  assert.deepEqual((await t.status(memberWho(ISSUER), b)).map((d) => d.state), ["replied"]);
  const c = await t.say(ISSUER, [h], "@Hark 三");
  await t.ctx.bridged("gw", "m3", "boom", false);
  assert.deepEqual((await t.status(memberWho(ISSUER), c)).map((d) => [d.state, d.reason]), [["failed", MENTION_REASON.replyFail]]);
});
