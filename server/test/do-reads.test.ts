import assert from "node:assert/strict";
import { test } from "node:test";
import type { HxoaTokenEvent } from "@hx-aioa/protocol";
import type { Envelope } from "@hx-aioa/protocol";
import { Directory } from "../src/accounts/directory";
import { ChatStore } from "../src/chat-store";
import { ProjectStore } from "../src/projects/store";
import { RoomStore } from "../src/rooms";
import { EventStore } from "../src/store";
import { TREND_KEEP_MS, TrendStore } from "../src/github/trend";
import type { TrendRow } from "../src/github/trend-fetch";
import { MappingStore } from "../src/hxoa/mapping";
import { PushStore } from "../src/hxoa/push-store";
import { SchemaVer } from "../src/schema-ver";
import { memKv } from "./github-kv";
import { memSql } from "./sql";

// #1174 DO 读热点治理: 行为不变, 只是读得少

// 模拟 #1355 前写进冻结表的历史 (同原 audit() 的列)
const seedAudit = (sql: SqlStorage, conn: string, u: string, e: HxoaTokenEvent, got: number) =>
  sql.exec("INSERT INTO p_hengxin666_hxoa_push_audit (conn, u, at, got, event, tok, label, ws, ws_name, ip) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)", conn, u, e.at, got, e.event, e.token.id, e.token.label, e.token.workspace, "", "");
const ev = (i: number): HxoaTokenEvent => ({ at: 1_000 + i, event: "connected", token: { id: `t${i}`, label: "x", workspace: "w" } }) as unknown as HxoaTokenEvent;

test("审计冻结表 (#1355): 没有写入口, events() 只读兜底按 (conn, id) 索引分页, 新的在前", () => {
  const sql = memSql();
  const s = new PushStore(sql);
  assert.equal("audit" in s, false);
  for (let i = 0; i < 10; i++) seedAudit(sql, i % 2 ? "c2" : "c1", "u", ev(i), i);
  const { events, more } = s.events("c1", 3);
  assert.deepEqual(events.map((e) => e.tok), ["t8", "t6", "t4"]);
  assert.equal(more, true);
  assert.deepEqual(s.events("c1", 3, events[2]!.id).events.map((e) => e.tok), ["t2", "t0"]);
  const plan = JSON.stringify(sql.exec("EXPLAIN QUERY PLAN SELECT id, at, got, event, tok, label, ws, ws_name, ip FROM p_hengxin666_hxoa_push_audit WHERE conn = ? AND id < ? ORDER BY id DESC LIMIT ?", "c1", 1e15, 4).toArray());
  assert.match(plan, /p_hengxin666_hxoa_push_audit_conn/);
  assert.doesNotMatch(plan, /TEMP B-TREE/);
});

test("账号目录: 用户读走内存, 改名, 改密码, 删号后立刻读到新值 (#1174)", () => {
  const sql = memSql();
  const d = new Directory(sql);
  const a = d.createUser("Alice", "A", "owner", "active", "p1");
  const b = d.createUser("bob", "B", "member", "active", "p2");
  assert.equal(d.find("ALICE")?.id, a.id);
  assert.equal(d.find(b.id)?.name, "bob");
  assert.equal(d.withPass("BOB")?.pass, "p2");
  assert.equal(d.owner()?.id, a.id);
  const got = d.user(b.id)!;
  got.display = "改了也不影响副本";
  assert.equal(d.user(b.id)?.display, "B");
  d.saveUser({ ...b, display: "Bob" });
  assert.equal(d.user(b.id)?.display, "Bob");
  d.setPass(b.id, "p3");
  assert.equal(d.passOf(b.id), "p3");
  d.deleteUser(b.id);
  assert.equal(d.user(b.id), null);
  assert.deepEqual(d.users().map((u) => u.id), [a.id]);
  // 用户行的副本不含密码哈希 (#1416): 密码按 id 现查一行, 绕过 Directory 改的也读得到
  sql.exec("UPDATE acct_user SET pass = 'x'");
  assert.equal(d.passOf(a.id), "x");
});

const NOW = Date.parse("2026-12-24T00:00:00Z");
const row = (k: string, kind: TrendRow["kind"], ts: number, v = 1): TrendRow => ({ k, kind, ts, body: { v } }) as unknown as TrendRow;

test("走势快照增量: 没变不写, 整周过期删, 整份重拿时没出现的 star / 新建仓库删, 足迹按时间取 (#1174)", async () => {
  const kv = memKv();
  const s = new TrendStore(kv.storage, memSql());
  const old = NOW - TREND_KEEP_MS - 8 * 24 * 3600_000;
  const first = [row("c1", "commit" as TrendRow["kind"], NOW - 1000), row("c2", "commit" as TrendRow["kind"], NOW - 2000), row("s1", "star", old), row("s2", "star", NOW - 5), row("r1", "repo", NOW - 9), row("x", "commit" as TrendRow["kind"], old)];
  // 本周一块 + 足迹一块 + 目录
  assert.equal(await s.put(first, true, NOW), 3);
  assert.equal(await s.put(first, true, NOW), 0);
  assert.equal(await s.put([row("c1", "commit" as TrendRow["kind"], NOW - 1000, 2), row("s2", "star", NOW - 5), row("r1", "repo", NOW - 9)], true, NOW), 2);
  assert.deepEqual((await s.since(0)).map((r) => r.k).sort(), ["c1", "c2", "r1", "s2"]);
  assert.deepEqual((await s.since(0)).find((r) => r.k === "c1")?.body, { v: 2 });
  // 整周过期: 删周块并改目录
  assert.equal(await s.put([], false, NOW + TREND_KEEP_MS + 8 * 24 * 3600_000), 2);
  assert.deepEqual((await s.footprints("star")).map((r) => r.k), ["s2"]);
  assert.deepEqual((await s.footprints("repo")).map((r) => r.k), ["r1"]);
  assert.deepEqual((await new TrendStore(kv.storage, memSql()).since(0)).map((r) => r.k).sort(), ["r1", "s2"], "新实例读到的与内存一致");
});

const tick = () => new Promise<void>((r) => queueMicrotask(r));
test("schema_ver: 判列结果存一行, 新实例不再查库; ALTER / DROP / 真建表后重新查 (#1174)", async () => {
  const sql = memSql();
  let hits = 0;
  const raw: SqlStorage["exec"] = ((q: string, ...b: SqlStorageValue[]) => {
    if (/pragma_table_info/.test(q)) hits++;
    return sql.exec(q, ...b);
  }) as SqlStorage["exec"];
  const cols = (v: SchemaVer, t: string) => v.exec(raw, `SELECT name FROM pragma_table_info('${t}')`, []).toArray().map((r) => r.name);
  sql.exec("CREATE TABLE a (x TEXT)");
  const v1 = new SchemaVer(sql);
  assert.deepEqual(cols(v1, "a"), ["x"]);
  assert.deepEqual(cols(v1, "a"), ["x"]);
  assert.equal(v1.exec(raw, "SELECT 1 FROM pragma_table_info(?) LIMIT 1", ["nope"]).toArray().length, 0);
  assert.equal(hits, 2);
  await tick();
  // 新唤醒: 读 schema_ver 那一行就够
  const v2 = new SchemaVer(sql);
  assert.deepEqual(cols(v2, "a"), ["x"]);
  assert.equal(v2.exec(raw, "SELECT 1 FROM pragma_table_info(?) LIMIT 1", ["nope"]).toArray().length, 0);
  assert.equal(hits, 2);
  v2.exec(raw, "CREATE TABLE IF NOT EXISTS a (x TEXT)", []);
  assert.deepEqual(cols(v2, "a"), ["x"]);
  assert.equal(hits, 2);
  v2.exec(raw, "ALTER TABLE a ADD COLUMN y TEXT", []);
  assert.deepEqual(cols(v2, "a"), ["x", "y"]);
  assert.equal(hits, 3);
  await tick();
  assert.deepEqual(cols(new SchemaVer(sql), "a"), ["x", "y"]);
  v2.exec(raw, "DROP TABLE a", []);
  assert.deepEqual(cols(v2, "a"), []);
  assert.equal(hits, 4);
});

// #1281: 数一下真正打到库上的查询 (写也算), 缓存命中时应为 0
function counted() {
  const raw = memSql();
  const seen: string[] = [];
  const sql = { exec: (q: string, ...a: SqlStorageValue[]) => (seen.push(q), raw.exec(q, ...a)) } as unknown as SqlStorage;
  return { sql, seen, reads: () => seen.splice(0).filter((q) => /^\s*SELECT/i.test(q)).length };
}

test("群成员与群位置: 读走内存, 结构写入 (加人, 进项目, 挪群) 后立刻读到, 已读只改那一行不重读 (#1281)", () => {
  const { sql, reads } = counted();
  const rooms = new RoomStore(sql, () => "u_owner");
  const projects = new ProjectStore(sql, () => "u_owner");
  rooms.add("g1", "u_a", "admin", 1);
  projects.place("g1", "j:p", 0);
  projects.joinProject("j:p", "u_b", "member", 2);
  reads();
  assert.deepEqual(rooms.members("g1").map((m) => [m.member, m.role]), [["u_a", "admin"], ["u_b", "member"]]);
  assert.equal(reads(), 1, "第一次读整张合并表");
  for (let i = 0; i < 10; i++) {
    rooms.member("g1", "u_b");
    rooms.count("g1");
    rooms.shared("g1");
    rooms.roomsOf("u_a");
    projects.placeOf("g1");
    projects.places(["j:p"]);
  }
  assert.equal(reads(), 1, "之后成员只走内存, 群位置第一次读一遍整表");
  rooms.patchPrefs("g1", "u_b", { read: 9 });
  assert.equal(rooms.member("g1", "u_b")?.prefs.read, 9);
  rooms.member("g1", "u_b")!.prefs.read = 1;
  assert.equal(rooms.member("g1", "u_b")?.prefs.read, 9, "调用方改返回值不污染副本");
  reads();
  rooms.patchPrefs("g1", "u_b", { read: 10 });
  rooms.member("g1", "u_b");
  assert.equal(reads(), 0, "已读前进不重读合并表");
  projects.leaveProject("j:p", "u_b");
  assert.equal(rooms.member("g1", "u_b"), null);
  projects.unplace("g1");
  assert.equal(projects.placeOf("g1"), null);
  rooms.remove("g1", "u_a");
  assert.equal(rooms.shared("g1"), false);
  assert.deepEqual(rooms.page("g1", null, 5), []);
});

const msg = (id: string, topic: number, by: string, ts: number): Envelope => ({ id, ts, kind: "message", source: { id: by, name: by, type: "user" }, channel: "g1", topic, data: { text: id } }) as unknown as Envelope;

test("议题汇总: 同一批议题第二次读不扫消息, 新消息只作废它所在的议题, 挪议题两边都作废 (#1281)", () => {
  const { sql, reads } = counted();
  const store = new EventStore(sql, (fn) => fn());
  store.put(msg("a", 1, "x", 1));
  store.put(msg("b", 1, "y", 2));
  store.put(msg("c", 2, "x", 3));
  reads();
  const sum = () => store.topicStats([1, 2], [], null).map((r) => `${r.topic}:${r.who}:${r.n}`).sort();
  assert.deepEqual(sum(), ["1:x:1", "1:y:1", "2:x:1"]);
  assert.equal(reads(), 1);
  sum();
  assert.equal(reads(), 0, "命中缓存");
  store.put(msg("d", 2, "x", 4));
  assert.deepEqual(sum(), ["1:x:1", "1:y:1", "2:x:2"]);
  assert.equal(reads(), 0, "新消息原地加进记住的汇总, 不重扫 (#1334)");
  store.put(msg("b", 2, "y", 2));
  assert.deepEqual(sum(), ["1:x:1", "2:x:2", "2:y:1"], "从议题 1 挪到 2");
  store.put({ ...msg("a", 1, "x", 1), deleted: { at: 5 } } as unknown as Envelope);
  assert.deepEqual(sum(), ["2:x:2", "2:y:1"], "撤回的不算");
});

test("议题汇总原地加 (#1334): 随机发消息, 改旧消息, 撤回, 带 by 与提及, 记住的结果和不带缓存重扫逐行相同, 新消息不读库", () => {
  const { sql, reads } = counted();
  const store = new EventStore(sql, (fn) => fn());
  const keys = [null, "ctx:a", "u1", "ctx:b"];
  const norm = (rows: ReturnType<EventStore["topicStats"]>) => rows.map((r) => JSON.stringify([r.topic, r.who, r.n, r.last, r.first, r.mine])).sort();
  let seed = 7;
  const rnd = (n: number) => ((seed = (seed * 1103515245 + 12345) % 2147483648), seed % n);
  for (let i = 0; i < 400; i++) {
    const id = rnd(5) === 0 && i > 5 ? `m${rnd(i)}` : `m${i}`;
    const by = ["x", "y", "z"][rnd(3)]!;
    const ev = { ...msg(id, 1 + rnd(3), by, 1000 + i), ...(rnd(3) === 0 ? { by: `u${rnd(2)}` } : {}), ...(rnd(4) === 0 ? { mentions: [["ctx:a", "u1", "ctx:b", "ctx:ab"][rnd(4)]!] } : {}), ...(rnd(15) === 0 ? { deleted: { at: 1 } } : {}) } as unknown as Envelope;
    const fresh = !store.get(id) && !(ev as { deleted?: unknown }).deleted;
    for (const k of keys) store.topicStats([1, 2, 3], [], k);
    reads();
    store.put(ev);
    const before = reads();
    if (fresh) assert.equal(before, 0, "新消息不重扫议题");
    if (i % 25 === 0 || i > 390) {
      const other = new EventStore(sql, (fn) => fn());
      for (const k of keys) assert.deepEqual(norm(store.topicStats([1, 2, 3], [], k)), norm(other.topicStats([1, 2, 3], [], k)), `第 ${i} 条, mention ${k}`);
    }
  }
});

test("群资料: 按频道读走整表副本, 唤醒后只读一次 (#1281)", () => {
  const { sql, reads } = counted();
  const chats = new ChatStore(sql);
  chats.replaceChat({ channel: "g1", title: "一", updated: 1 });
  reads();
  for (let i = 0; i < 20; i++) chats.chat("g1");
  assert.ok(reads() <= 1, "最多整表一次");
  assert.equal(chats.chat("g1")?.title, "一");
});

test("GitHub 走势: 打开走势页重复读不再读库, 同步写进新行后立刻读到 (#1281)", async () => {
  const kv = memKv();
  let gets = 0;
  const storage = { ...kv.storage, get: (k: string | string[]) => ((gets += Array.isArray(k) ? k.length : 1), kv.storage.get(k as string)) } as unknown as DurableObjectStorage;
  const s = new TrendStore(storage, memSql());
  await s.put([row("c1", "commit" as TrendRow["kind"], NOW - 1000), row("c2", "commit" as TrendRow["kind"], NOW - 5000)], false, NOW);
  const fresh = new TrendStore(storage, memSql());
  gets = 0;
  assert.equal((await fresh.since(NOW - 10_000)).length, 2);
  assert.equal((await fresh.since(NOW - 2000)).length, 1, "起点更晚在内存里筛");
  (await fresh.since(NOW - 10_000))[0]!.k = "改了不影响";
  assert.deepEqual((await fresh.since(NOW - 10_000)).map((r) => r.k).sort(), ["c1", "c2"]);
  assert.equal(gets, 2, "目录一行 + 一块");
  await fresh.put([row("c3", "commit" as TrendRow["kind"], NOW - 10)], false, NOW);
  assert.equal((await fresh.since(NOW - 10_000)).length, 3);
  assert.equal(gets, 2, "自己写的不再读回");
});

test("删账号不整表扫 (#1321): 审计与关联按 u 走索引, 第三方令牌直接删, 没建 user_secret 也不报错", () => {
  const sql = memSql();
  const s = new PushStore(sql);
  new MappingStore(sql);
  for (const q of ["SELECT conn, tok FROM p_hengxin666_hxoa_links WHERE u = ? UNION SELECT conn, tok FROM p_hengxin666_hxoa_unrevoked WHERE u = ?", "DELETE FROM p_hengxin666_hxoa_links WHERE u = ?", "DELETE FROM p_hengxin666_hxoa_push_audit WHERE u = ?"]) {
    const plan = JSON.stringify(sql.exec(`EXPLAIN QUERY PLAN ${q}`, ...q.split("?").slice(1).map(() => "u1")).toArray());
    assert.match(plan, /USING (COVERING )?INDEX p_hengxin666_hxoa_(links|push_audit)_u/, q);
  }
  for (let i = 0; i < 20; i++) seedAudit(sql, "c1", i % 2 ? "u1" : "u2", ev(i), i);
  assert.equal(s.purge("u1"), 10);
  assert.equal((sql.exec("SELECT COUNT(*) AS n FROM p_hengxin666_hxoa_push_audit").toArray()[0] as { n: number }).n, 10);
  const d = new Directory(sql);
  const a = d.createUser("Alice", "A", "owner", "active", "p1");
  const b = d.createUser("bob", "B", "member", "active", "p2");
  d.deleteUser(b.id);
  assert.equal(d.user(b.id), null, "没有 user_secret 表照样删");
  sql.exec("CREATE TABLE user_secret (user TEXT NOT NULL, kind TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY (user, kind))");
  sql.exec("INSERT INTO user_secret VALUES (?, 'gh', 'x'), (?, 'gh', 'y')", a.id, "other");
  d.deleteUser(a.id);
  assert.deepEqual(sql.exec("SELECT user FROM user_secret").toArray().map((r) => (r as { user: string }).user), ["other"], "建了表就删掉他的");
  const broken = new Directory({ exec: (q: string, ...v: unknown[]) => { if (q.includes("user_secret")) throw new Error("disk I/O error"); return sql.exec(q, ...v); } } as unknown as SqlStorage);
  const c = broken.createUser("carol", "C", "member", "active", "p3");
  assert.throws(() => broken.deleteUser(c.id), /disk I\/O/, "别的错照常抛");
});
