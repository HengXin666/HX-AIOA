import assert from "node:assert/strict";
import { test } from "node:test";
import { TrustedIps } from "../src/accounts/trusted";
import { BgmStore } from "../src/bgm/store";
import { E2eRooms } from "../src/ctx/e2e-room";
import { GithubService } from "../src/github/service";
import { LegacyUseStore } from "../src/legacy-use";
import { MetroStore } from "../src/metro/store";
import { SenseStore } from "../src/plugins/sense-store";
import { PluginSettings } from "../src/plugins/settings";
import { ShareStore } from "../src/plugins/share-store";
import { lateDdl, schemaVer, settleSchema } from "../src/schema-ver";
import { TopicStore, topicSchema } from "../src/topic/store";
import { memKv } from "./github-kv";
import { memSql } from "./sql";

// #1751 结构变更只在 Hub 唤醒的 init 里第一次执行: init (hold) 跑完 settle 之后, 构造 GitHub 账号, 议题等懒建入口并走一遍读写, 真进库的 DDL 为 0

const OWNER = "u-owner";
const DDL = /^\s*(CREATE|ALTER|DROP)\b/i;
const tick = () => new Promise<void>((r) => setTimeout(r, 0));

/** 一个 DO 的库: 每次 wake 是一次冷唤醒 (新的 SchemaVer, hold 到 settle); ran 数真进库的 DDL。 */
function lab() {
  const raw = memSql();
  const ran: string[] = [];
  const counted = new Proxy(raw, {
    get(t, p) {
      if (p === "exec") return (q: string, ...b: SqlStorageValue[]) => (DDL.test(q) && ran.push(q), t.exec(q, ...b));
      return Reflect.get(t, p, t) as unknown;
    },
  });
  const wake = () => schemaVer({ sql: counted, transactionSync: <T>(fn: () => T) => fn() } as unknown as DurableObjectStorage, "v1", true);
  return { raw, ran, wake };
}

const gh = (sql: SqlStorage, kv: ReturnType<typeof memKv>) => new GithubService({ TOKEN_SECRET: "s" } as never, sql, kv.storage, { sources: () => [] } as never, () => OWNER);

test("守门: settle 之后真执行的 DDL 记下 (不论读写多少), 照常执行且落库, 下次冷唤醒不再进库", async () => {
  const l = lab();
  const s = l.wake();
  settleSchema(s);
  s.sql.exec("CREATE TABLE IF NOT EXISTS late_t (a TEXT)");
  s.sql.exec("CREATE TABLE IF NOT EXISTS late_t (a TEXT)");
  assert.deepEqual(lateDdl(s), ["CREATE TABLE IF NOT EXISTS late_t (a TEXT)"]);
  await tick();
  l.ran.length = 0;
  const s2 = l.wake();
  settleSchema(s2);
  s2.sql.exec("CREATE TABLE IF NOT EXISTS late_t (a TEXT)");
  assert.deepEqual(l.ran, [], "settled 时学到的存在性也落库了 (#1751 前只留内存, 每次冷唤醒重跑)");
  assert.deepEqual(lateDdl(s2), []);
});

test("对照: 不在 init 里建, settle 之后第一次构造 GitHub 账号会在请求里建表建索引", () => {
  const l = lab();
  const s = l.wake();
  settleSchema(s);
  const svc = gh(s.sql, memKv());
  void svc.of(OWNER);
  assert.ok(lateDdl(s).some((q) => q.includes("gh_activity_push")), lateDdl(s).join("\n"));
});

test("GitHub: init 里按账号建好, 之后构造 GithubAcct 与读热力 (plugin-slot 的路径) 0 条 DDL; 再次冷唤醒整次 0 条", async () => {
  const l = lab();
  const kv = memKv();
  for (let i = 0; i < 2; i++) {
    const s = l.wake();
    const svc = gh(s.sql, kv);
    svc.schema([OWNER, "u-bob", "u-idle"], [OWNER, "u-bob"]);
    settleSchema(s);
    if (i) assert.deepEqual(l.ran, [], "第二次冷唤醒 init 里也没有进库的 DDL");
    for (const uid of [OWNER, "u-bob"]) {
      const a = svc.of(uid);
      await a.heatmap("UTC");
      await a.repos();
    }
    assert.deepEqual(lateDdl(s), []);
    assert.equal(l.raw.exec("SELECT name FROM sqlite_master WHERE name = 'gh_repo_u_idle'").toArray().length, 0, "空闲账号不建表");
    await tick();
    l.ran.length = 0;
  }
});

test("GitHub: init 之后才启用的新账号, 第一次打开时建一次 (绑定时刻), 之后冷唤醒在 init 里补齐", async () => {
  const l = lab();
  const kv = memKv();
  const s = l.wake();
  gh(s.sql, kv).schema([OWNER], [OWNER]);
  settleSchema(s);
  const svc = gh(s.sql, kv);
  svc.schema([OWNER], [OWNER]);
  void svc.of("u-new");
  assert.ok(lateDdl(s).length > 0, "新账号第一次用 GitHub 建表");
  await tick();
  const s2 = l.wake();
  gh(s2.sql, kv).schema([OWNER, "u-new"], [OWNER]);
  settleSchema(s2);
  void gh(s2.sql, kv).of("u-new");
  assert.deepEqual(lateDdl(s2), []);
});

test("议题, 收藏外的懒建表 (登录 IP, 旧令牌计量, 测试群, 感知, 插件设置, 共享, bgm, 地铁): init 里建过, 之后请求 0 条 DDL", async () => {
  const l = lab();
  const s0 = l.wake();
  new ShareStore(s0.sql).put({ plugin: "p", type: "t", rid: "r", owner: OWNER, member: "m", role: "view", state: "active", by: OWNER, at: 1 } as never);
  settleSchema(s0);
  await tick();
  const s = l.wake();
  const sql = s.sql;
  const bgmT = { link: "b_link", state: "b_state", cache: "b_cache", pending: "b_pending", want: "b_want", review: "b_review" };
  const metroT = { routes: "m_routes", trip: "m_trip", fix: "m_fix", end: "m_end" };
  // init: 与 startup-migrations.ts 的 initSchema 同一批
  sql.exec("CREATE TABLE IF NOT EXISTS ev (seq INTEGER PRIMARY KEY, ts INTEGER, topic INTEGER, gone INTEGER, body TEXT)");
  topicSchema(sql);
  new TrustedIps(sql).table();
  new LegacyUseStore(sql).table();
  new E2eRooms(sql).table();
  new SenseStore(sql).init();
  new PluginSettings(sql).init();
  new ShareStore(sql).schema();
  new BgmStore(sql, bgmT).init();
  new MetroStore(sql, metroT).init();
  settleSchema(s);
  const topics = new TopicStore(sql);
  topics.list("g1");
  topics.stats([1]);
  await new TrustedIps(sql).has("n", "1.2.3.4", Date.now());
  new LegacyUseStore(sql).since([]);
  new E2eRooms(sql).list();
  new SenseStore(sql).list(OWNER);
  new PluginSettings(sql).items(OWNER, "p", []);
  new ShareStore(sql).list();
  new BgmStore(sql, bgmT).pending(OWNER);
  new MetroStore(sql, metroT).routes(OWNER);
  assert.deepEqual(lateDdl(s), []);
});
