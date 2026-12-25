import assert from "node:assert/strict";
import { test } from "node:test";
import type { Envelope } from "@hx-aioa/protocol";
import { EventStore } from "../src/store";
import { memSql } from "./sql";

// #1553: 群里 before 之前一页 (groupBefore: ctx messages 最新页, 搜索回落逐页扫, 群页翻页, 引用前文) 尾巴里够数就不读库;
// 随机入库, 覆盖换 seq, 发进议题, 原地改, 撤回, 多群交错, 逐次与新开的 store (同一个库, 不带尾巴) 读库结果逐条比对
const SRC = { id: "user:u", name: "u", type: "user" };
const mk = (id: string, ch: string, title: string, topic?: number) => ({ id, seq: 0, ts: 1000, kind: "event", source: SRC, channel: ch, priority: "happening", data: { title }, ...(topic ? { topic } : {}) }) as unknown as Envelope;

function counted() {
  const sql = memSql();
  const n = { rows: 0 };
  const exec = sql.exec.bind(sql);
  (sql as { exec: SqlStorage["exec"] }).exec = ((q: string, ...b: unknown[]) => {
    const cur = exec(q, ...b);
    if (/FROM ev INDEXED BY ev_stream WHERE grp = \?/.test(q) || /UNION ALL/.test(q)) n.rows += exec(q, ...b).toArray().length;
    return cur;
  }) as SqlStorage["exec"];
  return { sql, store: new EventStore(sql, (fn) => fn()), n, plain: () => new EventStore(sql, (fn) => fn()) };
}
const strip = (l: Envelope[]) => l.map((e) => JSON.parse(JSON.stringify(e)) as Envelope);

test("#1553 群页: 尾巴里够数的与读库逐条一致且不读库; 不够数, 没尾巴, 清群后照旧读库", () => {
  const { store, n, plain } = counted();
  let rnd = 7;
  const r = (k: number) => ((rnd = (rnd * 1103515245 + 12345) % 2147483648), rnd % k);
  const chs = ["1001", "1002", "1003"];
  for (let i = 0; i < 60; i++) store.put(mk(`m${i}`, chs[r(3)]!, `消息 ${i}`, r(4) === 0 ? 9 : undefined));
  store.recent(80);
  let served = 0;
  for (let round = 0; round < 300; round++) {
    const op = r(10);
    const id = `m${r(90)}`;
    if (op < 4) store.put(mk(id, chs[r(3)]!, `第 ${round} 版`, r(4) === 0 ? 9 : undefined));
    else if (op === 4) {
      const cur = store.get(id);
      if (cur) store.rewrite({ ...cur, data: { title: `原地 ${round}` } } as Envelope);
    } else if (op === 5) {
      const cur = store.get(id);
      if (cur) store.put({ ...cur, deleted: { at: 2000 + round, by: "u" } } as Envelope);
    }
    const ch = chs[r(3)]!;
    const before = r(3) === 0 ? Number.MAX_SAFE_INTEGER : store.head() + 1 - r(40);
    const limit = 1 + r(25);
    const streamOnly = r(2) === 0;
    n.rows = 0;
    const got = store.groupBefore(ch, before, limit, streamOnly);
    const read = n.rows;
    const want = plain().groupBefore(ch, before, limit, streamOnly);
    assert.deepEqual(strip(got), strip(want), `第 ${round} 轮 ${ch} before ${before} limit ${limit} streamOnly ${streamOnly}`);
    if (read === 0) served++;
  }
  assert.ok(served > 100, `尾巴答了 ${served} 次`);
  // 返回副本: 改了不污染尾巴
  const page = store.groupBefore("1001", Number.MAX_SAFE_INTEGER, 1);
  (page[0]!.data as { title: string }).title = "被改";
  assert.notEqual(store.groupBefore("1001", Number.MAX_SAFE_INTEGER, 1)[0]!.data.title, "被改");
  // 要的比尾巴里这个群有的多: 读库
  n.rows = 0;
  store.groupBefore("1001", Number.MAX_SAFE_INTEGER, 79);
  assert.ok(n.rows > 0);
  // 清群: 尾巴作废, 读库, 结果一致 (空)
  store.clearGroup("1002", store.head() + 1);
  assert.deepEqual(store.groupBefore("1002", Number.MAX_SAFE_INTEGER, 5), []);
});
