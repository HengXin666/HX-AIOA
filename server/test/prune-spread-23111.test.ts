import assert from "node:assert/strict";
import { test } from "node:test";
import { CtxStore, type Bridge } from "../src/ctx/store";
import { GONE_BATCH } from "../src/ctx/store-gone";
import { memSql } from "./sql";

const DAY = 86_400_000;
const HOUR = 3_600_000;
const NOW = 1_800_000_000_000;

const row = (gid: string, seq: number): Bridge => ({ gid, seq, room: "r1", gateway: "gw", mid: `m${seq}`, state: "queued", reason: "", at: NOW - HOUR, done: 0, turn: "", live: "" }) as Bridge;
// 已不在令牌的收尾 (#1736 起转发行不删): 排着队的落定成失败, 对话与触发记录删掉; 这里按还排着队的令牌数
const left = (sql: SqlStorage, gids: string[]) => new Set(sql.exec<{ gid: string }>("SELECT DISTINCT gid FROM ctx_bridge WHERE state = 'queued'").toArray().map((r) => r.gid).filter((g) => gids.includes(g)));

async function seed(n: number) {
  const sql = memSql();
  const s = new CtxStore(sql);
  const ids: string[] = [];
  let seq = 1;
  for (let i = 0; i < n; i++) {
    const g = await s.issue("u1", { kind: "local", name: `A${i}`, scope: { kind: "room", channel: "r1" }, perms: ["read"], ttlMs: 90 * DAY }, NOW - DAY);
    ids.push(g.grant.id);
    s.bridge(row(g.grant.id, seq++));
    s.bridge(row(g.grant.id, seq++));
  }
  return { sql, s, ids };
}

test("已不在的令牌: 每天清理只删一批, 其余摊进半小时清理, 删完同改前 (#23111)", async () => {
  const { sql, s, ids } = await seed(25);
  s.prune(NOW - DAY); // 上线前孤儿整扫只跑一次 (#1043), 线上早已记标
  for (const id of ids) assert.ok(s.revoke("u1", id));
  s.prune(NOW);
  assert.equal(left(sql, ids).size, 25 - GONE_BATCH, "每天清理这一轮只删一批");
  assert.equal(s.sweepGone(), GONE_BATCH);
  // 换实例 (冷唤醒) 也接得上到期线
  const s2 = new CtxStore(sql);
  assert.equal(s2.sweepGone(), 5);
  assert.equal(s2.sweepGone(), 0);
  assert.equal(left(sql, ids).size, 0, "全部收完, 结果同改前一次收完");
  assert.equal(sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM ctx_gone").one().n, 0);
});

test("每天清理之后才吊销的令牌, 转发行留到下一次每天清理 (执行记录当天还看得到, 同改前)", async () => {
  const { sql, s, ids } = await seed(2);
  s.prune(NOW - DAY);
  s.revoke("u1", ids[0]);
  s.prune(NOW);
  assert.deepEqual([...left(sql, ids)], [ids[1]]);
  s.revoke("u1", ids[1]);
  assert.equal(s.sweepGone(), 0, "半小时清理不删今天吊销的");
  assert.deepEqual([...left(sql, ids)], [ids[1]]);
  s.prune(NOW + DAY);
  assert.equal(left(sql, ids).size, 0);
});

test("没有到期的已不在令牌时, 半小时清理不读表", async () => {
  const { sql, s } = await seed(1);
  s.prune(NOW);
  let reads = 0;
  const spy = { exec: (q: string, ...b: unknown[]) => (reads++, sql.exec(q, ...(b as never[]))) } as unknown as SqlStorage;
  Object.defineProperty(s, "sql", { value: spy });
  assert.equal(s.sweepGone(), 0);
  assert.equal(reads, 0);
});
