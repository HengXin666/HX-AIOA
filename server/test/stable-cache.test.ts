import assert from "node:assert/strict";
import { test } from "node:test";
import { HXOA_KIND_ADMIN } from "@hx-aioa/protocol";
import { runMigrations } from "../src/migrations";
import { schemaVer, stable } from "../src/schema-ver";
import { memSql } from "./sql";

// #1401 稳定结果缓存: 唤醒不再重读一次性标记与只由本 DO 写的小表; 表被增删改, 换部署, 事务回滚都会重查, 结果与直接查库一致

function lab() {
  const sql = memSql();
  let reads = 0;
  const counted = new Proxy(sql, {
    get(t, p) {
      if (p === "exec") return (q: string, ...b: SqlStorageValue[]) => (/^\s*SELECT\b/i.test(q) && !/schema_ver|pragma_table_info/.test(q) && reads++, t.exec(q, ...b));
      return Reflect.get(t, p, t) as unknown;
    },
  });
  const wake = (epoch = "d1") => {
    // 同 DO: 事务里抛错整体回滚
    const transactionSync = <T>(fn: () => T): T => {
      sql.exec("SAVEPOINT tx");
      try {
        const out = fn();
        sql.exec("RELEASE tx");
        return out;
      } catch (e) {
        sql.exec("ROLLBACK TO tx");
        sql.exec("RELEASE tx");
        throw e;
      }
    };
    const storage = { sql: counted, transactionSync } as unknown as DurableObjectStorage;
    return schemaVer(storage, epoch);
  };
  return { sql, wake, reads: () => reads };
}

const Q = "SELECT 1 FROM flag WHERE k = ?";

// 新查到的结果在这一轮同步代码跑完后写进缓存行 (#1416), 下一次唤醒是新的事件
const tick = () => new Promise<void>((r) => queueMicrotask(r));

test("命中不读库; 表被增删改后重查, 新唤醒接着用", async () => {
  const l = lab();
  l.sql.exec("CREATE TABLE flag (k TEXT PRIMARY KEY)");
  const a = l.wake().sql;
  assert.equal(stable(a, "flag", Q, "x").length, 0);
  assert.equal(stable(a, "flag", Q, "x").length, 0);
  assert.equal(l.reads(), 1);
  a.exec("INSERT INTO flag (k) VALUES (?) ON CONFLICT DO NOTHING", "x");
  assert.equal(stable(a, "flag", Q, "x").length, 1, "写过的表重查");
  assert.equal(l.reads(), 2);
  await tick();
  const b = l.wake().sql;
  assert.equal(stable(b, "flag", Q, "x").length, 1);
  assert.equal(l.reads(), 2, "新唤醒读缓存那一行就够");
  b.exec("DELETE FROM flag WHERE k = ?", "x");
  assert.equal(stable(b, "flag", Q, "x").length, 0);
  await tick();
  assert.equal(stable(l.wake().sql, "flag", Q, "x").length, 0);
  assert.equal(l.reads(), 3);
});

test("换部署重查一次; 别的表的写不作废; 没包过的存储照常查库", async () => {
  const l = lab();
  l.sql.exec("CREATE TABLE flag (k TEXT PRIMARY KEY)");
  l.sql.exec("CREATE TABLE other (k TEXT)");
  l.sql.exec("INSERT INTO flag (k) VALUES ('x')");
  const a = l.wake().sql;
  stable(a, "flag", Q, "x");
  a.exec("INSERT INTO other (k) VALUES ('y')");
  stable(a, "flag", Q, "x");
  assert.equal(l.reads(), 1);
  await tick();
  // 旧版本 (不认识缓存) 期间直接改了表, 再上新部署
  l.sql.exec("DELETE FROM flag WHERE k = 'x'");
  assert.equal(stable(l.wake("d1").sql, "flag", Q, "x").length, 1, "同一部署信缓存");
  assert.equal(stable(l.wake("d2").sql, "flag", Q, "x").length, 0, "换部署重查");
  assert.equal(stable(l.sql, "flag", Q, "x").length, 0);
});

test("事务回滚后不信内存里的结果", () => {
  const l = lab();
  l.sql.exec("CREATE TABLE flag (k TEXT PRIMARY KEY)");
  const storage = l.wake();
  stable(storage.sql, "flag", Q, "x");
  assert.throws(() =>
    storage.transactionSync(() => {
      storage.sql.exec("INSERT INTO flag (k) VALUES ('x')");
      stable(storage.sql, "flag", Q, "x");
      throw new Error("回滚");
    }),
  );
  // 事务里查到的 (含回滚掉的那行) 不能留在内存: 回滚后与库一致
  assert.equal(stable(storage.sql, "flag", Q, "x").length, 0);
  assert.equal(l.sql.exec(Q, "x").toArray().length, 0);
});

test("启动迁移账本: 都做完后唤醒不读标记; 删掉标记 (换部署后) 照常重做", async () => {
  const l = lab();
  l.sql.exec("CREATE TABLE ev_meta (k TEXT PRIMARY KEY, v INTEGER NOT NULL)");
  let ran = 0;
  const list = (sql: SqlStorage) => [{ keys: ["m1"], run: () => (ran++, sql.exec("INSERT INTO ev_meta (k, v) VALUES ('m1', 1) ON CONFLICT DO NOTHING")) }];
  const s1 = l.wake().sql;
  assert.equal(await runMigrations(s1, list(s1)), 1);
  const s2 = l.wake().sql;
  assert.equal(await runMigrations(s2, list(s2)), 0);
  const before = l.reads();
  const s3 = l.wake().sql;
  assert.equal(await runMigrations(s3, list(s3)), 0);
  assert.equal(l.reads(), before, "已做完: 0 行");
  l.sql.exec("DELETE FROM ev_meta");
  const s4 = l.wake("d2").sql;
  assert.equal(await runMigrations(s4, list(s4)), 1);
  assert.equal(ran, 2);
});

test("hxoa 盯梢清单: 指纹没变不再同步 HxoaWatcher, 接入表被改就同步", async () => {
  const { HxoaHub } = await import("../src/hxoa/plugin");
  const l = lab();
  const synced: unknown[] = [];
  const env = { TOKEN_SECRET: "s3cret", HXOA_WATCH: { idFromName: () => "w", get: () => ({ sync: async (list: unknown) => void synced.push(list) }) } } as never;
  const ctx = { timers: { clear: async () => undefined, get: async () => undefined, set: async () => undefined }, core: () => ({ kernel: { isEnabled: () => true } }) } as never;
  const boot = async () => {
    const hub = new HxoaHub(env, l.wake().sql, "u1", fetch, ctx);
    await hub.arm(true);
    return hub;
  };
  const hub = await boot();
  assert.equal(synced.length, 1, "第一次唤醒同步一次");
  await boot();
  await boot();
  assert.equal(synced.length, 1, "清单没变不再同步");
  hub.of("u1");
  l.wake().sql.exec("INSERT INTO p_hengxin666_hxoa_conn (id, name, base, token, at, kind, u) VALUES ('c1', 'n', 'https://h', 't', 1, ?, 'u1')", HXOA_KIND_ADMIN);
  // 作废与重查合成一次写, 在这一轮同步代码跑完时落库 (同 #1416); 下一次唤醒是新的事件
  await tick();
  await boot();
  assert.equal(synced.length, 2, "多了接入就同步");
  assert.equal((synced[1] as { id: string }[])[0]?.id, "c1");
  await boot();
  assert.equal(synced.length, 2);
});

test("插件白名单与启用走稳定结果 (#1416): 唤醒不读库, 经本 DO 停用或放行后下一次唤醒读到新状态", async () => {
  const { AllowStore } = await import("../src/plugins/allow-store");
  const { PluginKernel } = await import("../src/plugins/kernel");
  const { builtinRow } = await import("../src/plugins/builtins");
  const { default: bgm } = await import("../../plugins/hengxin666.bgm/plugin.json");
  const l = lab();
  const boot = (epoch = "d1") => {
    const store = new AllowStore(l.wake(epoch).sql);
    return { store, k: new PluginKernel(store) };
  };
  const a = boot();
  const row = builtinRow(bgm, 1);
  a.store.putAllow(row);
  a.store.setEnabled("u1", row.meta.id, true);
  await tick();
  assert.ok(boot().k.isEnabled("u1", row.meta.id));
  await tick();
  const before = l.reads();
  const b = boot();
  assert.ok(b.k.isEnabled("u1", row.meta.id));
  assert.equal(l.reads(), before, "已缓存的唤醒不读插件表");
  b.k.setEnabled("u1", row.meta.id, false);
  await tick();
  assert.ok(!boot().k.isEnabled("u1", row.meta.id), "停用在下一次唤醒生效");
  await tick();
  boot().store.dropAllow(row.meta.id);
  await tick();
  assert.equal(boot().k.get(row.meta.id), undefined, "撤销放行在下一次唤醒生效");
});
