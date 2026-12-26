import assert from "node:assert/strict";
import { test } from "node:test";
import { MENTION_AGENT_PREFIX, MENTION_REASON, MENTION_STATUS_FRAME, bridgeFailReason, ctxMention, type CtxGrantTarget, type CtxPerm, type EventInput, type MentionDeliveries, type MentionStatusFrame, type Project } from "@hx-aioa/protocol";
import { markDone } from "../src/api-agent-next";
import { messageInput } from "../src/api-events";
import { ERR_CTX_NO_GATEWAY } from "../src/ctx/constants";
import { CTX_GRANT_ROUTES } from "../src/ctx/grants-api";
import { pushMention } from "../src/ctx/mention-status";
import { CtxService } from "../src/ctx/service";
import { OWNER_UID, call, chatCore, memberWho } from "./chat-core";

// #1169: @ 投递状态变了服务端推 mention_status 帧给发消息的人, 端上不再每 4 秒问; 帧里的状态与 GET 读接口一致
const WS = "w:team";
const G1 = "1001";
const ISSUER = "u_in";
const PEER = "u_two";
const KEY = "k_patrol";
const ROUTE_ROOM = { action: "push", channels: ["ws"], reason: "测试" } as const;
const proj: Project = { id: "j:a", workspace: WS, name: "j:a", access: "workspace", status: "active", createdBy: OWNER_UID, created: 1, ord: 0 };
const tick = () => new Promise((r) => setTimeout(r, 20));
type Frame = { t: string };

function setup() {
  const t = chatCore([ISSUER, PEER]);
  const ctx = new CtxService(t.sql, null, () => t.core);
  Object.assign(t.core, { ctx, config: { settings: async () => ({}) } });
  t.core.pipeline.onSaved = (ev) => ctx.onSaved(ev);
  t.projects.ensureWorkspace({ id: WS, name: "团队", createProject: "anyone", builtin: false, ord: 1 });
  for (const u of [ISSUER, PEER]) t.projects.joinWorkspace(WS, u, "member");
  t.projects.ensureProject(proj);
  t.projects.place(G1, "j:a", 0);
  const grant = async (name: string, perms: CtxPerm[], target?: CtxGrantTarget) => {
    const r = await ctx.store.issue(ISSUER, { kind: "cloud-user", name, scope: { kind: "room", channel: G1 }, perms, ttlMs: 86_400_000 });
    const g = ctx.store.grant(r.grant.id)!;
    if (target) ctx.store.update({ ...g, target });
    ctx.store.join(ctx.store.grant(g.id)!);
    return g.id;
  };
  const say = async (from: string, mentions: string[], text: string) => {
    const input = messageInput({ text }) as EventInput;
    Object.assign(input, { channel: G1, mentions });
    const ev = await t.core.pipeline.fromInput(input, { source: { id: `user:${from}`, name: from, type: "user" }, by: from } as never, ROUTE_ROOM);
    await tick();
    return (ev as { seq: number }).seq;
  };
  const pushed = (ws: { frames: Frame[] }) => ws.frames.filter((f): f is MentionStatusFrame => f.t === MENTION_STATUS_FRAME);
  const status = async (seq: number) => ((await call(t.core, CTX_GRANT_ROUTES, memberWho(ISSUER), "GET", `/api/v1/chats/${G1}/mentions/${seq}`)).body as MentionDeliveries).items;
  return { ...t, ctx, grant, say, pushed, status };
}

test("送达记录前移时推给发 @ 的人: 帧里是这一条的已送达, 与 GET 一致; 别人不收", async () => {
  const t = setup();
  const me = t.connect({ uid: ISSUER, member: true }) as unknown as { frames: Frame[] };
  const peer = t.connect({ uid: PEER, member: true }) as unknown as { frames: Frame[] };
  const listen = await t.grant("Claude Code", ["read", "listen", "send"]);
  const seq = await t.say(ISSUER, [ctxMention(listen)], "@Claude Code 看下");
  assert.deepEqual(t.pushed(me), [], "没人取: 状态没变, 不推");
  t.ctx.delivered(t.ctx.store.grant(listen)!, t.store.bySeq(seq)!);
  await tick();
  const [f] = t.pushed(me);
  assert.ok(f, "送达后推一帧");
  assert.deepEqual({ channel: f.channel, seq: f.seq, id: f.item.id, state: f.item.state }, { channel: G1, seq, id: ctxMention(listen), state: "delivered" });
  assert.deepEqual([f.item], await t.status(seq), "帧里的就是 GET 读到的");
  assert.deepEqual(t.pushed(peer), [], "不是发消息的人不收");
});

test("桥接转发失败当场推失败与原因; 发 @ 的人不在线不推; 没 @ 到它的消息与派活不推", async () => {
  const t = setup();
  const me = t.connect({ uid: ISSUER, member: true }) as unknown as { frames: Frame[] };
  const hark = await t.grant("Hark 2", ["read"], { gateway: "gw", agentId: "a1", accountId: "acc" });
  const seq = await t.say(ISSUER, [ctxMention(hark)], "@Hark 2 帮看");
  const last = t.pushed(me).at(-1);
  assert.equal(last?.seq, seq);
  assert.deepEqual([last?.item.state, last?.item.reason], ["failed", bridgeFailReason("sendFail", ERR_CTX_NO_GATEWAY)]);
  const n = t.pushed(me).length;
  const peerSeq = await t.say(PEER, [ctxMention(hark)], "@Hark 2 也看下");
  await pushMention(t.core, hark, G1, peerSeq);
  const plain = await t.say(ISSUER, [], "随便说一句");
  await pushMention(t.core, hark, G1, plain);
  const cmd = await t.say(ISSUER, [ctxMention(hark)], "@Hark 2 做 #12");
  await pushMention(t.core, hark, G1, cmd);
  assert.equal(t.pushed(me).length, n, "PEER 不在线, 没 @ 到它, 派活都不推");
});

test("定时巡群记为已处理时推已送达 (agent:<keyId>)", async () => {
  const t = setup();
  const me = t.connect({ uid: ISSUER, member: true }) as unknown as { frames: Frame[] };
  t.chats.replaceChat({ channel: G1, title: "后端", updated: 1, agents: [{ keyId: KEY, sourceId: "s_patrol", name: "巡群", reads: [G1], created: 1, handled: 0 }] });
  const id = MENTION_AGENT_PREFIX + KEY;
  const seq = await t.say(ISSUER, [id], "@巡群 看下价格");
  assert.deepEqual(t.pushed(me), []);
  await markDone(t.core, G1, KEY, [seq]);
  await tick();
  const f = t.pushed(me).at(-1);
  assert.deepEqual([f?.seq, f?.item.id, f?.item.state], [seq, id, "delivered"]);
  assert.notEqual(f?.item.reason, MENTION_REASON.patrol);
});
