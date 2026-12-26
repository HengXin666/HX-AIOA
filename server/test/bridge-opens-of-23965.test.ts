import assert from "node:assert/strict";
import { test } from "node:test";
import { BridgeOpen, writeBridge } from "../src/ctx/bridge-open";
import { BridgeVps } from "../src/ctx/bridge-vps";
import { ctxSchema, type Bridge } from "../src/ctx/store-schema";
import { memSql } from "./sql";

// #23965: 读防护 (任务群 activeRooms / activeUntil / busyRooms) 按令牌只读它开着的行, 不为一把令牌整表装; 结果同整表装好后筛它
const NOW = 1_800_000_000_000;
const STATES = ["forwarded", "forwarded", "forwarded", "watching", "queued", "replied", "failed"] as const;

function seed(nGrants: number, nRows: number, salt: number) {
  const sql = memSql();
  ctxSchema(sql);
  sql.exec("CREATE TABLE ev (seq INTEGER PRIMARY KEY, ts INTEGER NOT NULL)");
  const span = 7 * 24 * 6;
  for (let i = 1; i <= span; i++) sql.exec("INSERT INTO ev (seq, ts) VALUES (?, ?)", i, NOW - (span - i) * 600_000);
  let x = salt;
  const rnd = (n: number) => ((x = (x * 1103515245 + 12345) % 2147483648), x % n);
  const gids = Array.from({ length: nGrants }, (_, i) => `ctx_${i}`);
  for (let k = 0; k < nRows; k++) {
    const seq = 1 + rnd(span);
    const at = NOW - (span - seq) * 600_000;
    sql.exec("INSERT OR IGNORE INTO ctx_bridge (gid, seq, room, gateway, mid, state, reason, at, done) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)", gids[rnd(nGrants)], seq, `1000${rnd(30)}`, "gw", `m${k}`, STATES[rnd(STATES.length)], "", at, rnd(3) ? 0 : at + rnd(3_600_000));
  }
  return { sql, gids, rnd };
}

function build(sql: SqlStorage, gids: string[], vp: BridgeVps) {
  return new BridgeOpen(sql, (r) => vp.over(r), () => vp.heldRows(), () => vp.openRows(gids, NOW), (gid) => vp.openRowsOf(gid, NOW));
}

const key = (r: Bridge) => `${r.gid}|${r.seq}|${r.state}|${r.done}`;

function counted(sql: SqlStorage): { sql: SqlStorage; rows: () => number } {
  let rows = 0;
  const wrap = { exec: (q: string, ...b: unknown[]) => { const c = sql.exec(q, ...b); const a = c.toArray(); rows += a.length; return { toArray: () => a, one: () => a[0], rowsWritten: c.rowsWritten }; } } as unknown as SqlStorage;
  return { sql: wrap, rows: () => rows };
}

for (const overlay of [false, true]) {
  test(`按令牌读开着的行同整表装后筛 (${overlay ? "叠层用着" : "没有叠层"})`, () => {
    for (const salt of [3, 7, 11, 19]) {
      const { sql, gids, rnd } = seed(60, 900, salt);
      const vp = new BridgeVps(sql, false);
      if (overlay) {
        const fw = sql.exec<Bridge>("SELECT * FROM ctx_bridge WHERE state = 'forwarded' ORDER BY seq DESC LIMIT 40").toArray();
        for (const r of fw) if (rnd(2)) vp.hold([{ ...r, turn: "", live: "" }], r, rnd(2) ? "replied" : "watching", NOW - rnd(1_800_000));
      }
      for (const gid of gids) {
        const full = build(sql, gids, vp).opens(NOW).filter((r) => r.gid === gid);
        const one = build(sql, gids, vp).opensOf(gid, NOW);
        assert.deepEqual(one.map(key), full.map(key), `salt ${salt} ${gid}`);
      }
    }
  });
}

test("冷实例读防护只读这把令牌的行, 远少于整表装", () => {
  const seeded = seed(880, 3000, 5);
  const c = counted(seeded.sql);
  const { gids, rnd } = seeded;
  const vp = new BridgeVps(c.sql, false);
  const fw = seeded.sql.exec<Bridge>("SELECT * FROM ctx_bridge WHERE state = 'forwarded' ORDER BY seq DESC LIMIT 20").toArray();
  for (const r of fw) vp.hold([{ ...r, turn: "", live: "" }], r, rnd(2) ? "replied" : "watching", NOW);
  let at = c.rows();
  build(c.sql, gids, vp).opens(NOW);
  const fullRows = c.rows() - at;
  at = c.rows();
  build(c.sql, gids, vp).opensOf(gids[0]!, NOW);
  const oneRows = c.rows() - at;
  console.log(`按令牌 ${oneRows} 行 / 整表装 ${fullRows} 行`);
  assert.ok(oneRows * 3 < fullRows, `按令牌 ${oneRows} 行 / 整表装 ${fullRows} 行`);
});

test("按令牌装过之后的写入 (put) 跟上, 同整表装后跟上", () => {
  const { sql, gids, rnd } = seed(40, 600, 13);
  const vp = new BridgeVps(sql, false);
  const one = build(sql, gids, vp);
  const full = build(sql, gids, vp);
  const watch = gids.slice(0, 8);
  for (const g of watch) one.opensOf(g, NOW);
  full.opens(NOW);
  const all = () => sql.exec<Bridge>("SELECT * FROM ctx_bridge").toArray();
  for (let i = 0; i < 300; i++) {
    const rows = all();
    const cur = rows[rnd(rows.length)]!;
    const fresh = rnd(4) === 0;
    const b: Bridge = fresh
      ? { gid: watch[rnd(watch.length)]!, seq: 2000 + i, room: "100008", gateway: "gw", mid: `n${i}`, state: "forwarded", reason: "", at: NOW - rnd(600_000), done: 0, turn: "", live: "" }
      : { ...cur, state: STATES[rnd(STATES.length)], done: NOW - rnd(600_000) };
    const out = writeBridge(sql, fresh ? undefined : cur, b)?.toArray() ?? [];
    one.put(out), full.put(out);
    for (const g of watch) assert.deepEqual(one.opensOf(g, NOW).map(key), full.opens(NOW).filter((r) => r.gid === g).map(key), `第 ${i} 次写后 ${g}`);
  }
});
