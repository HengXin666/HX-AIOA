import { Miniflare } from "miniflare";
import { ctxMention, type Envelope } from "@hx-aioa/protocol";
import { ownerWho } from "./chat-core";
import { G, MIN, T0, setup, topicOf } from "./topic-core";
import { meterWrites } from "./write-meter";

// 冷读满载实测: 造线上形状的数据 (议题数, 每议题发送者, 待并), 记下每个场景那一刻执行的语句, 整库搬进本地 workerd 的 DO SQLite 重放读 rowsRead;
// 同一份脚本放在改前的树里跑就是改前的数, 两边场景与数据逐条相同 (不依赖内部字段名, 换实例时把议题与尾巴的内存都清掉)
// 用法: pnpm -C server exec tsx test/topic-sum-bench.ts [议题数] [每议题消息数]

type Q = { q: string; b: unknown[] };
type T = ReturnType<typeof setup>;
const SENDERS = [
  { id: "user:bob", name: "Bob", type: "user", by: "bob" },
  { id: "bot:ci", name: "CI", type: "bot" },
  { id: "user:amy", name: "Amy", type: "user", by: "amy" },
  { id: "bot:hark", name: "Hark", type: "bot" },
];
const LIST = `/api/v1/chats/${G}/topics`;

async function build(topics: number, per: number) {
  const t = setup();
  const w = meterWrites(t.sql);
  const g = await t.grant({ kind: "room", channel: G });
  const ids: number[] = [];
  let ts = T0;
  for (let k = 0; k < topics; k++) {
    const seed = await Promise.all([0, 1, 2].map(() => t.post("起点", { ts: (ts += MIN) })));
    const id = topicOf(await t.api(ownerWho, "POST", LIST, { title: `议题${k}`, anchor: seed[0]!.seq, seqs: seed.map((s) => s.seq) })).id;
    ids.push(id);
    // 每议题条数错开, 待并从 0 到攒满前都有
    for (let i = 0; i < per + (k % 16); i++) {
      const from = SENDERS[(i + k) % SENDERS.length];
      const ev = await t.post(`第${i}条`, { topic: id, ts: (ts += MIN), ...(i % 5 ? { from } : {}), ...(i % 30 === 3 ? { mentions: [ctxMention(g.id)] } : {}) });
      if (i % 25 === 0) await t.store.put({ ...ev, ts: (ts += MIN), data: { ...ev.data, text: `第${i}条 (改)` } } as Envelope);
    }
  }
  const msgs = t.sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM ev WHERE topic IS NOT NULL").one().n;
  const sumW = (w.by.topic_stat ?? 0) + (w.by.topic_sum ?? 0);
  console.log(`造数: 议题消息 ${msgs} 条, 汇总写 ${sumW} 行 (每条 ${(sumW / msgs).toFixed(3)}), ev 写 ${w.by.ev ?? 0} 行`);
  return { t, g, ids, next: () => (ts += MIN) };
}

// 换实例: 议题与 ev 尾巴的内存全丢 (边缘缓存也当取不到)
function wake(t: T): void {
  const s = t.chats.topics as unknown as Record<string, unknown>;
  for (const k of ["per", "lists", "marks", "pend", "tried", "roomOf", "stale", "saving"]) (s[k] as Map<unknown, unknown> | undefined)?.clear();
  s.statReady = false;
  const raw = ((t.store as unknown as { raw?: unknown }).raw ?? t.store) as Record<string, unknown>;
  raw.tail = null;
  raw.tailCap = 0;
}

async function record(t: T, fn: () => Promise<unknown>): Promise<Q[]> {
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

function dump(t: T): Q[] {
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

async function main() {
  const topics = Number(process.argv[2] ?? 32);
  const per = Number(process.argv[3] ?? 40);
  const mf = new Miniflare({ modules: true, script: SCRIPT, durableObjects: { D: { className: "D", useSQLite: true } } });
  const { t, g, ids, next } = await build(topics, per);
  const human = () => t.api(ownerWho, "GET", LIST);
  const token = () => g.req("GET", `/topics?room=${G}`);
  const one = () => g.req("GET", `/topics/${ids[3]}`);
  const say = () => t.post("新的一条", { topic: ids[3], ts: next(), from: SENDERS[1] });
  const cases: [string, () => Promise<unknown> | void, () => Promise<unknown>][] = [
    ["列议题 (人读, 冷实例)", () => wake(t), human],
    ["列议题 (外接令牌, 冷实例)", () => wake(t), token],
    ["读一个议题 (外接令牌, 冷实例)", () => wake(t), one],
    ["热实例: 议题里来一条后列议题", async () => void (await human(), await say()), human],
    ["热实例: 议题里来一条后读这个议题", async () => void (await one(), await say()), one],
    ["总览 (冷实例, 尾巴整读)", () => wake(t), () => t.store.latest(1000)],
    ["闹钟先读 300 条后总览 (同实例)", async () => void (wake(t), await t.store.latest(300)), () => t.store.latest(1000)],
  ];
  const lines: string[] = [];
  try {
    for (const [name, prep, fn] of cases) {
      await prep();
      const load = dump(t);
      const run = await record(t, fn);
      const res = await mf.dispatchFetch("http://x/", { method: "POST", body: JSON.stringify({ load, run }) });
      const p = (await res.json()) as Per[];
      const read = p.reduce((n, x) => n + x.read, 0);
      const top = [...p].sort((a, b) => b.read - a.read).slice(0, 5).filter((x) => x.read);
      lines.push(`${name}: ${read} 行读, ${p.reduce((n, x) => n + x.written, 0)} 行写, ${p.length} 条语句`, ...top.map((x) => `    ${String(x.read).padStart(5)}  ${x.q.replace(/\s+/g, " ").slice(0, 120)}`));
    }
  } finally {
    await mf.dispose();
  }
  console.log(`== ${topics} 个议题, 每个约 ${per} 条 ==\n${lines.join("\n")}`);
}

await main();
