import assert from "node:assert/strict";
import { test } from "node:test";
import type { Envelope } from "@hx-aioa/protocol";
import { EventStore } from "../src/store";
import { memSql } from "./sql";

// #1606: 搜索扫群流先问扫过的段, 只读段外缺的那截; 任意写入 (新消息, 覆盖写换新号, 挪进议题, 原地改, 清群) 之后结果与直接读库逐条相同
const MAX = Number.MAX_SAFE_INTEGER;
const GROUPS = ["g1", "g2", "g3"];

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
  const store = new EventStore(sql, (fn) => fn());
  let n = 0;
  const msg = (grp: string, text: string, topic?: number): Envelope =>
    ({ id: `m${++n}`, seq: 0, ts: 1_000 + n, kind: "event", source: { id: "u1", name: "u1" }, priority: "happening", channel: grp, data: { text }, ...(topic ? { topic } : {}) }) as unknown as Envelope;
  const reads = () => read;
  return { store, msg, reads, zero: () => (read = 0) };
}

// 同搜索的一条 lane: 从最新往旧翻, 页从 10 翻倍到 200, 读满 budget 行停
function lane(read: (before: number, limit: number) => Envelope[], budget = 2000): Envelope[] {
  const out: Envelope[] = [];
  let before = MAX;
  let page = 10;
  while (out.length < budget) {
    const want = Math.min(page, budget - out.length);
    const got = read(before, want);
    out.unshift(...got);
    if (got.length < want) break;
    before = got[0]!.seq;
    page = Math.min(page * 2, 200);
  }
  return out;
}

const key = (l: Envelope[]) => l.map((e) => `${e.seq}:${JSON.stringify(e.data)}:${e.topic ?? ""}`);

test("#1606 随机写入后, 段答的每一页与直接读库相同", () => {
  const w = world();
  const live: Envelope[] = [];
  let seed = 7;
  const rnd = (k: number) => ((seed = (seed * 1103515245 + 12345) % 2 ** 31), seed % k);
  for (let i = 0; i < 900; i++) live.push(w.store.put(w.msg(GROUPS[rnd(3)]!, `t${i}`, rnd(10) === 0 ? 5 : undefined)));
  for (let round = 0; round < 40; round++) {
    for (const g of GROUPS) {
      const want = lane((b, l) => w.store.groupBefore(g, b, l, true));
      const got = lane((b, l) => w.store.scanBefore(g, b, l));
      assert.deepEqual(key(got), key(want), `round ${round} ${g}`);
      // 段里任意位置起的一页也相同
      const mid = want[Math.floor(want.length / 2)]?.seq ?? MAX;
      assert.deepEqual(key(w.store.scanBefore(g, mid, 37)), key(w.store.groupBefore(g, mid, 37, true)));
    }
    const op = rnd(6);
    const pick = live[rnd(live.length)]!;
    if (op === 0) for (let i = 0; i < 1 + rnd(8); i++) live.push(w.store.put(w.msg(GROUPS[rnd(3)]!, `new${round}-${i}`)));
    else if (op === 1) live.push(w.store.put({ ...pick, data: { text: `edit${round}` } } as Envelope)); // 覆盖写: 删旧插新, 换新号
    else if (op === 2) live.push(w.store.put({ ...pick, topic: 9 } as Envelope)); // 挪进议题, 群流里没了
    else if (op === 3) w.store.rewrite({ ...pick, data: { text: `inplace${round}` } } as Envelope); // 原地改
    else if (op === 4) live.push(w.store.put({ ...pick, deleted: { at: 5, by: "u1" } } as unknown as Envelope)); // 撤回
    else if (op === 5 && round % 13 === 5) w.store.clearGroup(GROUPS[rnd(3)]!, pick.seq);
  }
});

test("#1606 读行: 第二次扫同一群只读新来的几行, 不到第一次的两成", () => {
  const w = world();
  for (let i = 0; i < 2500; i++) w.store.put(w.msg("g1", `t${i}`));
  w.zero();
  lane((b, l) => w.store.scanBefore("g1", b, l));
  const first = w.reads();
  for (let i = 0; i < 5; i++) w.store.put(w.msg("g1", `new${i}`));
  w.zero();
  const again = lane((b, l) => w.store.scanBefore("g1", b, l));
  const second = w.reads();
  assert.equal(again.length, 2000);
  assert.ok(first >= 2000, `第一次读 ${first}`);
  assert.ok(second <= first * 0.2, `第二次读 ${second} 行, 第一次 ${first} 行`);
  // 直接读库每次都是整段
  w.zero();
  lane((b, l) => w.store.groupBefore("g1", b, l, true));
  assert.ok(w.reads() >= 2000);
});

test("#1794 段外新行多于一页: 读全并进段, 之后搜索只读再新来的几行 (原来每次重读这截)", () => {
  const w = world();
  for (let i = 0; i < 600; i++) w.store.put(w.msg("g1", `t${i}`));
  lane((b, l) => w.store.scanBefore("g1", b, l), 300);
  for (let i = 0; i < 150; i++) w.store.put(w.msg("g1", `gap${i}`));
  w.zero();
  const a = lane((b, l) => w.store.scanBefore("g1", b, l), 300);
  assert.deepEqual(key(a), key(lane((b, l) => w.store.groupBefore("g1", b, l, true), 300)));
  assert.ok(w.reads() <= 150 + 300, `这截读一次: ${w.reads()}`);
  for (let i = 0; i < 3; i++) w.store.put(w.msg("g1", `n${i}`));
  w.zero();
  const b = lane((b2, l) => w.store.scanBefore("g1", b2, l), 300);
  assert.equal(w.reads(), 3, "只读再新来的 3 行");
  assert.deepEqual(key(b), key(lane((b2, l) => w.store.groupBefore("g1", b2, l, true), 300)));
});
