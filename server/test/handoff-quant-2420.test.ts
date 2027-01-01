import assert from "node:assert/strict";
import { test } from "node:test";
import { HANDOFF_SINCE, ctxMention, handoffDayBody, handoffDist, handoffPingpong, handoffQuant, handoffShadowCore, handoffSwitches, handoffTopicDay, type Envelope, type HandoffObs, type HandoffQuant, type Project } from "@hx-aioa/protocol";
import { handleCtx } from "../src/ctx/route";
import { ctxSource } from "../src/ctx/mention";
import { ctxParts } from "../src/ctx/wire";
import { HANDOFF_QUANT_ROUTES, handoffDaysFill, missWhy } from "../src/ctx/handoff-day";
import { handoffObsSchema, obsRange } from "../src/ctx/handoff-store";
import { turnSettled } from "../src/ctx/receipt";
import { dayStartOf, putQuantDay, quantDays } from "../src/ctx/quant-day";
import type { VpsStoreReq } from "../src/feed-store";
import { CTX_HOP_MAX } from "../src/ctx/constants";
import { BASE, OWNER_UID, call, chatCore, ownerWho } from "./chat-core";

// 交接观测 (#2420): 五个量的纯函数, 派活 -> 接力的观测行, 断链, 假完成代理指标, 影子检测器不改行为, 按 kind 留存
const DAY = 86_400_000;
const MIN = 60_000;
const T0 = Date.UTC(2027, 0, 10, 8);
const WS = "w:team";
const G1 = "1001";
const BOSS = "u_boss";
const WORKER = "u_worker";
const ROUTE_ROOM = { action: "push", channels: ["ws"], reason: "测试" } as const;
const tick = () => new Promise((r) => setImmediate(r));
const proj = (id: string): Project => ({ id, workspace: WS, name: id, access: "workspace", status: "active", createdBy: OWNER_UID, created: 1, ord: 0 });
const obs = (o: Partial<HandoffObs> & Pick<HandoffObs, "at" | "from" | "to">): HandoffObs => ({ room: G1, seq: o.at, topic: "t:1", hop: 1, cut: false, ...o });

test("五个量: 转手, 深度与断链, 乒乓, 假完成, 空转; 分位数按最近秩", () => {
  const rows = [
    obs({ at: T0, from: "user:boss", to: "ctx:a", settledAt: T0 + 10 * MIN, end: "done", quietMs: 4 * MIN }),
    obs({ at: T0 + 20 * MIN, from: "ctx:a", to: "ctx:b", hop: 2 }),
    obs({ at: T0 + 30 * MIN, from: "ctx:b", to: "ctx:a", hop: 3 }),
    obs({ at: T0 + 40 * MIN, from: "ctx:a", to: "ctx:b", hop: 4, settledAt: T0 + 50 * MIN, end: "done", chased: true }),
    obs({ at: T0 + 45 * MIN, from: "ctx:b", to: "", hop: CTX_HOP_MAX + 2, cut: true }),
  ];
  assert.equal(handoffSwitches(rows), 3);
  assert.equal(handoffPingpong(rows), 3, "a->b, b->a, a->b 三手一串");
  assert.equal(handoffPingpong(rows.slice(0, 2)), 0, "不到一个来回不算");
  const t = handoffTopicDay(rows, rows);
  assert.deepEqual({ n: t.n, cuts: t.cuts, hops: t.hops, done: t.done, fake: t.fake, quiet: t.quiet, gaps: t.gaps }, { n: 4, cuts: 1, hops: [1, 2, 3, 4, CTX_HOP_MAX + 2], done: 2, fake: 2, quiet: [4 * MIN], gaps: [10 * MIN] });
  // 第一行落定后 10 分钟又派了 (redo), 第四行被追问 (chased): 两行都进分子
  assert.deepEqual(handoffShadowCore(t), [{ rule: "switch", value: 3 }, { rule: "pingpong", value: 3 }, { rule: "depth", value: CTX_HOP_MAX + 2 }, { rule: "idle", value: 10 * MIN }]);
  assert.deepEqual(handoffDist([5, 1, 4, 2, 3, 10, 9, 8, 7, 6]), { n: 10, p50: 5, p90: 9, p95: 10, max: 10 });
  assert.deepEqual(handoffDist([]), { n: 0, p50: 0, p90: 0, p95: 0, max: 0 });
  // 按天归: 只取这天派出的, 再派看后面的行
  const late = obs({ at: T0 + DAY, from: "user:boss", to: "ctx:c", topic: "t:2" });
  const body = handoffDayBody([...rows, late], dayStartOf(T0), DAY);
  assert.deepEqual(body.topics.map((x) => x.topic), ["t:1"]);
  const q = handoffQuant([{ day: "2027-01-10", body: { topics: [{ ...t, hits: handoffShadowCore(t) }] } }], { since: 0, now: 1, missing: [] }, (r) => r !== "other");
  assert.equal(q.switches.max, 3);
  assert.deepEqual(q.fake, { num: 2, den: 2 });
  assert.deepEqual(q.shadow.find((s) => s.rule === "depth")?.over, { p50: 0, p90: 0, p95: 0 });
  assert.equal(handoffQuant([{ day: "d", body: { topics: [t] } }], { since: 0, now: 1, missing: [] }, () => false).topics, 0, "看不到的群不算");
});

type Fake = { frames: unknown[]; send(t: string): void };
function setup(aspects: Record<string, unknown[]> = {}) {
  const t = chatCore([BOSS, WORKER]);
  handoffObsSchema(t.sql);
  const socks = new Map<string, Fake[]>();
  const host = { acceptWebSocket() {}, getWebSockets: (tag?: string) => (socks.get(tag ?? "") ?? []) as unknown as WebSocket[] };
  const { ctx } = ctxParts(t.sql, host, () => t.core, t.core.pipeline);
  Object.assign(t.core, { ctx, config: { settings: async () => ({}) }, presence: { sent() {}, polled() {}, typed() {} }, l2a: { aspects: (p: string) => aspects[p] ?? [] } });
  t.projects.ensureWorkspace({ id: WS, name: "团队", createProject: "anyone", builtin: false, ord: 1 });
  for (const u of [BOSS, WORKER]) t.projects.joinWorkspace(WS, u, "member");
  t.projects.ensureProject(proj("j:a"));
  t.projects.place(G1, "j:a", 0);
  const send = async (token: string, body: unknown) => {
    const url = new URL(BASE + "/api/v1/ctx/send");
    const res = await handleCtx(t.core, new Request(url, { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: JSON.stringify(body) }), url);
    const out = JSON.parse(await res.text()) as { seq: number };
    assert.equal(res.status, 200, JSON.stringify(out));
    await tick();
    return out.seq;
  };
  const bot = async (uid: string, name: string) => {
    const r = await ctx.store.issue(uid, { kind: "local", name, scope: { kind: "project", id: "j:a" }, perms: ["read", "listen", "send"], ttlMs: DAY, mention: { mode: "all" } });
    const ws: Fake = { frames: [], send(s: string) { ws.frames.push(JSON.parse(s)); } };
    socks.set("ctx:" + r.grant.id, [ws]);
    return { ...r, at: ctxMention(r.grant.id), ws, send: (b: Record<string, unknown>) => send(r.token, { room: G1, text: "好的", ...b }) };
  };
  const say = async (by: string, x: Record<string, unknown>) => {
    const ev = await t.core.pipeline.fromInput({ kind: "event", channel: G1, data: { title: "开工", severity: "normal" }, ...x } as never, { source: { id: `user:${by}`, name: by, type: "user" }, by } as never, ROUTE_ROOM);
    await tick();
    return ev as Envelope;
  };
  // 机器人发的一条 @, 接力深度已超上限 (同 receipt.ts 单发回执那支: 直接带 hop 进管线)
  const deep = async (from: Awaited<ReturnType<typeof bot>>, to: string) => {
    await t.core.pipeline.fromInput({ kind: "event", channel: G1, mentions: [to], hop: CTX_HOP_MAX + 1, data: { title: "深链", severity: "normal" } } as never, { source: await ctxSource(t.core, from.grant, G1) } as never, ROUTE_ROOM);
    await tick();
  };
  const quant = async (days: number) => (await call(t.core, HANDOFF_QUANT_ROUTES, ownerWho, "GET", `/api/v1/dispatch/handoff-quant?days=${days}`)).body as unknown as HandoffQuant;
  return { ...t, ctx, bot, say, deep, quant };
}

test("派一次活, 被派的 Agent @ 另一个接力: 这件事转手 1 次, 最大是第 2 手", async () => {
  const t = setup();
  const a = await t.bot(BOSS, "巡检");
  const b = await t.bot(WORKER, "干活");
  const first = await t.say(BOSS, { mentions: [a.at] });
  await a.send({ mentions: [b.at], text: "交给你" });
  await tick();
  const rows = await obsRange(t.core, 0, Date.now() + 1);
  assert.deepEqual(rows.map((r) => [r.from, r.to, r.hop, r.topic]), [
    [`user:${BOSS}`, a.at, 1, `m:${G1}:${first.seq}`],
    [a.at, b.at, 2, `m:${G1}:${first.seq}`],
  ]);
  const q = await t.quant(1);
  assert.equal(q.topics, 1);
  assert.equal(q.switches.max, 1);
  assert.equal(q.hops.max, 2);
  assert.deepEqual(q.missing, []);
});

test("hop 超过 CTX_HOP_MAX 的机器人 @: 多一行断链 (接活方为空), 仍不触发", async () => {
  const t = setup();
  const a = await t.bot(BOSS, "巡检");
  const b = await t.bot(WORKER, "干活");
  const before = b.ws.frames.length;
  await t.deep(a, b.at);
  const rows = await obsRange(t.core, 0, Date.now() + 1);
  assert.equal(rows.length, 1, JSON.stringify(rows));
  assert.deepEqual([rows[0]!.cut, rows[0]!.to, rows[0]!.hop > CTX_HOP_MAX], [true, "", true]);
  assert.equal(b.ws.frames.length, before, "断链照旧不触发, Agent 什么也没收到");
});

test("落定为完成后主人引用回合卡追问: 次日汇总计入假完成分子; 没有 VPS 时写 quant_day", async () => {
  const t = setup();
  const a = await t.bot(BOSS, "巡检");
  const ask = await t.say(OWNER_UID, { mentions: [a.at] });
  await turnSettled(t.core, { gid: a.grant.id, seq: ask.seq, room: G1, gateway: "gw", mid: "m1", state: "replied", reason: "", at: Date.now() - MIN, done: Date.now() }, "done");
  const card = await t.core.pipeline.fromInput({ kind: "event", channel: G1, dedupeKey: `ctx:${a.grant.id}|bridge:${ask.seq}`, data: { title: "回合卡", severity: "normal" } } as never, { source: { id: a.at, name: "巡检", type: "ctx" } } as never, ROUTE_ROOM);
  await t.say(OWNER_UID, { reply: { seq: (card as Envelope).seq, id: (card as Envelope).id, src: "巡检", text: "回合卡" }, data: { title: "真的做完了?", severity: "normal" } });
  const [row] = await obsRange(t.core, 0, Date.now() + 1);
  assert.deepEqual([row!.end, row!.chased], ["done", true]);
  const now = Date.now();
  const out = await handoffDaysFill(t.core, now + 3 * DAY);
  assert.deepEqual(out, { vps: 0, local: 1 });
  assert.equal(quantDays(t.sql, "handoff", dayStartOf(now), dayStartOf(now) + 1).days.length, 1);
  const q = (await call(t.core, HANDOFF_QUANT_ROUTES, ownerWho, "GET", "/api/v1/dispatch/handoff-quant?days=5")).body as unknown as HandoffQuant;
  assert.ok(q.days.length >= 1);
  assert.deepEqual(q.fake.num >= 1 && q.fake.den >= 1, true);
});

test("VPS 在: 观测行与每日汇总都交 VPS, Hub 表与 quant_day 不写; 落定与追问照样回填, 读时取回", async () => {
  const kv = new Map<string, { value: unknown; rev: number }>();
  let rev = 0;
  const vps = { plugin: "hxoa", run: async (input: { req: VpsStoreReq }) => {
    const r = input.req;
    if (r.op === "put") return (r.records.forEach((x) => kv.set(x.key, { value: x.value, rev: ++rev })), { n: r.records.length });
    if (r.op === "get") return { records: r.keys.filter((k) => kv.has(k)).map((key) => ({ key, ...kv.get(key)! })) };
    if (r.op === "list") return { records: [...kv].filter(([k, v]) => k.startsWith(r.seg) && v.rev > r.since).map(([key, v]) => ({ key, ...v })) };
    let n = 0;
    for (const k of [...kv.keys()]) if (k.startsWith(r.seg)) (kv.delete(k), n++);
    return { n };
  } };
  const t = setup({ "store.vps.call": [vps] });
  const a = await t.bot(BOSS, "巡检");
  const b = await t.bot(WORKER, "干活");
  const ask = await t.say(OWNER_UID, { mentions: [a.at] });
  await a.send({ mentions: [b.at], text: "交给你" });
  await turnSettled(t.core, { gid: a.grant.id, seq: ask.seq, room: G1, gateway: "gw", mid: "m1", state: "replied", reason: "", at: Date.now(), done: Date.now() }, "done");
  await t.say(OWNER_UID, { reply: { seq: ask.seq, id: ask.id, src: OWNER_UID, text: "开工" }, data: { title: "真的做完了?", severity: "normal" } });
  assert.equal(t.sql.exec<{ n: number }>("SELECT count(*) AS n FROM handoff_obs").one().n, 0, "VPS 在时不写 Hub 表");
  const rows = await obsRange(t.core, 0, Date.now() + 1);
  assert.deepEqual(rows.map((r) => [r.to, r.hop, r.end ?? "", !!r.chased]).sort(), [[a.at, 1, "done", true], [b.at, 2, "", false]].sort());
  assert.equal((await t.quant(1)).switches.max, 1);
  const now = Date.now();
  assert.deepEqual(await handoffDaysFill(t.core, now + 3 * DAY), { vps: 1, local: 0 });
  assert.equal(quantDays(t.sql, "handoff", dayStartOf(now), dayStartOf(now) + 1).days.length, 0);
  assert.deepEqual(await handoffDaysFill(t.core, now + 3 * DAY), { vps: 0, local: 0 }, "已归档的天不再写");
  const q = (await call(t.core, HANDOFF_QUANT_ROUTES, ownerWho, "GET", "/api/v1/dispatch/handoff-quant?days=5")).body as unknown as HandoffQuant;
  assert.deepEqual([q.fake, q.hops.max], [{ num: 1, den: 1 }, 2]);
  await handoffDaysFill(t.core, now + 9 * DAY);
  assert.equal([...kv.keys()].filter((k) => k.startsWith("o")).length, 0, "7 天前的观测行从 VPS 删掉");
});

test("影子检测器与观测切面不改派活: 同一组事件, 切面开关前后送到 Agent 的触发与群消息相同", async () => {
  const run = async (aspects: Record<string, unknown[]>) => {
    const t = setup(aspects);
    const a = await t.bot(BOSS, "巡检");
    const b = await t.bot(WORKER, "干活");
    await t.say(BOSS, { mentions: [a.at] });
    await a.send({ mentions: [b.at], text: "交给你" });
    await t.deep(a, b.at);
    await handoffDaysFill(t.core, Date.now() + 4 * DAY);
    const shape = (f: unknown) => JSON.stringify(f).replace(/"(ts|at|id|expires|token|since|now)":("[^"]*"|\d+)/g, "").replace(/ctx_[0-9a-f]+/g, "ctx_");
    const seen = { rows: (await obsRange(t.core, 0, Date.now() + 1)).length, hits: hits.length };
    return [{ a: a.ws.frames.map(shape), b: b.ws.frames.map(shape), msgs: t.sql.exec<{ n: number }>("SELECT count(*) AS n FROM ev").one().n }, seen] as const;
  };
  const hits: unknown[] = [];
  const hitAll = { plugin: "x", run: async () => (hits.push(1), { hits: [{ rule: "switch", value: 99 }] }) };
  const drop = { plugin: "x", run: async () => ({ obs: null }) };
  // 改前等价于什么也不记 (观测全丢); 改后照记, 检测器每件都命中
  const [off, none] = await run({ "handoff.observe": [drop] });
  const [on, seen] = await run({ "handoff.detect": [hitAll] });
  assert.deepEqual([none.rows, seen.rows > 0, seen.hits > 0], [0, true, true]);
  assert.deepEqual(on, off);
});

test("quant_day 的 handoff 行第 9 天后还在, dispatch 仍按 8 天删", () => {
  const t = chatCore();
  const d0 = dayStartOf(T0);
  putQuantDay(t.sql, "handoff", d0, { topics: [] });
  putQuantDay(t.sql, "dispatch", d0, {});
  for (let i = 1; i <= 10; i++) {
    putQuantDay(t.sql, "handoff", d0 + i * DAY, { topics: [] });
    putQuantDay(t.sql, "dispatch", d0 + i * DAY, {});
  }
  const kinds = t.sql.exec<{ kind: string; n: number }>("SELECT kind, count(*) AS n FROM quant_day WHERE day = ? GROUP BY kind", new Date(d0).toISOString().slice(0, 10)).toArray();
  assert.deepEqual(kinds.map((r) => [r.kind, r.n]), [["handoff", 1]]);
});

test("无样本原因: 起记前的天记 before, 记着但这天没交接记 none, VPS 取不到记 unread; 有样本的天不记", async () => {
  const kv = new Map<string, { value: unknown; rev: number }>();
  let rev = 0;
  const vps = { plugin: "hxoa", run: async (input: { req: VpsStoreReq }) => {
    const r = input.req;
    if (r.op === "put") return (r.records.forEach((x) => kv.set(x.key, { value: x.value, rev: ++rev })), { n: r.records.length });
    if (r.op === "list") return { records: [...kv].filter(([k, v]) => k.startsWith(r.seg) && v.rev > r.since).map(([key, v]) => ({ key, ...v })) };
    return { records: [] };
  } };
  const now = Date.now();
  const today = new Date(dayStartOf(now)).toISOString().slice(0, 10);
  const before = new Date(HANDOFF_SINCE - DAY).toISOString().slice(0, 10);
  const up = setup({ "store.vps.call": [vps] });
  const a = await up.bot(BOSS, "巡检");
  await up.say(BOSS, { mentions: [a.at] });
  const q = (await call(up.core, HANDOFF_QUANT_ROUTES, ownerWho, "GET", "/api/v1/dispatch/handoff-quant?days=30")).body as unknown as HandoffQuant;
  assert.ok(q.days.includes(today), "今天有派活, 有样本");
  assert.equal(q.why?.[today], undefined, "有样本的天没有原因");
  assert.deepEqual(Object.keys(q.why!).sort(), [...q.missing].sort(), "每个缺的天都有原因");
  if (q.missing.includes(before)) assert.equal(q.why![before], "before");
  const quiet = q.missing.filter((d) => Date.parse(`${d}T00:00:00Z`) + DAY > HANDOFF_SINCE);
  assert.ok(quiet.every((d) => q.why![d] === "none"), JSON.stringify(q.why));
  const down = setup();
  const d = (await call(down.core, HANDOFF_QUANT_ROUTES, ownerWho, "GET", "/api/v1/dispatch/handoff-quant?days=2")).body as unknown as HandoffQuant;
  assert.deepEqual(d.days, []);
  assert.deepEqual(d.missing.map((x) => d.why![x]), ["unread", "unread"], "VPS 取不到只查了 Hub 表, 不说成没有交接");
  assert.equal(missWhy(HANDOFF_SINCE - DAY - 1, true), "before", "起记前优先于读不到");
});
