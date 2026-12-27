import assert from "node:assert/strict";
import { test } from "node:test";
import { BridgeVps, OPEN_WINDOW_MS } from "../src/ctx/bridge-vps";
import { ctxSchema, type Bridge } from "../src/ctx/store-schema";
import { meteredSql } from "./metered";
import { memSql } from "./sql";

// #1925: 冷装近一段开着的行不再递归枚举全部有转发的群; 300 个群各有一周前的行, 窗口里只有 3 行开着: 只读这 3 行, 结果同递归那条
const NOW = 1_800_000_000_000;
const REC = `WITH RECURSIVE r(room) AS (SELECT (SELECT room FROM ctx_bridge INDEXED BY ctx_bridge_rseq ORDER BY room LIMIT 1)
  UNION ALL SELECT (SELECT room FROM ctx_bridge INDEXED BY ctx_bridge_rseq WHERE room > r.room ORDER BY room LIMIT 1) FROM r WHERE r.room IS NOT NULL)
  SELECT b.* FROM r CROSS JOIN ctx_bridge AS b INDEXED BY ctx_bridge_rseq ON b.room = r.room WHERE b.seq > ? AND b.state IN ('forwarded', 'watching', 'queued')`;

test("#1925 300 个群, 窗口里 3 行开着: 新 SQL 只读这几行, 结果同递归枚举群那条", () => {
  const raw = memSql();
  ctxSchema(raw);
  raw.exec("CREATE TABLE ev (seq INTEGER PRIMARY KEY, ts INTEGER NOT NULL)");
  const span = 7 * 24 * 6;
  for (let i = 1; i <= span; i++) raw.exec("INSERT INTO ev (seq, ts) VALUES (?, ?)", i, NOW - (span - i) * 600_000);
  const ins = (gid: string, seq: number, room: string, state: string) =>
    raw.exec("INSERT INTO ctx_bridge (gid, seq, room, gateway, mid, state, reason, at, done) VALUES (?, ?, ?, 'gw', 'm', ?, '', ?, 0)", gid, seq, room, state, NOW - (span - seq) * 600_000);
  for (let i = 0; i < 300; i++) ins("g1", 1 + i, `r${i}`, "forwarded"); // 一周前, 窗口外
  ins("g1", span - 2, "r5", "forwarded");
  ins("g2", span - 1, "r7", "watching");
  ins("g1", span, "r9", "queued");
  ins("g2", span - 3, "r9", "replied"); // 落定的不读
  const m = meteredSql(raw);
  const vp = new BridgeVps(m.sql, false);
  const any = raw.exec<Bridge>("SELECT * FROM ctx_bridge WHERE seq = 1").one();
  vp.hold([any], any, "replied", NOW);
  m.reset();
  const got = vp.openRows(["g1", "g2"], NOW)!;
  const floor = raw.exec<{ s: number }>("SELECT max(seq) AS s FROM ev WHERE ts < ?", NOW - OPEN_WINDOW_MS).one().s;
  const old = raw.exec<Bridge>(REC, floor).toArray();
  const key = (r: Bridge) => `${r.gid}|${r.seq}`;
  assert.deepEqual(got.map(key).sort(), old.map(key).sort());
  assert.equal(got.length, 3);
  assert.equal(m.rowsRead(/ctx_bridge/), 3, "只读窗口里开着的 3 行, 不枚举 300 个群");
});
