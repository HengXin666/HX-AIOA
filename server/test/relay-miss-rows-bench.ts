import { ctxMention } from "@hx-aioa/protocol";
import { EvStore } from "../src/store-ev";
import type { LastEdge, LastSnap } from "../src/ctx/bridge-last";
import { CtxStore } from "../src/ctx/store";
import { ownerWho } from "./chat-core";
import { G, MIN, OTHER, T0, setup, topicOf } from "./topic-core";

// 读副本回落 miss_dirty 的主 Hub 读行 (#1741): 造线上同形的数据, 按副本作废后回落的顺序打四类读, 记每类每次读了几行。
// 读行按语句返回的行数记 (逐条 seq, 按页读 ev 与读的行相同; json_each 取最近一回合读约 2 行返 1 行, 改前改后同口径)
// 用法: pnpm -C server exec tsx test/relay-miss-rows-bench.ts [--json]
type Log = { q: string; n: number }[];

function meter(sql: SqlStorage) {
  const log: Log = [];
  const orig = sql.exec.bind(sql);
  (sql as { exec: unknown }).exec = (q: string, ...b: unknown[]) => {
    const cur = orig(q, ...(b as SqlStorageValue[]));
    const rows = cur.toArray();
    log.push({ q, n: rows.length });
    return { toArray: () => rows, one: () => cur.one(), rowsWritten: cur.rowsWritten, raw: () => rows.map((r) => Object.values(r)) } as never;
  };
  return { log, take: () => log.splice(0).reduce((s, x) => s + (/^\s*(select|with)/i.test(x.q) || /\breturning\b/i.test(x.q) ? x.n : 0), 0) };
}

async function scenario() {
  const t = setup();
  // 业务代码只经 EvStore 调 (同 Hub): 写读都走门面, 才看得到门面上的记忆
  const ev = new EvStore(t.store, () => undefined);
  Object.assign(t.core, { store: ev });
  (t.core.pipeline as unknown as { store: EvStore }).store = ev;
  const g = await t.grant({ kind: "room", channel: G });
  let ts = T0;
  // 群 G 300 条, 其中 5 条 @ 了这把令牌 (触发), 另 4 个群各一条触发; 之后别的群 400 条把全局尾巴占满 (线上安静的群不在尾巴里)
  for (let i = 0; i < 300; i++) await t.post(`群消息${i}`, { ts: (ts += MIN), ...(i % 60 === 0 ? { mentions: [ctxMention(g.id)] } : {}) });
  const topic = topicOf(await t.api(ownerWho, "POST", `/api/v1/chats/${G}/topics`, { title: "议题", goal: "目标" })).id;
  for (let i = 0; i < 40; i++) await t.post(`议题消息${i}`, { ts: (ts += MIN), topic });
  const seqs = (await ev.groupBefore(G, Number.MAX_SAFE_INTEGER, 300, true)).filter((e) => e.kind === "event").map((e) => e.seq);
  for (const [k, room] of [G, OTHER, "r3", "r4", "r5"].entries()) t.ctx.store.noteCause(g.id, room, { seq: seqs[k * 50]!, hop: 0 });
  for (let i = 0; i < 400; i++) await t.post(`别的群${i}`, { ts: (ts += MIN), channel: OTHER });
  // 桥接: 同一颁发人 90 把令牌各有一行最近一回合 (线上 bridges 冷读约 180 行 / 次)
  const gids = Array.from({ length: 90 }, (_, i) => `gb${i}`);
  gids.forEach((gid, i) => t.ctx.store.bridge({ gid, seq: 10 + i, room: G, gateway: "gw", mid: `m${i}`, state: "replied", reason: "", at: ts - 3 * MIN, done: ts - 2 * MIN, turn: "", live: "" } as never));
  return { t, ev, g, topic, gids, now: () => (ts += MIN) };
}

// 冷唤醒的桥接: 新实例 (内存全空) 先装边缘底, 再按 Hub 构造拉回叠层 (warmBridge → memReset), 然后打一次 bridges 的批量取
async function bridgesCold(sql: SqlStorage, gids: string[], edge: LastEdge, take: () => number): Promise<number> {
  const s = new CtxStore(sql);
  await s.lb.warm(edge);
  s.memReset();
  take();
  s.bridgeLatestMany(gids);
  return take();
}

function memEdge(): LastEdge {
  let snap: LastSnap | null = null;
  return { get: async () => snap, put: async (s) => void (snap = s), drop: async () => void (snap = null) };
}

async function main() {
  const { t, g, topic, gids, now } = await scenario();
  const m = meter(t.sql);
  const out: Record<string, number[]> = { "topics/:n": [], messages: [], bridges: [], topics: [] };
  // 先各读一次 (副本 miss_new, 热起内存), 之后每轮: 一条新消息 (作废副本) → 副本回落再读 (miss_dirty)
  await g.req("GET", `/topics/${topic}`), await g.req("GET", `/messages?room=${G}`), await g.req("GET", `/topics?room=${G}`);
  m.take();
  for (let round = 0; round < 5; round++) {
    await t.post(`议题新消息${round}`, { ts: now(), topic });
    m.take();
    await g.req("GET", `/topics/${topic}`);
    out["topics/:n"]!.push(m.take());
    await t.post(`群新消息${round}`, { ts: now() });
    m.take();
    await g.req("GET", `/messages?room=${G}`);
    out.messages!.push(m.take());
    await g.req("GET", `/topics?room=${G}`);
    out.topics!.push(m.take());
  }
  // 桥接: 热实例存一份底, 之后 5 次冷唤醒各打一次
  const edge = memEdge();
  const hot = new CtxStore(t.sql);
  await hot.lb.warm(edge);
  hot.bridgeLatestMany(gids);
  await hot.lb.idle();
  for (let i = 0; i < 5; i++) out.bridges!.push(await bridgesCold(t.sql, gids, edge, () => m.take()));
  const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
  const res = Object.fromEntries(Object.entries(out).map(([k, xs]) => [k, { perRead: avg(xs), runs: xs }]));
  if (process.argv.includes("--json")) console.log(JSON.stringify(res));
  else for (const [k, v] of Object.entries(res)) console.log(`${k.padEnd(10)} 每次回落 ${v.perRead.toFixed(1)} 行  (${v.runs.join(", ")})`);
}

void main();
