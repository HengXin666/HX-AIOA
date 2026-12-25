import { Miniflare } from "miniflare";
import type { Envelope, EventInput, RouteInfo } from "@hx-aioa/protocol";
import { Pipeline } from "../src/pipeline";
import { EventStore } from "../src/store";
import { memSql } from "./sql";

// 回合卡落定行写实测 (#1463): 单测里用真 EventStore + Pipeline 造一张桥接卡 (群, 去重键 ctx:<id>|bridge:<seq>, 群流 / 议题), 记下落定那一步执行的语句,
// 整库搬进本地 workerd 的 DO SQLite 重放, 读 cursor.rowsWritten (含索引与 sqlite_sequence, 同 CF 计费口径); 另测加列建索引的一次性成本
// 用法: pnpm -C server exec tsx test/turn-settle-rows-bench.ts [ev 行数]

type Q = { q: string; b: unknown[] };
const ROUTE: RouteInfo = { action: "push", channels: ["ws"], reason: "外接回帖" };
const SOURCE = { id: "ctx:g1", name: "A", type: "agent" };

function rig() {
  const sql = memSql();
  const store = new EventStore(sql, (fn) => fn());
  const sockets = { deliverEv: () => undefined, ownerHides: () => false };
  const p = new Pipeline({} as never, {} as never, store, { rules: async () => [] } as never, {} as never, sockets as never, { set: async () => undefined } as never);
  const send = (input: EventInput, settle = false) => p.fromInput(input, { source: SOURCE }, ROUTE, { settle });
  return { sql, store, send };
}

const cardIn = (state: string, topic?: number): EventInput => ({ kind: "event", channel: "r1", dedupeKey: "bridge:1", data: { title: state, severity: "normal", card: { state, parts: [{ type: "markdown", text: state }] } } as never, ...(topic ? { topic } : {}) });

async function record(sql: SqlStorage, fn: () => Promise<unknown>): Promise<Q[]> {
  const log: Q[] = [];
  const orig = sql.exec.bind(sql);
  (sql as { exec: unknown }).exec = (q: string, ...b: unknown[]) => (log.push({ q, b }), orig(q, ...b));
  try {
    await fn();
  } finally {
    (sql as { exec: unknown }).exec = orig;
  }
  return log;
}

function dump(sql: SqlStorage): Q[] {
  const objs = sql.exec<{ type: string; name: string; sql: string | null }>("SELECT type, name, sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' ORDER BY type = 'table' DESC").toArray();
  const out: Q[] = objs.filter((o) => o.type === "table").map((o) => ({ q: o.sql!, b: [] }));
  for (const o of objs.filter((o) => o.type === "table"))
    for (const r of sql.exec<Record<string, unknown>>(`SELECT * FROM "${o.name}"`).toArray()) {
      const cols = Object.keys(r);
      out.push({ q: `INSERT INTO "${o.name}" (${cols.map((c) => `"${c}"`).join(", ")}) VALUES (${cols.map(() => "?").join(", ")})`, b: cols.map((c) => r[c]) });
    }
  for (const o of objs.filter((o) => o.type !== "table")) out.push({ q: o.sql!, b: [] });
  // sqlite_sequence 跟着 ev 的插入自己长, 不搬
  return out;
}

const SCRIPT = `
export class D {
  constructor(state) { this.sql = state.storage.sql; }
  async fetch(req) {
    const { load, run } = await req.json();
    for (const s of load) this.sql.exec(s.q, ...s.b).toArray();
    const per = [];
    for (const s of run) { const c = this.sql.exec(s.q, ...s.b); c.toArray(); per.push({ q: s.q, read: c.rowsRead, written: c.rowsWritten }); }
    return Response.json(per);
  }
}
export default { fetch(req, env) { return env.D.get(env.D.newUniqueId()).fetch(req); } };`;

type Per = { q: string; read: number; written: number };
const WRITE = /^\s*(insert|update|delete|replace|create|alter)\b/i;

async function main() {
  const rows = Number(process.argv[2] ?? 2_000);
  const mf = new Miniflare({ modules: true, script: SCRIPT, durableObjects: { D: { className: "D", useSQLite: true } } });
  const replay = async (load: Q[], run: Q[]) => (await (await mf.dispatchFetch("http://x/", { method: "POST", body: JSON.stringify({ load, run }) })).json()) as Per[];
  try {
    for (const topic of [undefined, 7]) {
      for (const settle of [false, true]) {
        const t = rig();
        for (let i = 0; i < rows; i++) await t.send({ kind: "event", channel: "r1", data: { title: `m${i}`, severity: "normal" } } as EventInput);
        await t.send(cardIn("going", topic));
        await t.send({ kind: "event", channel: "r1", data: { title: "中间", severity: "normal" } } as EventInput);
        const load = dump(t.sql);
        const run = (await record(t.sql, () => t.send(cardIn("done", topic), settle))).filter((s) => WRITE.test(s.q) || /\breturning\b/i.test(s.q));
        const per = await replay(load, run);
        const w = per.reduce((n, x) => n + x.written, 0);
        console.log(`${topic ? "议题卡" : "群流卡"} 落定 ${settle ? "改后 (原地 + rev)" : "改前 (put 删插)"}: ${w} 行写`);
        for (const x of per) console.log(`    ${x.written} 写 ${x.read} 读  ${x.q.replace(/\s+/g, " ").slice(0, 100)}`);
      }
    }
    // 一次性: 老库 (没有 rev 列) 第一次唤醒补列建索引, 之后唤醒再跑一遍
    const t = rig();
    for (let i = 0; i < rows; i++) await t.send({ kind: "event", channel: "r1", data: { title: `m${i}`, severity: "normal" } } as EventInput);
    const load = dump(t.sql).filter((s) => !/ev_rev/.test(s.q)).map((s) => (/^CREATE TABLE ev\b/.test(s.q) ? { ...s, q: s.q.replace(/,\s*rev INTEGER/, "") } : s));
    const strip = load.map((s) => (/^INSERT INTO "ev"/.test(s.q) ? { q: s.q.replace(', "rev"', "").replace(/, \?\)$/, ")"), b: s.b.slice(0, -1) } : s));
    const once = await replay(strip, [
      { q: "ALTER TABLE ev ADD COLUMN rev INTEGER", b: [] },
      { q: "CREATE INDEX IF NOT EXISTS ev_rev ON ev (rev) WHERE rev IS NOT NULL", b: [] },
      { q: "CREATE INDEX IF NOT EXISTS ev_rev ON ev (rev) WHERE rev IS NOT NULL", b: [] },
    ]);
    console.log(`一次性 (ev ${rows + 0} 行): 补列 ${once[0]!.written} 写 ${once[0]!.read} 读; 建 ev_rev ${once[1]!.written} 写 ${once[1]!.read} 读; 再跑 IF NOT EXISTS ${once[2]!.written} 写 ${once[2]!.read} 读`);
  } finally {
    await mf.dispose();
  }
}

await main();
