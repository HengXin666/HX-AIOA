import assert from "node:assert/strict";
import { test } from "node:test";
import { memSql } from "./sql";
import { metered } from "./hub-writes";

const { HxoaHub } = await import("../src/hxoa/plugin");
const { renderActivity } = await import("../src/hxoa/activity-view");
const { actHxoa } = await import("../src/hxoa/view-act");
const { HT, adoptLegacy } = await import("../src/hxoa/tables");
const { dropSeenLegacy } = await import("../src/hxoa/seen-store");

const env = { TOKEN_SECRET: "s3cret" } as never;
const OWNER = "u-owner";
const TOKEN = "hxadm_abcdefgh12345678";
const T0 = Date.parse("Sat 2026-12-05 2:00 PM UTC (UTC+00:00)");
const iso = (ms: number) => new Date(ms).toISOString();
const NS = "aioa-hxoa-seen";

type Src = { agents: unknown[]; pstore: Map<string, unknown>; noStore?: boolean; calls: string[] };
const agent = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  ws: "HX-AIOA",
  home: false,
  tok: id.split(":")[0],
  label: "hark",
  agent: id.split(":")[1] ?? "",
  state: "working",
  ops: 3,
  writes: 2,
  ckpts: 1,
  fails: 1,
  files: [],
  repos: [],
  started: iso(T0 - 30 * 60_000),
  last: iso(T0 - 10_000),
  recent: [],
  spark: [],
  attention: [{ kind: "gate_failed", at: iso(T0 - 60_000), text: "lint" }],
  ...over,
});

/** 假 hxoad: hello, 活动与 pstore (hxoa #121); noStore 是没有 pstore 的旧版 (403)。 */
function fake(src: Src) {
  return async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input));
    const path = url.pathname.replace("/v1/admin", "");
    const method = init?.method ?? "GET";
    if (path === "/hello") return Response.json({ ok: true, server: "hxoad/2.31.4", admin: "aioa", public_url: "https://h.example" });
    if (path === "/activity") return Response.json({ now: iso(T0), agents: src.agents });
    if (path !== `/pstore/${NS}`) return Response.json({ ok: false, error: "not found" }, { status: 404 });
    src.calls.push(method);
    if (src.noStore) return Response.json({ ok: false, error: "not allowed" }, { status: 403 });
    const q = url.searchParams;
    if (method === "PUT") {
      for (const r of (JSON.parse(String(init?.body)) as { records: { key: string; value: unknown }[] }).records) src.pstore.set(r.key, r.value);
      return Response.json({ ok: true });
    }
    if (method === "DELETE") {
      for (const k of [...src.pstore.keys()]) if (k === q.get("key") || (q.get("prefix") && k.startsWith(q.get("prefix")!))) src.pstore.delete(k);
      return Response.json({ ok: true });
    }
    return Response.json({ records: [...src.pstore].filter(([k]) => k.startsWith(q.get("prefix") ?? "")).map(([key, value]) => ({ key, at: 1, value })) });
  };
}

type View = Awaited<ReturnType<typeof renderActivity>>;
const attention = (v: View): number => JSON.stringify(v).split('"标为已看"').length - 1;

async function rig(src: Src, base = memSql()) {
  const m = metered(base);
  const s = new HxoaHub(env, m.sql, OWNER, fake(src) as typeof fetch).of(OWNER);
  const c = await s.add({ name: "家里", base: "https://h.example", token: TOKEN });
  m.reset();
  return { s, c, m, base };
}
const fresh = (src: Src, base: SqlStorage) => {
  const m = metered(base);
  const s = new HxoaHub(env, m.sql, OWNER, fake(src) as typeof fetch).of(OWNER);
  m.reset();
  return { s, m };
};
const newSrc = (over: Partial<Src> = {}): Src => ({ agents: [agent("a1:impl"), agent("b2:")], pstore: new Map(), calls: [], ...over });

test("上次查看交回 hxoad (#1442): 首次打开, 标为已看, 全部标为已看都不写 Hub; DO 回收后从 hxoad 接上", async () => {
  const src = newSrc();
  const { s, c, m, base } = await rig(src);
  const v0 = await renderActivity(s, T0);
  assert.ok(attention(v0) > 0, "第一次打开记基线, 失败仍要看");
  assert.equal(src.pstore.size, 2, "基线进 hxoad");
  await actHxoa(s, "seen", { conn: c.id, lane: "a1:impl" });
  src.agents = [agent("a1:impl")];
  await actHxoa(s, "seenAll", {});
  assert.deepEqual([...src.pstore.keys()], [`${OWNER}/a1:impl`], "全部已看删掉不在了的 Agent");
  assert.equal(attention(await renderActivity(s, T0)), 0);
  assert.deepEqual(m.log.writes, [], "派生态路径 Hub 没有写语句");
  assert.equal(m.log.rows, 0, "Hub rowsWritten = 0");
  const back = fresh(src, base);
  assert.equal(attention(await renderActivity(back.s, T0)), 0, "换一个 DO 实例 (休眠回收) 看过的仍是看过");
  assert.equal(back.m.log.rows, 0);
  const n = src.calls.length;
  await renderActivity(back.s, T0);
  assert.equal(src.calls.length, n, "同一实例再打开读内存, 不再问 hxoad");
});

test("hxoad 没有 pstore (旧版): 只记内存, Hub 仍写 0; 看过的在同一实例里不再冒出", async () => {
  const src = newSrc({ noStore: true });
  const { s, c, m } = await rig(src);
  assert.ok(attention(await renderActivity(s, T0)) > 0);
  await actHxoa(s, "seen", { conn: c.id, lane: "a1:impl" });
  await actHxoa(s, "seen", { conn: c.id, lane: "b2:" });
  assert.equal(attention(await renderActivity(s, T0)), 0);
  assert.deepEqual(m.log.writes, []);
  assert.equal(m.log.rows, 0);
  assert.equal(src.calls.length, 1, "403 之后 10 分钟内不再问");
});

test("存量 hxoa_seen: 第一次打开补进 hxoad, 看过的保持看过, 旧行删掉, 表空了由启动迁移整张删 (#1751)", async () => {
  const src = newSrc();
  const { c, base } = await rig(src);
  base.exec("CREATE TABLE hxoa_seen (u TEXT NOT NULL, conn TEXT NOT NULL, lane TEXT NOT NULL, at INTEGER NOT NULL, ack INTEGER NOT NULL, started TEXT NOT NULL, ckpts INTEGER NOT NULL, fails INTEGER NOT NULL, writes INTEGER NOT NULL, PRIMARY KEY (u, conn, lane))");
  for (const lane of ["a1:impl", "b2:"]) base.exec("INSERT INTO hxoa_seen VALUES (?, ?, ?, ?, ?, ?, 1, 1, 2)", OWNER, c.id, lane, T0, T0, iso(T0 - 30 * 60_000));
  const { s } = fresh(src, base);
  assert.equal(attention(await renderActivity(s, T0)), 0, "旧库里 ack 过的不重新冒出");
  assert.deepEqual([...src.pstore.keys()].sort(), [`${OWNER}/a1:impl`, `${OWNER}/b2:`]);
  assert.equal(base.exec("SELECT COUNT(*) AS n FROM hxoa_seen").one().n, 0, "旧行删了, 请求里不删表");
  assert.equal(dropSeenLegacy(base), true);
  assert.equal(base.exec("SELECT name FROM pragma_table_info('hxoa_seen')").toArray().length, 0, "启动迁移删了旧表");
});

const OLD = (t: string) => t.replace(/p_hengxin666_hxoa_/g, "hxoa_");
const tables = (sql: SqlStorage, like: string) => sql.exec<{ name: string; type: string }>("SELECT name, type FROM sqlite_master WHERE name LIKE ? AND name NOT LIKE 'sqlite_%' ORDER BY name", like).toArray();
const dump = (sql: SqlStorage, t: string) => JSON.stringify(sql.exec(`SELECT * FROM ${t} ORDER BY 1`).toArray());

test("其余 13 张表补插件前缀: 旧库原样改名, 数据逐行相等, 索引按新名, 再跑一次不迁移不写", () => {
  const ref = memSql();
  new HxoaHub(env, ref, OWNER);
  const schema = ref.exec<{ name: string; type: string; sql: string }>("SELECT name, type, sql FROM sqlite_master WHERE name LIKE 'p_hengxin666_hxoa_%' AND sql IS NOT NULL ORDER BY type DESC").toArray();
  const names = schema.filter((r) => r.type === "table").map((r) => r.name);
  const eager = ["card", "conn", "conn_tok", "flag", "grant_ws", "link_all", "links", "mapping", "nomap", "order", "push", "push_audit", "session", "unrevoked"].map((n) => `p_hengxin666_hxoa_${n}`);
  assert.deepEqual(names.sort(), eager, "唤醒时建的 13 张都按插件前缀 (ov_key 惰性, 下面单测)");
  // #1555 (conn_tok, card_open) 与 #1711 (link_all) 新加的表与索引补前缀之后才有, 旧库里没有
  const legacy = (n: string) => !/_(conn_tok|card_open|link_all)$/.test(n);
  const old = memSql();
  for (const r of schema) if (legacy(r.name)) old.exec(OLD(r.sql));
  const oldNames = names.filter(legacy);
  for (const t of oldNames) {
    const cols = old.exec<{ name: string; type: string }>(`SELECT name, type FROM pragma_table_info('${OLD(t)}')`).toArray().filter((x) => x.name !== "id" || !t.endsWith("push_audit"));
    old.exec(`INSERT INTO ${OLD(t)} (${cols.map((x) => x.name).join(", ")}) VALUES (${cols.map((x) => (x.type === "INTEGER" ? "7" : `'${t.slice(-4)}'`)).join(", ")})`);
  }
  const before = Object.fromEntries(oldNames.map((t) => [t, dump(old, OLD(t))]));
  new HxoaHub(env, old, OWNER);
  assert.deepEqual(tables(old, "hxoa_%"), [], "旧表与旧索引都没了");
  assert.deepEqual(Object.fromEntries(oldNames.map((t) => [t, dump(old, t)])), before, "数据逐行相等");
  assert.deepEqual(tables(old, "p_hengxin666_hxoa_%"), tables(ref, "p_hengxin666_hxoa_%"), "表与索引和新库一样");
  old.exec("CREATE TABLE hxoa_ov_key (id INTEGER PRIMARY KEY, pub TEXT NOT NULL, priv TEXT NOT NULL)");
  old.exec("INSERT INTO hxoa_ov_key VALUES (1, 'pub', 'sealed')");
  adoptLegacy(old, "ov_key");
  assert.equal(dump(old, HT.ovKey), JSON.stringify([{ id: 1, pub: "pub", priv: "sealed" }]), "惰性建的 ov_key 第一次用时同样改名");
  const again = metered(old);
  new HxoaHub(env, again.sql, OWNER);
  assert.deepEqual(again.log.writes.filter((q) => !/^\s*CREATE (TABLE|INDEX) IF NOT EXISTS/.test(q)), [], "再跑一次没有迁移语句");
  assert.equal(again.log.rows, 0);
});

test("插件计量 (#1442): 改名后的 hxoa 语句按 p_ 前缀归到 hxoa 插件, 内核表与旧名不归", async () => {
  const { pluginOfStmt, TableOwners } = await import("../src/sql-meter-owner");
  const { pluginTablePrefix } = await import("../src/plugins/sdk/table");
  const prefixes = ["hengxin666.hxoa", "hengxin666.cloud-agent", "metro"].map((id): [string, string] => [pluginTablePrefix(id), id]);
  assert.equal(pluginOfStmt(`SELECT body FROM ${HT.session} WHERE grant = ? ORDER BY gen DESC LIMIT ?`, prefixes), "hengxin666.hxoa");
  assert.equal(pluginOfStmt(`INSERT INTO ${HT.pushAudit} (conn) VALUES (?) ON CONFLICT DO NOTHING`, prefixes), "hengxin666.hxoa");
  assert.equal(pluginOfStmt(`CREATE INDEX IF NOT EXISTS ${HT.connU} ON ${HT.conn} (u, at)`, prefixes), "hengxin666.hxoa");
  assert.equal(pluginOfStmt("UPDATE p_hengxin666_cloud_agent_sent SET st = ?", prefixes), "hengxin666.cloud-agent");
  assert.equal(pluginOfStmt("SELECT body FROM hxoa_mapping", prefixes), null, "旧名不算插件");
  assert.equal(pluginOfStmt("INSERT INTO ev (seq) VALUES (?)", prefixes), null);
  const owners = new TableOwners();
  assert.equal(owners.of(`SELECT 1 FROM ${HT.flag}`), "", "宿主没登记时不归");
  owners.set(["hengxin666.hxoa"]);
  assert.equal(owners.of(`SELECT 1 FROM ${HT.flag}`), "hengxin666.hxoa");
});
