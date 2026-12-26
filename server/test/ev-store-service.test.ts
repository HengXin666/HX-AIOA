import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import type { Envelope } from "@hx-aioa/protocol";
import { evServer } from "../../services/ev-store/src/http";
import { PATH_CALL, PATH_FILL, PATH_HEALTH } from "../src/ev-vps/wire";
import { EvService } from "../../services/ev-store/src/service";
import { EventStore } from "../src/store";
import type { EvPoints } from "../src/store-ev";
import type { FillRow } from "../src/store-fill";
import { EV_CORE } from "../src/store-ev-core";
import { memSql } from "./sql";

// ev-store 服务 (#1649): 同一串 store.ev.* 经 HTTP 打到服务上, 与 Hub 里直调 EventStore 结果一字不差; 取号下界, 分库, 汇总副作用, 回灌, 令牌
const G = "g1";
const TOKEN = "t".repeat(32);
const msg = (id: string, text: string, more: Partial<Envelope> = {}): Envelope =>
  ({ id, seq: 0, ts: 1000 + Number(id.slice(1)), kind: "event", channel: G, source: { id: "user:u1", name: "u1", type: "user" }, priority: "happening", data: { title: text, severity: "normal" }, ...more }) as Envelope;
const card = (id: string, state: string, text = "") => msg(id, "回合", { dedupeKey: `turn:${id}`, data: { title: "回合", severity: "normal", card: { state, parts: text ? [{ type: "markdown", text }] : [] } } as never });

type Call = <P extends keyof EvPoints>(p: P, x: EvPoints[P]["in"], min?: number) => Promise<EvPoints[P]["out"]>;

async function serve() {
  const dbs = new Map<string, SqlStorage>();
  const server = evServer(new EvService((hub) => ({ sql: dbs.get(hub) ?? (dbs.set(hub, memSql()), dbs.get(hub)!), tx: (fn) => fn() })), TOKEN).listen(0);
  await new Promise((r) => server.once("listening", r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const post = async (path: string, body: unknown, token = TOKEN) => fetch(base + path, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(body) });
  const call: Call = async (point, x, min) => {
    const res = await post(PATH_CALL, { hub: "", calls: [{ point, in: x, ...(min ? { min } : {}) }] });
    assert.equal(res.status, 200, await res.clone().text());
    const r = ((await res.json()) as { results: { out: never; err?: string }[] }).results[0]!;
    assert.equal(r.err, undefined);
    return r.out;
  };
  return { base, post, call, close: () => new Promise((r) => server.close(r)) };
}

/** 同一串读写 (写, 进行中卡, 原地落定, 各种读, 清群): 收集每一步的结果。 */
async function script(call: Call): Promise<unknown[]> {
  const out: unknown[] = [];
  const put = async (ev: Envelope, now: number) => (await call("store.ev.put", { ev, now, fresh: false })).ev;
  const a = await put(msg("e1", "一"), 1);
  out.push(a, await put(msg("e2", "二", { cid: "c2", dedupeKey: "k2" }), 2), await put(msg("e3", "三", { topic: 7 }), 3), await put(msg("e4", "四", { by: "u2" } as Partial<Envelope>), 4));
  out.push(await call("store.ev.pendOpen", { ev: card("e5", "going") }));
  const going = await put(card("e6", "going", "第一段"), 5);
  out.push(await call("store.ev.hold", { ev: card("e6", "going", "第二段"), prev: going }), await call("store.ev.rewriteGoing", { ev: card("e6", "going", "第三段") }), await call("store.ev.settleInPlace", { ev: card("e6", "done", "完") }));
  out.push(await call("store.ev.rewrite", { ev: { ...a, data: { title: "一改", severity: "normal" } } as Envelope, dedupe: false }));
  out.push(await call("store.ev.lost", { id: "e6" }), await call("store.ev.get", { id: "e2" }), await call("store.ev.inChannel", { channel: G, since: 0, limit: 10, groupOnly: false }), await call("store.ev.inChannelSince", { channel: G, cursor: 0, limit: 10, groupOnly: true }));
  out.push(await call("store.ev.lastBy", { grp: G, sourceId: "user:u1" }), await call("store.ev.lastBefore", { grp: G, ts: 1003 }), await call("store.ev.topicBefore", { topic: 7, before: 99, limit: 5 }));
  out.push(await call("store.ev.groupBefore", { key: G, before: 99, limit: 5, groupOnly: false }), await call("store.ev.scanBefore", { key: G, before: 99, limit: 5 }), await call("store.ev.unreadBetween", { key: G, after: 0, before: 99, me: "u1", cap: 10, groupOnly: false }));
  out.push(await call("store.ev.floor", {}), await call("store.ev.withCards", { evs: [], since: 0 }), await call("store.ev.bySeq", { seq: 2 }), await call("store.ev.bySeqs", { seqs: [1, 2] }), await call("store.ev.byCid", { cid: "c2", since: 0 }));
  out.push(await call("store.ev.byDedupe", { key: "user:u1|k2" }), await call("store.ev.byDedupePrefix", { prefix: "user:u1|" }), await call("store.ev.since", { seq: 0, limit: 10 }), await call("store.ev.since", { seq: 0, limit: 10, kind: "event" }));
  out.push(await call("store.ev.sinceIn", { grps: [G], seq: 0, limit: 10 }), await call("store.ev.recentIn", { grps: [G], n: 3 }), await call("store.ev.before", { seq: 99, limit: 10, kind: "event" }), await call("store.ev.recent", { n: 3 }), await call("store.ev.head", {}));
  out.push(await call("store.ev.latest", { n: 2 }), await call("store.ev.warmTail", {}));
  out.push(await call("store.ev.pruneTombstones", { cutoff: Date.now() }), await call("store.ev.clearGroup", { key: G, before: 3 }), await call("store.ev.head", {}));
  return out;
}

test("ev-store: 每个 store.ev.* 经 HTTP 的结果与 Hub 直调 EventStore 一致 (JSON 往返后)", async () => {
  const raw = new EventStore(memSql(), (fn) => fn());
  const direct = JSON.parse(JSON.stringify(await script(async (p, x) => (EV_CORE[p] as (s: EventStore, y: unknown) => never)(raw, x))));
  const s = await serve();
  try {
    assert.deepEqual(await script(s.call), direct);
  } finally {
    await s.close();
  }
});

test("ev-store: 写带 min 时新号大于 min (Hub 见过的最大号), 读不动序列; 不同 Hub 实例分库", async () => {
  const s = await serve();
  try {
    assert.equal((await s.call("store.ev.put", { ev: msg("e1", "一"), now: 1, fresh: false })).ev.seq, 1);
    assert.equal((await s.call("store.ev.put", { ev: msg("e2", "二"), now: 2, fresh: false }, 1000)).ev.seq, 1001);
    const read = (await (await s.post(PATH_CALL, { calls: [{ point: "store.ev.get", in: { id: "e2" }, min: 5000 }] })).json()) as { results: { out: { ev: Envelope } }[] };
    assert.equal(read.results[0]!.out.ev.seq, 1001);
    assert.equal((await s.call("store.ev.put", { ev: msg("e3", "三"), now: 3, fresh: false })).ev.seq, 1002, "读不抬序列");
    const sub = (await (await s.post(PATH_CALL, { hub: "sub1", calls: [{ point: "store.ev.head", in: {} }, { point: "store.ev.put", in: { ev: msg("e1", "子号"), now: 1, fresh: false } }] })).json()) as { results: { out: { seq?: number; ev?: Envelope } }[] };
    assert.deepEqual([sub.results[0]!.out.seq, sub.results[1]!.out.ev!.seq], [0, 1], "子号 Hub 是另一个库");
  } finally {
    await s.close();
  }
});

test("ev-store: 写的议题汇总副作用随结果带回 (Hub 照做), 一次多条按先后跑", async () => {
  const s = await serve();
  try {
    const res = (await (await s.post(PATH_CALL, { calls: [{ point: "store.ev.put", in: { ev: msg("e1", "议题里", { topic: 3 }), now: 1, fresh: false } }, { point: "store.ev.head", in: {} }] })).json()) as { results: { out: unknown; stat?: { op: string }[] }[] };
    assert.deepEqual(res.results[0]!.stat?.map((o) => o.op), ["statMove"]);
    assert.deepEqual(res.results[1]!.out, { seq: 1 });
  } finally {
    await s.close();
  }
});

test("ev-store: 回灌按原 seq 整行插, 同 id 已有更新版的跳过, 重复回灌不重插; 之后的读与写接得上", async () => {
  const s = await serve();
  try {
    await s.call("store.ev.put", { ev: msg("e1", "一"), now: 1, fresh: false }, 10);
    const row = (e: Envelope, seq: number): FillRow => ({ seq, id: e.id, ts: e.ts, kind: e.kind, dedupe: null, body: JSON.stringify({ ...e, seq: undefined }), grp: G, gone: null, cid: null, topic: null, rev: null });
    const rows = [row(msg("e7", "降级期一"), 20), row(msg("e8", "降级期二"), 21), row(msg("e1", "旧版"), 5)];
    const fill = async () => (await (await s.post(PATH_FILL, { hub: "", rows })).json()) as { filled: number; seq: number };
    assert.deepEqual(await fill(), { filled: 2, seq: 21 });
    assert.deepEqual(await fill(), { filled: 0, seq: 21 }, "幂等");
    assert.deepEqual((await s.call("store.ev.since", { seq: 0, limit: 10 })).evs.map((e) => [e.id, e.seq, e.data.title]), [["e1", 11, "一"], ["e7", 20, "降级期一"], ["e8", 21, "降级期二"]]);
    assert.equal((await s.call("store.ev.put", { ev: msg("e9", "恢复后"), now: 9, fresh: false })).ev.seq, 22);
  } finally {
    await s.close();
  }
});

test("ev-store: 没令牌或令牌不对 401, 不认识的切点 400, 健康检查不要令牌", async () => {
  const s = await serve();
  try {
    assert.equal((await s.post(PATH_CALL, { calls: [{ point: "store.ev.head", in: {} }] }, "x".repeat(32))).status, 401);
    assert.equal((await s.post(PATH_CALL, { calls: [{ point: "store.ev.nope", in: {} }] })).status, 400);
    const h = await fetch(s.base + PATH_HEALTH);
    assert.equal(h.status, 200);
    assert.equal(((await h.json()) as { ok: boolean }).ok, true);
  } finally {
    await s.close();
  }
});
