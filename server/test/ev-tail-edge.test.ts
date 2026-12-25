import assert from "node:assert/strict";
import { test } from "node:test";
import type { Envelope } from "@hx-aioa/protocol";
import { OVERVIEW_SCAN, RECENT_SCAN } from "../src/constants";
import { buildOverview } from "../src/group";
import { Pipeline } from "../src/pipeline";
import { EventStore, type TailEdge, type TailSnap } from "../src/store";
import { chatCore } from "./chat-core";
import { memSql } from "./sql";

// #1389: Hub 冷唤醒后 mailIn 入库 (同类合并看最近 300 条) 与总览 (最近 1000 条) 不再整段读 ev, 从边缘快照接上只补增量
const ROUTE = { action: "push", channels: ["ws"], reason: "测试" } as const;
const MAIL = { id: "mail:github", name: "github", type: "email" };

// 假的 Cache API: 存 JSON 串, 和真的一样每次取出来是新对象
function fakeEdge(): TailEdge & { has(): boolean } {
  let body: string | null = null;
  return {
    get: async () => (body ? (JSON.parse(body) as TailSnap) : null),
    put: async (s) => void (body = JSON.stringify(s)),
    drop: async () => void (body = null),
    has: () => body !== null,
  };
}

// 数 ev 上 SELECT 返回的行; 这几条都走主键 (倒序 LIMIT, MAX, seq > ?), 返回行就是读到的行
function meter(sql: SqlStorage) {
  const exec = sql.exec.bind(sql);
  let rows = 0;
  sql.exec = ((q: string, ...b: unknown[]) => {
    const r = exec(q, ...b);
    if (/^\s*select\b/i.test(q) && /\bFROM ev\b/.test(q)) rows += r.toArray().length;
    return r;
  }) as typeof sql.exec;
  return { take: () => ((r) => ((rows = 0), r))(rows) };
}

function mailEv(i: number, now: number): Envelope {
  return { id: `e_${i}`, seq: 0, ts: now - (2_000 - i) * 1000, kind: "event", channel: "mail", source: MAIL, priority: i % 50 ? "worth_reading" : "need_me", data: { title: `信 ${i}`, severity: "info" } } as Envelope;
}

function seed(n: number, now: number) {
  const sql = memSql();
  const edge = fakeEdge();
  const a = new EventStore(sql, (fn) => fn(), edge);
  for (let i = 0; i < n; i++) a.put(mailEv(i, now));
  return { sql, edge, a };
}

// 同一个库换一个实例 = DO 回收后重新唤醒, 内存尾巴是空的
const cold = (sql: SqlStorage, edge: TailEdge | null) => new EventStore(sql, (fn) => fn(), edge);
const truth = (sql: SqlStorage, n: number) => cold(sql, null).recent(n);

function pipelineOn(store: EventStore) {
  const t = chatCore();
  return new Pipeline({} as never, {} as never, store, { rules: async () => [] } as never, {} as never, t.core.sockets, {} as never);
}

test("mailIn 入库: 冷实例的同类合并扫描从 300 行降到 1 + 新行", async () => {
  const now = Date.now();
  const { sql, edge, a } = seed(1_200, now);
  a.recent(OVERVIEW_SCAN);
  await a.edgeIdle();
  // 快照之后又来了 2 封 (上一个实例写的, 快照里没有)
  a.put(mailEv(1_200, now));
  a.put(mailEv(1_201, now));
  const m = meter(sql);

  const before = cold(sql, null);
  await pipelineOn(before).ingest(mailEv(5_000, now) as Envelope, null, ROUTE);
  const baseline = m.take();

  const after = cold(sql, edge);
  await pipelineOn(after).ingest(mailEv(5_001, now) as Envelope, null, ROUTE);
  const reads = m.take();

  assert.ok(baseline >= RECENT_SCAN, `改前读 ${baseline} 行`);
  assert.ok(reads <= 4, `改后读 ${reads} 行 (MAX(seq) 1 + 新行 3)`);
  assert.deepEqual(after.recent(RECENT_SCAN), truth(sql, RECENT_SCAN));
});

test("总览: 冷实例的 1000 行扫描降到 1 + 新行, 总览内容和整段读一致", async () => {
  const now = Date.now();
  const { sql, edge, a } = seed(1_500, now);
  a.recent(OVERVIEW_SCAN);
  await a.edgeIdle();
  a.put(mailEv(1_500, now));
  const m = meter(sql);

  const base = buildOverview(cold(sql, null).recent(OVERVIEW_SCAN), [], now);
  const baseline = m.take();

  const b = cold(sql, edge);
  await b.latest(OVERVIEW_SCAN);
  const got = buildOverview(b.recent(OVERVIEW_SCAN), [], now);
  const reads = m.take();

  assert.equal(baseline, OVERVIEW_SCAN);
  assert.ok(reads <= 2, `改后读 ${reads} 行`);
  assert.deepEqual(got, base);
});

test("覆盖 put (同 id 换新 seq) 与原地改正文: 冷实例看到的是最新版", async () => {
  const now = Date.now();
  const { sql, edge, a } = seed(400, now);
  a.recent(RECENT_SCAN);
  await a.edgeIdle();
  a.put({ ...mailEv(399, now), data: { title: "改过标题", severity: "info" } } as Envelope);
  const row = a.recent(RECENT_SCAN).find((x) => x.id === "e_390")!;
  assert.ok(a.rewrite({ ...row, data: { ...row.data, title: "原地改" } } as Envelope));
  await a.edgeIdle();

  const b = cold(sql, edge);
  await b.latest(RECENT_SCAN);
  const got = b.recent(RECENT_SCAN);
  assert.deepEqual(got, truth(sql, RECENT_SCAN));
  assert.equal(got.filter((x) => x.id === "e_399").length, 1);
  assert.equal((got.find((x) => x.id === "e_390")!.data as { title: string }).title, "原地改");
});

test("清群 / 清墓碑删快照, 冷实例回落整段读, 结果不带已删的行", async () => {
  const now = Date.now();
  const { sql, edge, a } = seed(400, now);
  a.recent(RECENT_SCAN);
  await a.edgeIdle();
  assert.ok(edge.has());
  a.clearGroup("mail", 300);
  await a.edgeIdle();
  assert.equal(edge.has(), false);

  const m = meter(sql);
  const b = cold(sql, edge);
  await b.latest(RECENT_SCAN);
  assert.deepEqual(b.recent(RECENT_SCAN), truth(sql, RECENT_SCAN));
  assert.ok(m.take() >= 100, "没有快照时照旧整段读");
  assert.equal(b.recent(RECENT_SCAN).some((x) => x.seq < 300), false);
});

test("没有边缘缓存 (node, 或 Cache API 不可用) 时行为与改前一致", async () => {
  const now = Date.now();
  const sql = memSql();
  const s = cold(sql, null);
  for (let i = 0; i < 50; i++) s.put(mailEv(i, now));
  await s.latest(RECENT_SCAN);
  assert.deepEqual(s.recent(RECENT_SCAN), truth(sql, RECENT_SCAN));
});
