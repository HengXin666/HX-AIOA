import assert from "node:assert/strict";
import { test } from "node:test";
import { markDone, type Migration } from "../src/migrations";
import { schemaVer } from "../src/schema-ver";
import { BM_KEEP, SCHEMA_KEY } from "../src/upgrade/constants";
import { UpgradeGuard, gateOf, parseData } from "../src/upgrade/guard";
import { guardHub, readOnlyVerdict } from "../src/upgrade/readonly";
import { UPGRADE_ROUTES } from "../src/upgrade/api";
import { memSql } from "./sql";

// 升级守门 (#2460): 迁移前记书签, 数据版本闸门让代码回滚安全, 只读入口

type Log = string[];
// 假 DO 存储: sql 是 memSql, 书签三件套记调用顺序
function storeOf(sql: SqlStorage, log: Log, pitr = true): DurableObjectStorage {
  let n = 0;
  const s: Record<string, unknown> = { sql };
  if (pitr) {
    s.getCurrentBookmark = async () => (log.push("bookmark"), `bm-${++n}`);
    s.getBookmarkForTime = async (at: number) => `bm-at-${at}`;
    s.onNextSessionRestoreBookmark = async (bm: string) => (log.push(`restore ${bm}`), "bm-undo");
  }
  return s as unknown as DurableObjectStorage;
}

const meta = (sql: SqlStorage) => sql.exec("CREATE TABLE IF NOT EXISTS ev_meta (k TEXT PRIMARY KEY, v INTEGER NOT NULL)");
const schemaRow = (sql: SqlStorage) => sql.exec<{ v: string }>("SELECT v FROM upgrade_mark WHERE k = ?", SCHEMA_KEY).toArray()[0]?.v;
const bmRows = (sql: SqlStorage) => sql.exec<{ k: string }>("SELECT k FROM upgrade_mark WHERE k LIKE 'bm:%'").toArray().map((r) => r.k);

// 一个 "版本" 的代码: 数据版本 code, 能读的最老版本 minReader, 它的一次性迁移
function release(sql: SqlStorage, log: Log, ver: string, code: number, minReader: number, list: Migration[] = []) {
  const g = new UpgradeGuard(storeOf(sql, log), ver, () => 3, (why) => log.push(`abort ${why}`), code, minReader);
  return { g, boot: () => g.boot(list) };
}

test("parseData / gateOf: 没有, 正常, 坏, 比代码新", () => {
  assert.equal(parseData(undefined), null);
  assert.deepEqual(parseData('{"v":2,"min":1}'), { v: 2, min: 1 });
  assert.equal(parseData("{oops"), "corrupt");
  assert.equal(parseData('{"v":"2"}'), "corrupt");
  assert.equal(gateOf(null, 1), "ok");
  assert.equal(gateOf({ v: 3, min: 2 }, 2), "ok");
  assert.equal(gateOf({ v: 3, min: 3 }, 2), "newer");
  assert.equal(gateOf("corrupt", 9), "corrupt");
});

test("书签: 新部署版本在迁移之前记一次, 同版本再唤醒不再取不再写, 只留最近 5 份", async () => {
  const sql = memSql();
  meta(sql);
  const log: Log = [];
  const mig: Migration[] = [{ keys: ["m1"], run: () => (log.push("migrate"), markDone(sql, "m1")) }];
  await release(sql, log, "v-a", 1, 1, mig).boot();
  assert.deepEqual(log, ["bookmark", "migrate"], "书签在迁移之前");
  await release(sql, log, "v-a", 1, 1, mig).boot();
  assert.deepEqual(log, ["bookmark", "migrate"], "同一部署版本不再取书签, 迁移已做完不再跑");
  for (const v of ["v-b", "v-c", "v-d", "v-e", "v-f", "v-g"]) await release(sql, log, v, 1, 1, mig).boot();
  const left = bmRows(sql);
  assert.equal(left.length, BM_KEEP);
  assert.ok(!left.includes("bm:v-a") && !left.includes("bm:v-b"), "最旧的两份删掉");
  const marks = release(sql, log, "v-g", 1, 1).g.marks().marks;
  assert.equal(marks[0]!.ver, "v-g");
  assert.equal(marks[0]!.ws, 3, "记下换版后还连着的 WebSocket 数");
});

test("没有书签接口 (workerd, 单测库) 或没有部署版本: 不记书签, 照常迁移", async () => {
  const sql = memSql();
  meta(sql);
  const log: Log = [];
  const g = new UpgradeGuard(storeOf(sql, log, false), "v-a", () => 0, () => undefined);
  await g.boot([{ keys: ["m1"], run: () => (log.push("migrate"), markDone(sql, "m1")) }]);
  await new UpgradeGuard(storeOf(sql, log), "", () => 0, () => undefined).boot([]);
  assert.deepEqual(log, ["migrate"]);
  assert.deepEqual(bmRows(sql), []);
  assert.equal(g.gate, "ok");
});

test("升级 -> 降级 -> 升级: 扩展型迁移不抬 min, 旧代码照常读写, 数据与新列都在, 数据版本不被降回去", async () => {
  const sql = memSql();
  meta(sql);
  const log: Log = [];
  sql.exec("CREATE TABLE note (id TEXT PRIMARY KEY, body TEXT)");
  sql.exec("INSERT INTO note VALUES ('n1', '旧数据')");
  // v2: 扩展, 加一列并回填
  const expand: Migration[] = [{ keys: ["note_tag"], run: () => (sql.exec("ALTER TABLE note ADD COLUMN tag TEXT"), sql.exec("UPDATE note SET tag = 'x'"), markDone(sql, "note_tag")) }];
  await release(sql, log, "v1", 1, 1).boot();
  assert.deepEqual(JSON.parse(schemaRow(sql)!), { v: 1, min: 1 });
  await release(sql, log, "v2", 2, 1, expand).boot();
  assert.deepEqual(JSON.parse(schemaRow(sql)!), { v: 2, min: 1 });
  // 回滚到 v1: 闸门放行, 旧代码写一行 (不知道 tag 列)
  const back = release(sql, log, "v1b", 1, 1);
  await back.boot();
  assert.equal(back.g.readOnly, false);
  sql.exec("INSERT INTO note (id, body) VALUES ('n2', '回滚期间写的')");
  assert.deepEqual(JSON.parse(schemaRow(sql)!), { v: 2, min: 1 }, "旧代码不把数据版本改回 1");
  // 再升回 v2: 迁移不重跑, 两行都在, 新列的值还在
  await release(sql, log, "v2b", 2, 1, expand).boot();
  const rows = sql.exec<{ id: string; body: string; tag: string | null }>("SELECT id, body, tag FROM note ORDER BY id").toArray().map((r) => ({ ...r }));
  assert.deepEqual(rows, [{ id: "n1", body: "旧数据", tag: "x" }, { id: "n2", body: "回滚期间写的", tag: null }]);
});

test("收缩型迁移抬 min 后回滚: 旧代码只读, 不跑迁移不跑 init, 闸门记录与数据原样不动", async () => {
  const sql = memSql();
  meta(sql);
  const log: Log = [];
  sql.exec("CREATE TABLE note (id TEXT PRIMARY KEY, body TEXT, legacy TEXT)");
  sql.exec("INSERT INTO note VALUES ('n1', 'a', 'old')");
  const contract: Migration[] = [{ keys: ["drop_legacy"], run: () => (sql.exec("ALTER TABLE note DROP COLUMN legacy"), markDone(sql, "drop_legacy")) }];
  await release(sql, log, "v3", 3, 3, contract).boot();
  const before = schemaRow(sql);
  assert.deepEqual(JSON.parse(before!), { v: 3, min: 3 });
  let oldMigrationRan = false;
  const old = release(sql, log, "v2", 2, 1, [{ keys: ["old_only"], run: () => ((oldMigrationRan = true), markDone(sql, "old_only")) }]);
  await old.boot();
  assert.equal(old.g.gate, "newer");
  assert.equal(old.g.readOnly, true);
  assert.equal(oldMigrationRan, false, "旧代码的迁移不跑");
  assert.equal(old.g.writable(() => "init"), undefined, "init 也不跑");
  assert.equal(schemaRow(sql), before, "闸门记录不被旧代码覆盖");
  assert.ok(bmRows(sql).includes("bm:v2"), "只读也照样记书签, 留着恢复用");
  assert.deepEqual(sql.exec("SELECT * FROM note").toArray().map((r) => ({ ...r })), [{ id: "n1", body: "a" }]);
  // 再部署回新版: 放行
  const again = release(sql, log, "v3b", 3, 3, contract);
  await again.boot();
  assert.equal(again.g.readOnly, false);
});

test("闸门记录坏了: 只读, 不迁移, 不覆盖坏记录", async () => {
  const sql = memSql();
  meta(sql);
  const log: Log = [];
  sql.exec("CREATE TABLE IF NOT EXISTS upgrade_mark (k TEXT PRIMARY KEY, v TEXT NOT NULL) WITHOUT ROWID");
  sql.exec("INSERT INTO upgrade_mark VALUES (?, '{半截')", SCHEMA_KEY);
  let ran = false;
  const r = release(sql, log, "v1", 1, 1, [{ keys: ["m"], run: () => ((ran = true), markDone(sql, "m")) }]);
  await r.boot();
  assert.equal(r.g.gate, "corrupt");
  assert.equal(ran, false);
  assert.equal(schemaRow(sql), "{半截");
});

test("经 schemaVer 包过的存储: 同一部署版本再唤醒, 书签与闸门都读缓存不再进库", async () => {
  const raw = memSql();
  meta(raw);
  let reads = 0;
  const counted = new Proxy(raw, {
    get(t, p) {
      if (p === "exec") return (q: string, ...b: SqlStorageValue[]) => ((/upgrade_mark/.test(q) && /^\s*select/i.test(q) && reads++), t.exec(q, ...b));
      return Reflect.get(t, p, t) as unknown;
    },
  });
  const log: Log = [];
  const wake = () => new UpgradeGuard(schemaVer(storeOf(counted, log), "v-a"), "v-a", () => 0, () => undefined);
  await wake().boot([]);
  await new Promise<void>((r) => setTimeout(r, 0));
  const after = reads;
  await wake().boot([]);
  assert.equal(reads, after, "换版首唤醒之后 0 次读 upgrade_mark");
  assert.deepEqual(log, ["bookmark"]);
});

test("恢复: 只认记过的书签或时间点, 调 onNextSessionRestoreBookmark 后重置实例, 返回撤销书签", async () => {
  const sql = memSql();
  meta(sql);
  const log: Log = [];
  const { g, boot } = release(sql, log, "v1", 1, 1);
  await boot();
  await assert.rejects(g.restore({ bookmark: "别人的书签" }), /不是本实例记过的书签/);
  const bm = g.marks().marks[0]!.bm;
  assert.deepEqual(await g.restore({ bookmark: bm }), { bookmark: bm, undo: "bm-undo" });
  assert.deepEqual(await g.restore({ at: 42 }), { bookmark: "bm-at-42", undo: "bm-undo" });
  await new Promise<void>((r) => setTimeout(r, 0));
  assert.ok(log.includes(`restore ${bm}`) && log.includes("abort 按书签恢复数据"));
});

test("只读入口: GET 放行, 写请求 503 schema_newer, 帧与闹钟丢掉, 其余 RPC 抛错; 不只读时原样", async () => {
  assert.equal(readOnlyVerdict("fetch", [new Request("https://x/api/v1/events")]), "pass");
  assert.equal(readOnlyVerdict("fetch", [new Request("https://x/api/v1/send", { method: "POST" })]), "refuse");
  assert.equal(readOnlyVerdict("webSocketMessage", []), "drop");
  assert.equal(readOnlyVerdict("alarm", []), "drop");
  assert.equal(readOnlyVerdict("webSocketClose", []), "pass");
  assert.equal(readOnlyVerdict("mailIn", []), "throw");
  class FakeHub {
    core = { upgrade: { readOnly: true } };
    async fetch(_req: Request) {
      return new Response("hit");
    }
    async mailIn() {
      return "mail";
    }
  }
  guardHub(FakeHub, ["fetch", "mailIn"]);
  const h = new FakeHub();
  assert.equal(await (await h.fetch(new Request("https://x/a"))).text(), "hit");
  const r = await h.fetch(new Request("https://x/a", { method: "POST" }));
  assert.equal(r.status, 503);
  assert.equal(((await r.json()) as { code: string }).code, "schema_newer");
  await assert.rejects(h.mailIn(), /只读/);
  h.core.upgrade.readOnly = false;
  assert.equal(await h.mailIn(), "mail");
});

test("书签接口只给部署主人", async () => {
  const marks = UPGRADE_ROUTES[0]!;
  const member = { owner: false, key: { id: "k", scopes: [] } } as never;
  const owner = { owner: true, user: { role: "owner" } } as never;
  const core = { upgrade: { marks: () => ({ gate: "ok" }) } } as never;
  const url = new URL("https://x/api/v1/deploy/marks");
  assert.equal((await marks.handler({ req: new Request(url), url, params: [], who: member, core })).status, 403);
  const sub = { owner: true, user: { role: "member" } } as never;
  assert.equal((await marks.handler({ req: new Request(url), url, params: [], who: sub, core })).status, 403, "子号在自己 Hub 里也是 owner, 要排除");
  assert.equal((await marks.handler({ req: new Request(url), url, params: [], who: owner, core })).status, 200);
});
