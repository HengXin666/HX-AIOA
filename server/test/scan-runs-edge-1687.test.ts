import assert from "node:assert/strict";
import { test } from "node:test";
import type { Envelope } from "@hx-aioa/protocol";
import { EventStore } from "../src/store";
import type { RunSnap, RunsEdge } from "../src/store-runs";
import { memSql } from "./sql";

// #1687: 搜索扫过的群流段跨冷唤醒 (换实例) 保留; 任意写入 (在内存的段上, 或冷实例还没接段时) 之后, 冷实例每页与直接读库逐条相同, 读行只剩新来的几行
const MAX = Number.MAX_SAFE_INTEGER;
const GROUPS = ["g1", "g2", "g3"];

// 假的 Cache API: 存 JSON 串, 每次取出来是新对象; 每次存取让出一下, 队列与同步写入交错
function fakeEdge(): RunsEdge & { size(): number } {
  const kv = new Map<string, string>();
  const tick = () => new Promise<void>((r) => setImmediate(r));
  return {
    gen: async () => (await tick(), kv.has("gen") ? (JSON.parse(kv.get("gen")!) as { gen: string }).gen : null),
    setGen: async (gen) => void (kv.set("gen", JSON.stringify({ gen })), await tick()),
    get: async (room) => (await tick(), kv.has(room) ? (JSON.parse(kv.get(room)!) as RunSnap) : null),
    put: async (room, snap) => void (kv.set(room, JSON.stringify(snap)), await tick()),
    drop: async (room) => void (kv.delete(room), await tick()),
    size: () => kv.size - (kv.has("gen") ? 1 : 0),
  };
}

function world() {
  const sql = memSql();
  let read = 0;
  const raw = sql.exec.bind(sql);
  Object.assign(sql, {
    exec: (q: string, ...b: unknown[]) => {
      const cur = raw(q, ...b);
      if (/^\s*SELECT seq, body FROM ev/i.test(q)) read += cur.toArray().length;
      return cur;
    },
  });
  const edge = fakeEdge();
  const open = (withEdge = true) => new EventStore(sql, (fn) => fn(), null, withEdge ? edge : null);
  let n = 0;
  const msg = (grp: string, text: string, topic?: number): Envelope =>
    ({ id: `m${++n}`, seq: 0, ts: 1_000 + n, kind: "event", source: { id: "u1", name: "u1" }, priority: "happening", channel: grp, data: { text }, ...(topic ? { topic } : {}) }) as unknown as Envelope;
  return { sql, edge, open, msg, take: () => ((r) => ((read = 0), r))(read) };
}

// 同搜索的一条 lane (search.ts newest): 从最新往旧翻, 页从 10 翻倍到 200, 读满 budget 行停; 每页先经切点 core 的接段
async function lane(s: EventStore, g: string, budget = 2000): Promise<Envelope[]> {
  const out: Envelope[] = [];
  let before = MAX;
  let page = 10;
  while (out.length < budget) {
    const want = Math.min(page, budget - out.length);
    await s.warmRuns(g);
    const got = s.scanBefore(g, before, want);
    out.unshift(...got);
    if (got.length < want) break;
    before = got[0]!.seq;
    page = Math.min(page * 2, 200);
  }
  return out;
}

function truth(w: ReturnType<typeof world>, g: string, budget = 2000): Envelope[] {
  const ref = w.open(false);
  const out: Envelope[] = [];
  let before = MAX;
  let page = 10;
  while (out.length < budget) {
    const want = Math.min(page, budget - out.length);
    const got = ref.groupBefore(g, before, want, true);
    out.unshift(...got);
    if (got.length < want) break;
    before = got[0]!.seq;
    page = Math.min(page * 2, 200);
  }
  return out;
}

const key = (l: Envelope[]) => l.map((e) => `${e.seq}:${JSON.stringify(e.data)}:${e.topic ?? ""}:${e.deleted ? 1 : 0}`);

test("#1687 随机写入并反复换实例, 冷实例接段后每页与读库相同", async () => {
  const w = world();
  let s = w.open();
  const live: Envelope[] = [];
  let seed = 11;
  const rnd = (k: number) => ((seed = (seed * 1103515245 + 12345) % 2 ** 31), (seed >>> 16) % k); // 取高位: 低位周期太短
  for (let i = 0; i < 1200; i++) live.push(s.put(w.msg(GROUPS[rnd(3)]!, `t${i}`, rnd(10) === 0 ? 5 : undefined)));
  let edits = 0;
  for (let round = 0; round < 60; round++) {
    // 换实例 = DO 回收后再唤醒; 一半在搜之前先写 (段不在内存, 走边缘改写)
    if (rnd(2)) (await s.runsIdle(), (s = w.open()));
    const writeFirst = rnd(2) === 0;
    const write = () => {
      for (let k = 0; k < 1 + rnd(3); k++) {
        const op = rnd(8);
        const pick = live[rnd(live.length)]!;
        edits++;
        if (op <= 1) live.push(s.put(w.msg(GROUPS[rnd(3)]!, `new${round}-${k}`)));
        else if (op === 2) live.push(s.put({ ...pick, data: { text: `edit${round}` } } as Envelope)); // 覆盖写: 删旧插新
        else if (op === 3) live.push(s.put({ ...pick, topic: 9 } as Envelope)); // 挪进议题
        else if (op === 4) s.rewrite({ ...pick, data: { text: `inplace${round}` } } as Envelope); // 原地改
        else if (op === 5) live.push(s.put({ ...pick, deleted: { at: 5, by: "u1" } } as unknown as Envelope)); // 撤回
        else live.push(s.put(w.msg(GROUPS[rnd(3)]!, `more${round}-${k}`, rnd(2) ? 5 : undefined)));
      }
      if (round % 9 === 4) s.clearGroup(GROUPS[rnd(3)]!, live[rnd(live.length)]!.seq); // 清群: 作废那个群
      if (round % 7 === 3) s.pruneTombstones(10); // 清墓碑: 换代
    };
    if (writeFirst) write();
    for (const g of GROUPS) assert.deepEqual(key(await lane(s, g)), key(truth(w, g)), `round ${round} ${g}`);
    if (!writeFirst) write();
  }
  assert.ok(edits > 60);
  assert.ok(w.edge.size() > 0, "段存进了边缘");
});

test("#1687 读行: 冷实例搜同一群只读新来的几行; 没有边缘时照旧从头扫", async () => {
  const w = world();
  const a = w.open();
  for (let i = 0; i < 2500; i++) a.put(w.msg("g1", `t${i}`));
  w.take();
  await lane(a, "g1");
  const first = w.take();
  await a.runsIdle();
  for (let i = 0; i < 5; i++) a.put(w.msg("g1", `new${i}`));

  const old = w.open(false); // 改前: 冷实例没有边缘的段
  await lane(old, "g1");
  const before = w.take();
  const cold = w.open();
  const got = await lane(cold, "g1");
  const after = w.take();
  assert.deepEqual(key(got), key(truth(w, "g1")));
  w.take();
  console.log(`冷实例扫 g1 (2,000 行预算): 第一次 ${first} 行; 换实例后改前 ${before} 行, 改后 ${after} 行`);
  assert.equal(first, 2000);
  assert.equal(before, 2000);
  assert.ok(after <= 5, `只读新来的 5 行: ${after}`);

  // 冷实例还没接段时有人改了段里的一行: 接上的是改过的
  await cold.runsIdle();
  const b = w.open();
  const mid = got[1000]!;
  b.rewrite({ ...mid, data: { text: "改过" } } as Envelope);
  const c = w.open();
  await b.runsIdle();
  const again = await lane(c, "g1");
  assert.equal(w.take(), 0, "接上的段已含改过的那行, 不读库");
  assert.deepEqual(key(again), key(truth(w, "g1")));
  assert.equal(JSON.stringify(again.find((e) => e.seq === mid.seq)!.data), JSON.stringify({ text: "改过" }));
});
