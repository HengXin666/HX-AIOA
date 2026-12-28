import assert from "node:assert/strict";
import { test } from "node:test";
import { MENTION_REASON, ctxMention, type Envelope, type Project } from "@hx-aioa/protocol";
import { messageInput } from "../src/api-events";
import { handleCtx } from "../src/ctx/route";
import { ctxSource } from "../src/ctx/mention";
import { CtxService } from "../src/ctx/service";
import { BASE, OWNER_UID, chatCore } from "./chat-core";

// 议题 #33421 唤醒链: 派活方 @ 干活方, 回合落定后回执 @ 回派活方 (接力深度沿用起回合那条), 派活方再续推;
// 回执不该给派活方加一层, 否则每轮续推深一层, 第 4 轮起 @ 超过 CTX_HOP_MAX 被静默丢掉 (没登记, 回合不起)
const WS = "w:team";
const G1 = "1001";
const BOSS = "u_boss";
const WORKER = "u_worker";
const ROUTE_ROOM = { action: "push", channels: ["ws"], reason: "测试" } as const;
const proj = (id: string): Project => ({ id, workspace: WS, name: id, access: "workspace", status: "active", createdBy: OWNER_UID, created: 1, ord: 0 });
const tick = () => new Promise((r) => setImmediate(r));
type Fake = { frames: unknown[]; send(t: string): void };

function setup() {
  const t = chatCore([BOSS, WORKER]);
  const socks = new Map<string, Fake[]>();
  const host = { acceptWebSocket() {}, getWebSockets: (tag?: string) => (socks.get(tag ?? "") ?? []) as unknown as WebSocket[] };
  const ctx = new CtxService(t.sql, host, () => t.core);
  Object.assign(t.core, { ctx, config: { settings: async () => ({}) }, presence: { sent() {}, polled() {}, typed() {} } });
  t.core.pipeline.onSaved = (ev) => ctx.onSaved(ev);
  t.projects.ensureWorkspace({ id: WS, name: "团队", createProject: "anyone", builtin: false, ord: 1 });
  for (const u of [BOSS, WORKER]) t.projects.joinWorkspace(WS, u, "member");
  t.projects.ensureProject(proj("j:a"));
  t.projects.place(G1, "j:a", 0);
  const req = async (token: string, body: unknown) => {
    const url = new URL(BASE + "/api/v1/ctx/send");
    const res = await handleCtx(t.core, new Request(url, { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: JSON.stringify(body) }), url);
    const out = JSON.parse(await res.text()) as { seq: number };
    assert.equal(res.status, 200, JSON.stringify(out));
    await tick();
    return out.seq;
  };
  const bot = async (uid: string, name: string) => {
    const r = await ctx.store.issue(uid, { kind: "local", name, scope: { kind: "project", id: "j:a" }, perms: ["read", "listen", "send"], ttlMs: 86_400_000, mention: { mode: "all" } });
    const ws: Fake = { frames: [], send(s: string) { ws.frames.push(JSON.parse(s)); } };
    socks.set("ctx:" + r.grant.id, [ws]);
    return { ...r, at: ctxMention(r.grant.id), ws, send: (b: Record<string, unknown>) => req(r.token, { room: G1, text: "好的", ...b }) };
  };
  // 同 receipt.ts postReceipt 单发那支: 干活方身份, 引用起回合那条, 只 @ 派活方, 深度沿用那条
  const receipt = async (worker: Awaited<ReturnType<typeof bot>>, ref: Envelope, to: string) => {
    const input = messageInput({ text: "@派活方 已完成" }) as Record<string, unknown>;
    Object.assign(input, { channel: G1, dedupeKey: `rcpt:done:${ref.seq}`, mentions: [to], hop: (ref as Envelope & { hop?: number }).hop ?? 1 });
    await t.core.pipeline.fromInput(input as never, { source: await ctxSource(t.core, worker.grant, G1) } as never, ROUTE_ROOM);
    await tick();
  };
  const human = async (mentions: string[]) => {
    await t.core.pipeline.fromInput({ kind: "event", channel: G1, mentions, data: { title: "开工", severity: "normal" } } as never, { source: { id: `user:${BOSS}`, name: BOSS, type: "user" }, by: BOSS } as never, ROUTE_ROOM);
    await tick();
  };
  return { ...t, bot, receipt, human };
}

test("#33421 派活方每轮收回执后续推, 续推不变深, 干活方每轮都收到", async () => {
  const t = setup();
  const boss = await t.bot(BOSS, "巡检");
  const worker = await t.bot(WORKER, "干活");
  await t.human([boss.at]); // 人先点名巡检开工
  const hops: number[] = [];
  for (let round = 0; round < 8; round++) {
    const before = worker.ws.frames.length;
    const seq = await boss.send({ mentions: [worker.at], text: `续推第 ${round + 1} 轮` });
    const ev = t.store.bySeq(seq) as Envelope & { hop?: number };
    hops.push(ev.hop ?? 0);
    assert.equal(worker.ws.frames.length, before + 1, `第 ${round + 1} 轮 @ 没送到干活方 (深度 ${hops.join(",")})`);
    await t.receipt(worker, ev, boss.at);
  }
  assert.ok(hops.every((h) => h === hops[0]), `续推深度应不变: ${hops.join(",")}`);
});

test("#33421 派活方引用回执再 @ 也不加一层", async () => {
  const t = setup();
  const boss = await t.bot(BOSS, "巡检");
  const worker = await t.bot(WORKER, "干活");
  await t.human([boss.at]);
  const s1 = await boss.send({ mentions: [worker.at] });
  await t.receipt(worker, t.store.bySeq(s1)!, boss.at);
  const rc = t.store.head();
  const s2 = await boss.send({ mentions: [worker.at], reply: rc });
  const hop = (s: number) => (t.store.bySeq(s) as Envelope & { hop?: number }).hop;
  assert.equal(hop(s2), hop(s1));
});

test("#33421 接力超深没送的 @, 投递状态写明原因, 不再一直显示正在转发", async () => {
  const t = setup();
  const boss = await t.bot(BOSS, "巡检");
  const worker = await t.bot(WORKER, "干活");
  t.core.ctx.store.join(worker.grant);
  const input = messageInput({ text: "续推" }) as Record<string, unknown>;
  Object.assign(input, { channel: G1, mentions: [worker.at], hop: 5 });
  const ev = await t.core.pipeline.fromInput(input as never, { source: await ctxSource(t.core, boss.grant, G1) } as never, ROUTE_ROOM);
  await tick();
  assert.equal(worker.ws.frames.length, 0);
  const st = await t.core.ctx.status({ id: worker.grant.id, channel: G1, seq: ev.seq });
  assert.equal(st.state, "failed");
  assert.equal(st.reason, MENTION_REASON.depth);
});
