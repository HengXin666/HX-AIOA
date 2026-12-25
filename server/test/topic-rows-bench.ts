import { Miniflare } from "miniflare";
import { ctxMention } from "@hx-aioa/protocol";
import { ownerWho } from "./chat-core";
import { G, MIN, T0, setup, topicOf } from "./topic-core";

// 议题列表读行实测 (#1450): 单测里造数据并记下列表那一刻执行的语句, 整库搬进本地 workerd 的 DO SQLite 重放, 读 cursor.rowsRead
// 用法: pnpm -C server exec tsx test/topic-rows-bench.ts [议题数] [每议题消息数...]

type Q = { q: string; b: unknown[] };
const SENDERS = [
  { id: "user:bob", name: "Bob", type: "user", by: "bob" },
  { id: "bot:ci", name: "CI", type: "bot" },
  { id: "user:amy", name: "Amy", type: "user", by: "amy" },
];

async function build(topics: number, per: number) {
  const t = setup();
  const g = await t.grant({ kind: "room", channel: G });
  const ids: number[] = [];
  let ts = T0;
  for (let k = 0; k < topics; k++) {
    const seed = await Promise.all([0, 1, 2].map(() => t.post("起点", { ts: (ts += MIN) })));
    const id = topicOf(await t.api(ownerWho, "POST", `/api/v1/chats/${G}/topics`, { title: `议题${k}`, anchor: seed[0]!.seq, seqs: seed.map((s) => s.seq) })).id;
    ids.push(id);
    // 早期发过一次言的人 + 后面大量主人与机器人的消息, 中间夹覆盖更新
    await t.post("早期一句", { topic: id, ts: (ts += MIN), from: SENDERS[2] });
    for (let i = 0; i < per; i++) {
      const from = i % 3 === 0 ? SENDERS[1] : i % 3 === 1 ? SENDERS[0] : undefined;
      const ev = await t.post(`第${i}条`, { topic: id, ts: (ts += MIN), ...(from ? { from } : {}), ...(i % 50 === 0 ? { mentions: [ctxMention(g.id)] } : {}) });
      if (i % 25 === 0) t.store.put({ ...ev, ts: (ts += MIN), data: { ...ev.data, text: `第${i}条 (改)` } } as never);
    }
  }
  return { t, g, ids };
}

// 唤醒只丢内存: 汇总表建没建过要重判 (#1450 起没有别的内存汇总)
function wake(t: ReturnType<typeof setup>): void {
  (t.chats.topics as unknown as { statReady: boolean }).statReady = false;
}

async function record(t: ReturnType<typeof setup>, fn: () => Promise<unknown>): Promise<Q[]> {
  const log: Q[] = [];
  const orig = t.sql.exec.bind(t.sql);
  (t.sql as { exec: unknown }).exec = (q: string, ...b: unknown[]) => (log.push({ q, b }), orig(q, ...b));
  try {
    await fn();
  } finally {
    (t.sql as { exec: unknown }).exec = orig;
  }
  return log;
}

function dump(t: ReturnType<typeof setup>): Q[] {
  const out: Q[] = [];
  const objs = t.sql.exec<{ type: string; name: string; sql: string | null }>("SELECT type, name, sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' ORDER BY type = 'table' DESC").toArray();
  for (const o of objs.filter((o) => o.type === "table")) out.push({ q: o.sql!, b: [] });
  for (const o of objs.filter((o) => o.type === "table")) {
    for (const r of t.sql.exec<Record<string, unknown>>(`SELECT * FROM "${o.name}"`).toArray()) {
      const cols = Object.keys(r);
      out.push({ q: `INSERT INTO "${o.name}" (${cols.map((c) => `"${c}"`).join(", ")}) VALUES (${cols.map(() => "?").join(", ")})`, b: cols.map((c) => r[c]) });
    }
  }
  for (const o of objs.filter((o) => o.type !== "table")) out.push({ q: o.sql!, b: [] });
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
async function replay(mf: Miniflare, load: Q[], run: Q[]): Promise<Per[]> {
  const res = await mf.dispatchFetch("http://x/", { method: "POST", body: JSON.stringify({ load, run }) });
  return (await res.json()) as Per[];
}

const sum = (p: Per[]) => ({ read: p.reduce((n, x) => n + x.read, 0), written: p.reduce((n, x) => n + x.written, 0) });
const top = (p: Per[]) => [...p].sort((a, b) => b.read - a.read).slice(0, 4).map((x) => `    ${String(x.read).padStart(5)} 读 ${x.written} 写  ${x.q.replace(/\s+/g, " ").slice(0, 110)}`);

async function main() {
  const topics = Number(process.argv[2] ?? 8);
  const sizes = process.argv.slice(3).map(Number);
  const mf = new Miniflare({ modules: true, script: SCRIPT, durableObjects: { D: { className: "D", useSQLite: true } } });
  try {
    for (const per of sizes.length ? sizes : [30, 300]) {
      const { t, g } = await build(topics, per);
      const human = () => t.api(ownerWho, "GET", `/api/v1/chats/${G}/topics`);
      const token = () => g.req("GET", `/topics?room=${G}`);
      const cases: [string, () => void, () => Promise<unknown>][] = [
        ["回填 (汇总表不存在, 第一次列)", () => (t.sql.exec("DROP TABLE IF EXISTS topic_stat"), wake(t)), human],
        ["回填之后再唤醒, 第一次列", () => wake(t), human],
        ["人读: 唤醒后第一次", () => wake(t), human],
        ["人读: 同一唤醒第二次", () => {}, human],
        ["外接令牌读: 唤醒后第一次", () => wake(t), token],
        ["外接令牌读: 同一唤醒第二次", () => {}, token],
      ];
      const msgs = t.sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM ev WHERE topic IS NOT NULL").one().n;
      console.log(`\n== ${topics} 个议题, 每个 ${per} 条 (议题里共 ${msgs} 条) ==`);
      for (const [name, prep, fn] of cases) {
        prep();
        const load = dump(t);
        const run = await record(t, fn);
        const p = await replay(mf, load, run);
        const s = sum(p);
        console.log(`  ${name}: ${s.read} 行读, ${s.written} 行写, ${run.length} 条语句`);
        if (process.env.TOP) console.log(top(p).join("\n"));
      }
    }
  } finally {
    await mf.dispose();
  }
}

await main();
