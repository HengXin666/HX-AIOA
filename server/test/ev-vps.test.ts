import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import type { Envelope } from "@hx-aioa/protocol";
import { evServer } from "../../services/ev-store/src/http";
import { EvService } from "../../services/ev-store/src/service";
import type { ChainAspect } from "../src/aop/run";
import type { Core } from "../src/core";
import { EvVps } from "../src/ev-vps/vps";
import { EventStore } from "../src/store";
import { EvStore } from "../src/store-ev";
import { memSql } from "./sql";

// ev 存 VPS (#1649): 插件挂在 store.ev.* 上, 后端是真的 ev-store 服务 (本机 HTTP); 结果与单后端一致, CF 不写 ev 行, 断开照常读, 恢复按 seq 回灌
const G = "g1";
const TOKEN = "t".repeat(32);
const msg = (id: string, text: string, more: Partial<Envelope> = {}): Envelope =>
  ({ id, seq: 0, ts: 1000 + Number(id.slice(1)), kind: "event", channel: G, source: { id: "user:u1", name: "u1", type: "user" }, priority: "happening", data: { title: text, severity: "normal" }, ...more }) as Envelope;
const card = (id: string, state: string, text = "") => msg(id, "回合", { dedupeKey: `turn:${id}`, data: { title: "回合", severity: "normal", card: { state, parts: text ? [{ type: "markdown", text }] : [] } } as never });
const EV_WRITE = /^\s*(insert\s+into|update|delete\s+from)\s+ev\b/i;

/** CF 的库: 数 ev 表改了几行 (插件自己的表与 sqlite_sequence 不算)。 */
function cfSql() {
  const sql = memSql();
  const meter = { evWrites: 0 };
  const exec = sql.exec.bind(sql);
  (sql as { exec: unknown }).exec = (q: string, ...b: unknown[]) => {
    const r = exec(q, ...b);
    if (EV_WRITE.test(q)) meter.evWrites += r.rowsWritten || (/\breturning\b/i.test(q) ? r.toArray().length : 0);
    return r;
  };
  return { sql, meter };
}

async function vpsServer() {
  const dbs = new Map<string, SqlStorage>();
  const svc = new EvService((hub) => ({ sql: dbs.get(hub) ?? (dbs.set(hub, memSql()), dbs.get(hub)!), tx: (fn) => fn() }));
  const server = evServer(svc, TOKEN).listen(0);
  await new Promise((r) => server.once("listening", r));
  return { svc, base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, close: () => new Promise((r) => server.close(r)) };
}

/** Hub 一侧: CF 的 EventStore + 门面, 链上只有 ev-vps 插件; cut 为真时连 VPS 的请求全失败。 */
function hub(base: string, cf = cfSql()) {
  const net = { cut: false, calls: 0 };
  const f = (async (url: string, init?: RequestInit) => {
    net.calls += 1;
    if (net.cut) throw new Error("连接被拒");
    return fetch(url, init);
  }) as typeof fetch;
  let vps: EvVps | null = null;
  const core = {
    users: { get: () => null, ownerId: () => "u1" },
    l2a: { aspects: (p: string): ChainAspect[] => (p.startsWith("store.ev.") && vps ? [{ plugin: "hengxin666.ev-vps", run: (x: unknown, next: () => Promise<unknown>) => vps!.run(p as never, x as never, next as never) }] : []) },
  } as unknown as Core;
  const store = new EvStore(new EventStore(cf.sql, (fn) => fn()), () => core);
  (core as { store: EvStore }).store = store;
  const ctx = { id: "hengxin666.ev-vps", sql: cf.sql, core: () => core, fetch: f, table: (n: string) => `p_ev_${n}` };
  return { store, cf, net, on: () => (vps = new EvVps(ctx as never, base, TOKEN)) };
}

/** 同一串读写 (与 store-ev-aop 同): 收集每一步的结果。 */
async function script(s: EvStore | EventStore): Promise<unknown[]> {
  const out: unknown[] = [];
  const a = await s.put(msg("e1", "一"), 1);
  out.push(a, await s.put(msg("e2", "二", { cid: "c2", dedupeKey: "k2" }), 2), await s.put(msg("e3", "三", { topic: 7 }), 3), await s.put(msg("e4", "四", { by: "u2" } as Partial<Envelope>), 4));
  out.push(await s.pendOpen(card("e5", "going")));
  const going = await s.put(card("e6", "going", "第一段"), 5);
  out.push(await s.hold(card("e6", "going", "第二段"), going), await s.get("e6"), await s.rewriteGoing(card("e6", "going", "第三段")), await s.settleInPlace(card("e6", "done", "完")), await s.settleInPlace(card("e5", "done", "")));
  out.push(await s.rewrite({ ...a, data: { title: "一改", severity: "normal" } } as Envelope));
  out.push(await s.lost("e6"), await s.get("e2"), await s.inChannel(G, 0, 10), await s.inChannelSince(G, 0, 10, true), await s.inChannelSince(G, 4, 10), await s.lastBy(G, "user:u1"), await s.lastBefore(G, 1003));
  out.push(await s.topicBefore(7, 99, 5), await s.groupBefore(G, 99, 5), await s.groupBefore(G, 99, 2), await s.scanBefore(G, 99, 5), await s.unreadBetween(G, 0, 99, "u1", 10), await s.floor());
  out.push(await s.withCards([], 0), await s.bySeq(2), await s.bySeqs([1, 2]), await s.byCid("c2", 0), await s.byDedupe("user:u1|k2"), await s.byDedupePrefix("user:u1|"));
  out.push(await s.since(0, 10), await s.since(3, 10), await s.since(0, 10, "event"), await s.sinceIn([G], 0, 10), await s.recentIn([G], 3), await s.before(99, 10, "event"), await s.recent(3), await s.head());
  out.push(await s.latest(2), await s.warmTail());
  out.push(await s.pruneTombstones(Date.now()), await s.clearGroup(G, 3), await s.head(), await s.since(0, 10));
  return out;
}
const norm = (v: unknown) => JSON.parse(JSON.stringify(v)) as unknown;

test("ev-vps: 每个 store.ev.* 的结果与只用 CF 一致, CF 一行 ev 都不写", async () => {
  const direct = norm(await script(new EventStore(memSql(), (fn) => fn())));
  const v = await vpsServer();
  try {
    const h = hub(v.base);
    h.on();
    assert.deepEqual(norm(await script(h.store)), direct);
    assert.equal(h.cf.meter.evWrites, 0);
  } finally {
    await v.close();
  }
});

test("ev-vps: 插件启用前的 CF 历史照读, VPS 的号接在历史之后, 两路按 seq 归并", async () => {
  const v = await vpsServer();
  try {
    const h = hub(v.base);
    for (const i of [1, 2, 3]) await h.store.put(msg(`h${i}`, `历史${i}`), i);
    h.on();
    const n = await h.store.put(msg("e4", "新"), 4);
    assert.equal(n.seq, 4);
    assert.deepEqual((await h.store.groupBefore(G, 99, 10)).map((e) => e.id), ["h1", "h2", "h3", "e4"]);
    assert.deepEqual((await h.store.since(2, 10)).map((e) => e.id), ["h3", "e4"]);
    assert.equal((await h.store.get("h2"))?.data.title, "历史2");
    assert.equal(await h.store.head(), 4);
    assert.equal(h.cf.meter.evWrites, 3, "只有启用前那三行");
  } finally {
    await v.close();
  }
});

test("ev-vps: VPS 断开时近期消息照常可读, 写落 CF; 恢复后按原 seq 回灌, CF 删净, 条数与 seq 一致", async () => {
  const v = await vpsServer();
  try {
    const h = hub(v.base);
    h.on();
    for (const i of [1, 2, 3]) await h.store.put(msg(`e${i}`, `在线${i}`), i);
    h.net.cut = true;
    assert.deepEqual((await h.store.groupBefore(G, 99, 10)).map((e) => e.id), ["e1", "e2", "e3"], "断开时窗口照答");
    const d1 = await h.store.put(msg("e4", "断开时一"), 4);
    const d2 = await h.store.put(msg("e5", "断开时二"), 5);
    assert.ok(d1.seq > 3 && d2.seq === d1.seq + 1, `降级号接在 VPS 之后: ${d1.seq} ${d2.seq}`);
    assert.deepEqual((await h.store.since(0, 10)).map((e) => e.id), ["e1", "e2", "e3", "e4", "e5"]);
    assert.ok(h.cf.meter.evWrites > 0);
    h.net.cut = false;
    await new Promise((r) => setTimeout(r, 15_100));
    const after = await h.store.since(0, 10);
    assert.deepEqual(after.map((e) => [e.id, e.seq]), [["e1", 1], ["e2", 2], ["e3", 3], ["e4", d1.seq], ["e5", d2.seq]]);
    for (let i = 0; i < 100 && (await h.store.local("store.ev.since", { seq: 0, limit: 10 })).evs.length; i++) await new Promise((r) => setTimeout(r, 20));
    const onVps = (await v.svc.call("", [{ point: "store.ev.since", in: { seq: 0, limit: 10 } }]))[0] as { out: { evs: Envelope[] } };
    assert.deepEqual(onVps.out.evs.map((e) => [e.id, e.seq]), [["e1", 1], ["e2", 2], ["e3", 3], ["e4", d1.seq], ["e5", d2.seq]], "VPS 上齐了");
    assert.equal((await h.store.local("store.ev.since", { seq: 0, limit: 10 })).evs.length, 0, "CF 删净");
    assert.equal((await h.store.put(msg("e6", "恢复后"), 6)).seq, d2.seq + 1);
  } finally {
    await v.close();
  }
});
