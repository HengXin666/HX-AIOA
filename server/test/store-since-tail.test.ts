import assert from "node:assert/strict";
import { test } from "node:test";
import type { Envelope, Kind } from "@hx-aioa/protocol";
import { EventStore } from "../src/store";
import { memSql } from "./sql";

// #1587: 全部群 seq 之后的增量 (since: 全局流 scan, ?since 补拉, 重连补发) 尾巴盖住游标之后的全部行就从尾巴答, 原地落定从内存挑, 不读库;
// 随机入库, 覆盖换 seq, 多群, 原地改, 撤回, 回合卡原地落定, 少见类型, 逐次与同库新开的 store (没尾巴, 起点在后) 读库结果逐条比对
const SRC = { id: "ctx:g1", name: "A", type: "agent" };
const mk = (id: string, ch: string, title: string, kind: Kind = "event") => ({ id, seq: 0, ts: 1000, kind, source: SRC, channel: ch, priority: "happening", data: { title } }) as unknown as Envelope;
const card = (id: string, ch: string, state: "going" | "done") =>
  ({ id, seq: 0, ts: 1000, kind: "event", source: SRC, channel: ch, dedupeKey: `bridge:${id}`, priority: "happening", data: { title: id, card: { state, parts: [{ type: "text", text: state }] } } }) as unknown as Envelope;

function counted() {
  const sql = memSql();
  const n = { rows: 0 };
  const exec = sql.exec.bind(sql);
  (sql as { exec: SqlStorage["exec"] }).exec = ((q: string, ...b: unknown[]) => {
    const cur = exec(q, ...b);
    if (/FROM ev WHERE seq > \?/.test(q) || /INDEXED BY ev_rev WHERE rev IS NOT NULL AND rev >/.test(q)) n.rows += cur.toArray().length + 1;
    return cur;
  }) as SqlStorage["exec"];
  return { store: new EventStore(sql, (fn) => fn()), n, plain: () => new EventStore(sql, (fn) => fn()) };
}
const strip = (l: Envelope[]) => l.map((e) => JSON.parse(JSON.stringify(e)) as Envelope);

test("#1587 全局增量: 尾巴盖住时与读库逐条一致且不读库; 游标早于尾巴, 没尾巴, 清群后照旧读库", () => {
  const { store, n, plain } = counted();
  let rnd = 11;
  const r = (k: number) => ((rnd = (rnd * 48271) % 2147483647), rnd % k);
  const chs = ["1001", "1002", "1003", "1004"];
  for (let i = 0; i < 40; i++) store.put(mk(`m${i}`, chs[r(4)]!, `消息 ${i}`));
  // 没尾巴: 读库
  n.rows = 0;
  assert.deepEqual(strip(store.since(0, 10)), strip(plain().since(0, 10)));
  assert.ok(n.rows > 0);
  store.recent(60);
  let served = 0;
  let settled = 0;
  const going: [string, string][] = [];
  for (let round = 0; round < 400; round++) {
    const op = r(12);
    const id = `m${r(70)}`;
    const ch = chs[r(4)]!;
    if (op < 4) store.put(mk(id, ch, `第 ${round} 版`, r(8) === 0 ? "report" : "event"));
    else if (op === 4) {
      const cur = store.get(id);
      if (cur) store.rewrite({ ...cur, data: { title: `原地 ${round}` } } as Envelope);
    } else if (op === 5) {
      const cur = store.get(id);
      if (cur) store.put({ ...cur, deleted: { at: 2000 + round, by: "u" } } as Envelope);
    } else if (op === 6) going.push([store.put(card(`c${round}`, ch, "going")).id, ch]);
    else if (op === 7 && going.length) {
      const [cid, cch] = going.splice(r(going.length), 1)[0]!;
      if (store.settleInPlace(card(cid, cch, "done"))) settled++;
    }
    const cursor = Math.max(0, store.head() - r(r(4) === 0 ? 160 : 30));
    const limit = 1 + r(40);
    const kind: Kind | undefined = r(4) === 0 ? (r(2) ? "report" : "event") : undefined;
    n.rows = 0;
    const got = store.since(cursor, limit, kind);
    const read = n.rows;
    const want = plain().since(cursor, limit, kind);
    assert.deepEqual(strip(got), strip(want), `第 ${round} 轮 cursor ${cursor} limit ${limit} kind ${kind}`);
    if (read === 0) served++;
  }
  assert.ok(served > 200 && served < 400, `尾巴答了 ${served} 次`);
  assert.ok(settled > 10, `原地落定 ${settled} 次`);
  // 返回副本: 改了不污染尾巴
  const page = store.since(store.head() - 1, 1);
  (page[0]!.data as { title: string }).title = "被改";
  assert.notEqual(store.since(store.head() - 1, 1)[0]!.data.title, "被改");
  // 游标早于尾巴: 读库
  n.rows = 0;
  assert.deepEqual(strip(store.since(0, 5)), strip(plain().since(0, 5)));
  assert.ok(n.rows > 0);
  // 清群: 尾巴作废, 读库, 结果一致
  store.clearGroup("1002", store.head() + 1);
  n.rows = 0;
  const head = store.head();
  assert.deepEqual(strip(store.since(head - 20, 50)), strip(plain().since(head - 20, 50)));
  assert.ok(n.rows > 0);
});
