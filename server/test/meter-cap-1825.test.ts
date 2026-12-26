import assert from "node:assert/strict";
import { test } from "node:test";
import { CF_SQL_OTHER, type CfSqlHour } from "@hx-aioa/protocol";
import { KeepTally, capKeep } from "../src/sql-meter-keep";
import { capAct, intoActive } from "../src/sql-meter-hours";

// #1825: 时长归因每小时只留 48 个入口名; 满了淘汰最轻的进其他, 不再是先到先占
const H = 3_600_000;
const T = 200 * H;

test("活跃: 先到 48 个轻入口占满后, 后到的重入口仍有名字, 最轻的并进其他", () => {
  const hours: Record<string, CfSqlHour> = {};
  const light = Array.from({ length: 48 }, (_, i) => ({ entry: `GET /light${i}`, t0: T + i * 10, t1: T + i * 10 + 5, cold: false }));
  intoActive(hours, light);
  intoActive(hours, [{ entry: "POST /heavy", t0: T + 10_000, t1: T + 70_000, cold: true }]);
  const act = hours[T]!.act!;
  assert.equal(act["POST /heavy"]!.ms, 60_000);
  assert.equal(act["POST /heavy"]!.c, 1);
  assert.equal(Object.keys(act).filter((k) => k !== CF_SQL_OTHER).length, 48);
  assert.equal(act[CF_SQL_OTHER]!.ms, 5);
});

test("capAct: 并进其他时毫秒与冷唤醒都带上, 没超不动", () => {
  const act = { a: { ms: 1, c: 1, e: 5 }, b: { ms: 9, c: 0, e: 9 }, [CF_SQL_OTHER]: { ms: 2, c: 0, e: 1 } };
  capAct(act, 1);
  assert.deepEqual(act, { b: { ms: 9, c: 0, e: 9 }, [CF_SQL_OTHER]: { ms: 3, c: 1, e: 5 } });
  capAct(act, 1);
  assert.equal(act.b.ms, 9);
});

test("续命: 满了淘汰最少的, 合计不变", () => {
  const k = new KeepTally();
  let t = T;
  for (let i = 0; i < 48; i++) {
    k.enter(t);
    k.leave(`e${i}`, t + 1);
    t += 2; // 每个空档 1 毫秒
  }
  k.enter(t);
  k.leave("big", t + 1);
  k.enter(t + 9_001); // big 续命 9 秒
  k.leave("z", t + 9_002);
  const hours: Record<string, CfSqlHour> = {};
  k.into(hours);
  const keep = hours[T]!.keep!;
  assert.equal(keep.big, 9_000);
  assert.equal(Object.keys(keep).filter((x) => x !== CF_SQL_OTHER).length, 48);
  assert.equal(keep[CF_SQL_OTHER], 1);
  assert.equal(Object.values(keep).reduce((a, b) => a + b, 0), hours[T]!.keepMs);
});

test("capKeep: 没超不动", () => {
  const keep = { a: 1, b: 2 };
  capKeep(keep, 2);
  assert.deepEqual(keep, { a: 1, b: 2 });
});
