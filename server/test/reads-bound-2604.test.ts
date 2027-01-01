import assert from "node:assert/strict";
import { test } from "node:test";
import { API_V1, IDLE_LOG_MAX, PATH_NEED_ME, ctxMention, type CtxIdleRound, type Thread, type ThreadEntry, type ThreadSaid } from "@hx-aioa/protocol";
import { ChatReads } from "../src/chat-read";
import { CONVERGE_ROUTES } from "../src/converge/api";
import { handoffObsSchema, LAST_TO, RANGE } from "../src/ctx/handoff-store";
import { HUB_SNAP_MSGS, hubSnap } from "../src/ctx/hub-snap";
import { IDLE_LOG_BYTES, IDLE_ROUND_LIST_MAX, idleLogNext } from "../src/ctx/idle-run";
import { LIVE_OF_TOPIC, TAIL_OF_THREAD, threadSchema, ThreadStore } from "../src/ctx/thread-store";
import { GATES_PENDING_SQL, topicSchema } from "../src/topic/store";
import { OWNER_UID, call, ownerWho } from "./chat-core";
import { memSql } from "./sql";
import { G, setup, topicOf } from "./topic-core";

// oa1 批次行读加上界 (#2604): Hub 检测快照只读没结且挂议题的线程与每条最新 20 条, /need-me 不再每次读全部群已读, 关卡与交接退化路径走索引, 送达簿有字节上限
const plan = (sql: SqlStorage, q: string, ...b: unknown[]) => sql.exec<{ detail: string }>(`EXPLAIN QUERY PLAN ${q}`, ...b).toArray().map((r) => r.detail).join(" | ");
const NOW = 1_800_000_000_000;

/** 数进库的语句: 按正则数 exec 次数。 */
function spy(sql: SqlStorage) {
  const seen: string[] = [];
  const wrapped = { exec: (q: string, ...b: unknown[]) => (seen.push(q), sql.exec(q, ...(b as SqlStorageValue[]))) } as unknown as SqlStorage;
  return { sql: wrapped, count: (re: RegExp) => seen.filter((q) => re.test(q)).length };
}

test("EXPLAIN: 没结线程按议题走部分索引 ctx_thread_live, 最新几条按主键倒读, 都不建临时排序", () => {
  const sql = memSql();
  threadSchema(sql);
  const live = plan(sql, LIVE_OF_TOPIC, 7, 500);
  assert.match(live, /USING (COVERING )?INDEX ctx_thread_live \(topic=\?\)/);
  assert.doesNotMatch(live, /TEMP B-TREE/);
  const tail = plan(sql, TAIL_OF_THREAD, "th", 20);
  assert.match(tail, /USING PRIMARY KEY \(thread=\?\)/);
  assert.doesNotMatch(tail, /TEMP B-TREE/);
});

test("EXPLAIN: 关卡待评审走 topic_gate_pending, 不扫 topic 全表", () => {
  const sql = setup().sql;
  topicSchema(sql);
  const p = plan(sql, GATES_PENDING_SQL);
  assert.match(p, /USING INDEX topic_gate_pending/);
  assert.doesNotMatch(p, /^SCAN topic$/m);
});

test("EXPLAIN: 交接观测退化路径 上一手 走 (room, to_id, seq), 按时刻范围走 (at)", () => {
  const sql = memSql();
  handoffObsSchema(sql);
  const last = plan(sql, LAST_TO, "r", "ctx:a");
  assert.match(last, /USING (COVERING )?INDEX handoff_obs_to \(room=\? AND to_id=\?\)/);
  assert.doesNotMatch(last, /TEMP B-TREE/);
  assert.match(plan(sql, RANGE, NOW - 1, NOW), /USING INDEX handoff_obs_at \(at>\? AND at<\?\)/);
});

const th = (id: string, topic: number, state: Thread["state"]): Thread => ({ id, topic, mode: "consult", from: "a", to: "b", state, seq: 1, round: 1, hop: 0, packet: { goal: "g", acceptance: [], done_so_far: "", decisions: [], open_questions: [], artifacts: [], constraints: [], grants: [] }, at: NOW, last: NOW });
const msg = (thread: string, seq: number): ThreadEntry => ({ thread, seq, kind: "progress", from: "b", at: NOW + seq, text: `第 ${seq} 条` }) as unknown as ThreadEntry;

test("线程存储: liveOf 只给这个议题没结的 (结了的, ask 别名 topic 0 不给), 结了以后出索引; tail 给最新 n 条升序", () => {
  const sql = memSql();
  threadSchema(sql);
  const s = new ThreadStore(sql);
  s.put(th("t1", 7, "working"));
  s.put(th("t2", 7, "accepted"));
  s.put(th("t3", 7, "rejected"));
  s.put(th("t4", 7, "closed"));
  s.put(th("t5", 0, "working"));
  s.put(th("t6", 8, "requested"));
  s.put(th("t7", 7, "escalated"));
  assert.deepEqual(s.liveOf(7, 10).map((t) => t.id), ["t7", "t1"], "新开的在前");
  assert.deepEqual(s.liveOf(7, 1).map((t) => t.id), ["t7"]);
  s.put(th("t7", 7, "closed"));
  assert.deepEqual(s.liveOf(7, 10).map((t) => t.id), ["t1"], "结了 put 改 body 后自动出部分索引");
  assert.deepEqual(s.liveOf(0, 10).map((t) => t.id), ["t5"], "topic 0 只有按 0 问才出来, 快照从不按 0 问");
  for (let i = 1; i <= 30; i++) s.add(msg("t1", i), "b");
  assert.deepEqual(s.tail("t1", 20).map((e) => e.seq), Array.from({ length: 20 }, (_, i) => i + 11));
  assert.deepEqual(s.tail("t1", 50).map((e) => e.seq).length, 30);
});

test("hubSnap: 长线程只带最新 HUB_SNAP_MSGS 条; 结了的线程与 ask 别名不进; 线程表一行都不整表读", async () => {
  const t = setup();
  threadSchema(t.sql);
  handoffObsSchema(t.sql);
  const a = await t.grant({ kind: "room", channel: G });
  const b = await t.grant({ kind: "room", channel: G });
  const topic = topicOf(await t.api(ownerWho, "POST", `${API_V1}/chats/${G}/topics`, { title: "导出慢" })).id;
  const r = await a.req("POST", `/topics/${topic}/threads`, { to: b.id, mode: "consult", packet: { goal: "查根因", acceptance: ["给出根因"], done_so_far: "", constraints: [] } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const id = (r.body as ThreadSaid).thread.id;
  assert.equal((await b.req("POST", `/threads/${id}/msgs`, { kind: "ack", restate: "收到" })).status, 200);
  for (let i = 0; i < 25; i++) assert.equal((await b.req("POST", `/threads/${id}/msgs`, { kind: "progress", text: `在查 ${i}` })).status, 200);
  const store = new ThreadStore(t.sql);
  const done = th("done-1", topic, "accepted");
  store.put({ ...done, from: a.id, to: b.id });
  store.put({ ...th("ask-1", 0, "working"), from: a.id, to: b.id });
  const s = spy(t.ctx.store.sql);
  Object.defineProperty(t.ctx.store, "sql", { value: s.sql, configurable: true });
  const snap = hubSnap(t.core, OWNER_UID, Date.now());
  assert.deepEqual(snap.threads.map((x) => x.id), [id]);
  const got = snap.threads[0]!;
  assert.equal(got.msgs.length, HUB_SNAP_MSGS);
  assert.equal(got.msgs.at(-1)!.seq, 27, "最新一条在最后");
  assert.equal(got.msgs[0]!.seq, 27 - HUB_SNAP_MSGS + 1);
  assert.deepEqual([got.from, got.to], [ctxMention(a.id), ctxMention(b.id)]);
  assert.equal(s.count(/FROM ctx_thread ORDER BY/), 0, "不再按 rowid 倒序读最近 500 条线程");
  assert.equal(s.count(/ctx_thread_msg WHERE thread = \? AND seq > \?/), 0, "不再从第一条读 200 条");
});

test("/need-me: 不再每次读这个人全部群的已读; 同一群的已读位置第二次起不进库, 前进后照样算对", async () => {
  const t = setup();
  Object.assign(t.core, { agents: { list: async () => [] } });
  let all = 0;
  const orig = ChatReads.prototype.all;
  ChatReads.prototype.all = function (uid: string) {
    all++;
    return orig.call(this, uid);
  };
  try {
    for (let i = 0; i < 3; i++) assert.equal((await call(t.core, CONVERGE_ROUTES, ownerWho, "GET", PATH_NEED_ME)).status, 200);
  } finally {
    ChatReads.prototype.all = orig;
  }
  assert.equal(all, 0);
});

test("ChatReads.get: 主键读一次后记在内存, mark 前进时跟着改, 删群 / 删人后重读", () => {
  const base = memSql();
  const s = spy(base);
  const r = new ChatReads(s.sql);
  const sel = /SELECT channel, read FROM chat_read WHERE uid = \? AND channel = \?/;
  assert.equal(r.get("u", "g"), 0);
  assert.equal(r.get("u", "g"), 0);
  assert.equal(s.count(sel), 1);
  assert.equal(r.mark("u", "g", 5), true);
  assert.equal(r.get("u", "g"), 5);
  assert.equal(r.mark("u", "g", 3), false, "不前进不写");
  assert.equal(r.get("u", "g"), 5);
  assert.equal(s.count(sel), 1);
  r.dropChannel("g");
  assert.equal(r.get("u", "g"), 0);
  assert.equal(s.count(sel), 2);
  r.mark("u", "g", 9);
  r.forget("u");
  assert.equal(r.get("u", "g"), 0);
  assert.equal(new ChatReads(base).get("u", "g"), 0, "库里也删了");
});

const round = (at: number, extra: Partial<CtxIdleRound> = {}): CtxIdleRound => ({ at, by: "cron", force: false, items: 0, sent: [], skipped: [], ...extra });

test("送达簿: 轮数上限照旧; 整份超字节上限丢最旧的轮; 单轮自己超了列表截短, 最新一轮总留着", () => {
  const log = Array.from({ length: 60 }, (_, i) => round(NOW - i));
  const next = idleLogNext(round(NOW + 1), log);
  assert.equal(next.length, IDLE_LOG_MAX);
  assert.deepEqual(next.slice(0, 3).map((r) => r.at), [NOW + 1, NOW, NOW - 1]);
  const fat = (at: number) => round(at, { topicShadow: { lease: [], progress: Array.from({ length: 3000 }, (_, i) => ({ topic: i, age: 1_000_000 + i })) } });
  const big = idleLogNext(fat(NOW + 1), [fat(NOW), fat(NOW - 1), fat(NOW - 2)], 200_000);
  assert.ok(JSON.stringify(big).length <= 200_000);
  assert.deepEqual(big.map((r) => r.at), [NOW + 1, NOW], "超了从最旧的丢");
  const huge = round(NOW, { skipped: Array.from({ length: 50_000 }, (_, i) => ({ key: `k${i}`, room: "r", why: "dedupe" as const })), topicShadow: { lease: [], progress: Array.from({ length: 50_000 }, (_, i) => ({ topic: i, age: i })) } });
  const one = idleLogNext(huge, [round(NOW - 1)]);
  assert.equal(one[0]!.skipped.length, IDLE_ROUND_LIST_MAX);
  assert.equal(one[0]!.topicShadow!.progress.length, IDLE_ROUND_LIST_MAX);
  assert.ok(JSON.stringify(one).length <= IDLE_LOG_BYTES);
});
