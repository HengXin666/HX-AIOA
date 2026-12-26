import assert from "node:assert/strict";
import { test } from "node:test";
import { ctxMention, type CtxTriggerFrame, type Envelope, type Project } from "@hx-aioa/protocol";
import { handleCtx } from "../src/ctx/route";
import { CtxService } from "../src/ctx/service";
import { BASE, OWNER_UID, chatCore } from "./chat-core";

// #321 @ 触发规则: 自引用不触发, 机器人只靠显式 @ 交接, 同消息去重, 机器人链深度上限
const WS = "w:team";
const G1 = "1001";
const BOT_A_ISSUER = "u_a";
const BOT_B_ISSUER = "u_b";
const HUMAN = "u_h";
const CID = "c-332";
const ROUTE_ROOM = { action: "push", channels: ["ws"], reason: "测试" } as const;
const proj = (id: string): Project => ({ id, workspace: WS, name: id, access: "workspace", status: "active", createdBy: OWNER_UID, created: 1, ord: 0 });

type Fake = { frames: CtxTriggerFrame[]; send(t: string): void };
// 触发是落库后另起的异步链 (store.ev.* 异步): 发完等它走完再看帧
const tick = () => new Promise((r) => setImmediate(r));

function setup() {
  const t = chatCore([BOT_A_ISSUER, BOT_B_ISSUER, HUMAN]);
  const socks = new Map<string, Fake[]>();
  const host = { acceptWebSocket() {}, getWebSockets: (tag?: string) => (socks.get(tag ?? "") ?? []) as unknown as WebSocket[] };
  let ctx = new CtxService(t.sql, host, () => t.core);
  const working: string[] = [];
  Object.assign(t.core, { ctx, config: { settings: async () => ({}) }, presence: { sent() {}, polled() {}, typed: (_ch: string, id: string) => working.push(id) } });
  t.core.pipeline.onSaved = (ev) => ctx.onSaved(ev);
  t.projects.ensureWorkspace({ id: WS, name: "团队", createProject: "anyone", builtin: false, ord: 1 });
  for (const u of [BOT_A_ISSUER, BOT_B_ISSUER, HUMAN]) t.projects.joinWorkspace(WS, u, "member");
  t.projects.ensureProject(proj("j:a"));
  t.projects.place(G1, "j:a", 0);
  const ctxReq = async (token: string, method: string, path: string, body?: unknown) => {
    const url = new URL(BASE + "/api/v1/ctx" + path);
    const res = await handleCtx(t.core, new Request(url, { method, headers: { Authorization: `Bearer ${token}` }, ...(body ? { body: JSON.stringify(body) } : {}) }), url);
    const text = await res.text();
    return { status: res.status, body: (text && (res.headers.get("Content-Type") ?? "").includes("json") ? JSON.parse(text) : null) as Record<string, any> };
  };
  const bot = async (uid: string, name: string, mode: "all" | "self" = "all") => {
    const r = await ctx.store.issue(uid, { kind: "local", name, scope: { kind: "project", id: "j:a" }, perms: ["read", "listen", "send"], ttlMs: 90 * 86_400_000, mention: { mode } });
    const ws: Fake = { frames: [], send(s: string) { ws.frames.push(JSON.parse(s)); } };
    socks.set("ctx:" + r.grant.id, [ws]);
    const fired = async (cursor: number) => (await ctxReq(r.token, "GET", `/listen?cursor=${cursor}&wait=0&format=json`)).body?.trigger !== undefined;
    const send = async (b: Record<string, unknown>) => {
      const res = await ctxReq(r.token, "POST", "/send", { room: G1, text: "好的", ...b });
      assert.equal(res.status, 200, JSON.stringify(res.body));
      await tick();
      return res.body.seq as number;
    };
    return { ...r, at: ctxMention(r.grant.id), ws, fired, send, req: (m: string, p: string, b?: unknown) => ctxReq(r.token, m, p, b) };
  };
  const human = async (mentions: string[]) => {
    const ev = await t.core.pipeline.fromInput({ kind: "event", channel: G1, mentions, data: { title: "@机器人", severity: "normal" } } as never, { source: { id: `user:${HUMAN}`, name: HUMAN, type: "user" }, by: HUMAN } as never, ROUTE_ROOM);
    await tick();
    return ev;
  };
  // 模拟 DO 卸载: 内存态全丢, 只剩 SQLite
  const reload = () => {
    ctx = new CtxService(t.sql, host, () => t.core);
    Object.assign(t.core, { ctx });
    t.core.pipeline.onSaved = (ev) => ctx.onSaved(ev);
  };
  return { ...t, ctx, bot, human, working, reload };
}

test("自引用不触发: 显式 @ 自己, 引用自己的消息都不触发自己", async () => {
  const t = setup();
  const a = await t.bot(BOT_A_ISSUER, "甲");
  const head = t.store.head();
  const mine = await a.send({ mentions: [a.at] });
  await a.send({ reply: mine });
  assert.equal(await a.fired(head), false);
  assert.equal(a.ws.frames.length, 0);
});

test("机器人引用回复自动补的 @ 是隐式的, 不触发被引用的机器人; 人引用照旧 = @", async () => {
  const t = setup();
  const a = await t.bot(BOT_A_ISSUER, "甲");
  const b = await t.bot(BOT_B_ISSUER, "乙");
  const bMsg = await b.send({});
  const head = t.store.head();
  const reply = await a.send({ reply: bMsg });
  assert.equal(await b.fired(head), false);
  assert.equal(b.ws.frames.length, 0);
  assert.deepEqual(t.store.bySeq(reply)?.mentions ?? [], []);
  // 引用人的消息仍然 @ 那个人 (提醒用), 不碰机器人
  const h = await t.human([]);
  const toHuman = await a.send({ reply: h.seq });
  assert.deepEqual(t.store.bySeq(toHuman)?.mentions, [HUMAN]);
});

test("机器人显式 @ 另一个机器人会触发, 一条消息里重复 @ 只触发一次", async () => {
  const t = setup();
  const a = await t.bot(BOT_A_ISSUER, "甲");
  const b = await t.bot(BOT_B_ISSUER, "乙");
  const head = t.store.head();
  await a.send({ mentions: [b.at, b.at] });
  assert.equal(await b.fired(head), true);
  assert.equal(b.ws.frames.length, 1);
  await t.human([b.at, b.at, a.at]);
  assert.equal(b.ws.frames.length, 2);
  assert.equal(a.ws.frames.length, 1);
});

test("A <-> B 互 @ 在链深度上限处停止", async () => {
  const t = setup();
  const a = await t.bot(BOT_A_ISSUER, "甲");
  const b = await t.bot(BOT_B_ISSUER, "乙");
  await t.human([a.at]);
  assert.equal(a.ws.frames.length, 1);
  const hops: number[] = [];
  let [from, to] = [a, b];
  let fired = 0;
  for (let i = 0; i < 8; i++) {
    const before = to.ws.frames.length;
    const seq = await from.send({ mentions: [to.at] });
    hops.push((t.store.bySeq(seq) as Envelope & { hop?: number }).hop ?? 0);
    if (to.ws.frames.length > before) fired += 1;
    else break;
    [from, to] = [to, from];
  }
  assert.deepEqual(hops, [1, 2, 3, 4, 5]);
  assert.equal(fired, 4);
});

test("引用链也传递深度: 机器人回帖引用机器人消息, 深度 = 被引用的 + 1", async () => {
  const t = setup();
  const a = await t.bot(BOT_A_ISSUER, "甲");
  const b = await t.bot(BOT_B_ISSUER, "乙");
  const s1 = await a.send({});
  const s2 = await b.send({ reply: s1 });
  const s3 = await a.send({ reply: s2 });
  const hop = (s: number) => (t.store.bySeq(s) as Envelope & { hop?: number }).hop;
  assert.deepEqual([hop(s1), hop(s2), hop(s3)], [1, 2, 3]);
});

test("同一颁发者的两个机器人: 显式 @ 能交接 (仅自己可 @ 也算), @ 自己不触发, 互 @ 在上限处停", async () => {
  const t = setup();
  const a = await t.bot(BOT_A_ISSUER, "甲", "self");
  const b = await t.bot(BOT_A_ISSUER, "乙", "self");
  const head = t.store.head();
  await a.send({ mentions: [a.at] });
  assert.equal(await a.fired(head), false);
  let [from, to] = [a, b];
  let fired = 0;
  for (let i = 0; i < 8; i++) {
    const before = to.ws.frames.length;
    await from.send({ mentions: [to.at] });
    if (to.ws.frames.length > before) fired += 1;
    else break;
    [from, to] = [to, from];
  }
  assert.equal(fired, 4);
  assert.equal(await b.fired(head), true);
});

test("别人的机器人不算颁发者本人: 仅自己可 @ 的机器人不被它触发", async () => {
  const t = setup();
  const mine = await t.bot(BOT_A_ISSUER, "甲", "self");
  const other = await t.bot(BOT_B_ISSUER, "乙");
  await other.send({ mentions: [mine.at] });
  assert.equal(mine.ws.frames.length, 0);
});

// #330 深度按因果记录: 送达时记下 (令牌, 群) 的触发, 不再扫最近 30 条
const hopAt = (t: { store: { bySeq(s: number): Envelope | null } }, s: number) => (t.store.bySeq(s) as Envelope & { hop?: number }).hop;
const filler = async (t: ReturnType<typeof setup>, n: number) => {
  for (let i = 0; i < n; i++) await t.human([]);
};

test("隔 30 条以上不引用地回帖, 深度仍接着触发它的那条 (#330)", async () => {
  const t = setup();
  const a = await t.bot(BOT_A_ISSUER, "甲");
  const b = await t.bot(BOT_B_ISSUER, "乙");
  await t.human([a.at]);
  await a.send({ mentions: [b.at] });
  await b.send({ mentions: [a.at] });
  await filler(t, 35);
  const late = await a.send({ mentions: [b.at] });
  assert.equal(hopAt(t, late), 3);
});

test("DO 卸载 (服务重建) 后深度记录仍在 (#330)", async () => {
  const t = setup();
  const a = await t.bot(BOT_A_ISSUER, "甲");
  const b = await t.bot(BOT_B_ISSUER, "乙");
  await t.human([a.at]);
  await a.send({ mentions: [b.at] });
  t.reload();
  await filler(t, 35);
  const s = await b.send({ mentions: [a.at] });
  assert.equal(hopAt(t, s), 2);
});

test("cause 指明回的是哪条触发: 深度按那条算, 不受同群更晚的触发影响 (#330)", async () => {
  const t = setup();
  const a = await t.bot(BOT_A_ISSUER, "甲");
  const b = await t.bot(BOT_B_ISSUER, "乙");
  await t.human([b.at]);
  const fromB = await b.send({ mentions: [a.at] });
  await t.human([a.at]);
  const plain = await a.send({});
  const caused = await a.send({ cause: fromB, mentions: [b.at] });
  assert.deepEqual([hopAt(t, fromB), hopAt(t, plain), hopAt(t, caused)], [1, 1, 2]);
  // 不是触发它的消息当 cause 无效, 回到最近一次触发
  const bogus = await a.send({ cause: plain });
  assert.equal(hopAt(t, bogus), 1);
});

test("群 Agent 发的消息同样受深度上限: 超限的不触发外接机器人 (#330)", async () => {
  const t = setup();
  const a = await t.bot(BOT_A_ISSUER, "甲");
  const agent = (hop?: number) =>
    t.core.pipeline.fromInput({ kind: "event", channel: G1, mentions: [a.at], ...(hop ? { hop } : {}), data: { title: "@甲", severity: "normal" } } as never, { source: { id: "s_agent", name: "整理员", type: "agent" } } as never, ROUTE_ROOM).then(tick);
  await agent(5);
  assert.equal(a.ws.frames.length, 0);
  await agent(2);
  assert.equal(a.ws.frames.length, 1);
});

test("外接回帖带 cid (#332): 超时重发同 cid 回原来那条, 只落一条, 被 @ 的只触发一次; DO 卸载后也认得", async () => {
  const t = setup();
  const a = await t.bot(BOT_A_ISSUER, "甲");
  const b = await t.bot(BOT_B_ISSUER, "乙");
  const msg = { room: G1, text: "交给你", mentions: [b.at], cid: CID };
  const first = await a.req("POST", "/send", msg);
  assert.equal(first.status, 200, JSON.stringify(first.body));
  t.reload();
  const again = await a.req("POST", "/send", msg);
  assert.equal(again.status, 200, JSON.stringify(again.body));
  assert.deepEqual(again.body, { ...first.body, dup: true }, "#998 回执带原 seq 并标 dup");
  assert.equal(first.body.dup, undefined, "第一次不标 dup");
  assert.equal(t.store.head(), first.body.seq);
  assert.equal(t.store.bySeq(first.body.seq)?.cid, CID);
  assert.equal(b.ws.frames.length, 1);
  // 别的机器人或别的 cid 照常发
  const other = await b.req("POST", "/send", { room: G1, text: "收到", cid: CID });
  assert.notEqual(other.body.seq, first.body.seq);
  const next = await a.req("POST", "/send", { ...msg, cid: CID + "b" });
  assert.notEqual(next.body.seq, first.body.seq);
});

test("外接回帖的 cid 需为 1 到 128 字的字符串 (#332)", async () => {
  const t = setup();
  const a = await t.bot(BOT_A_ISSUER, "甲");
  for (const cid of ["", 7, "x".repeat(129)]) assert.equal((await a.req("POST", "/send", { room: G1, text: "x", cid })).status, 400, String(cid));
});
