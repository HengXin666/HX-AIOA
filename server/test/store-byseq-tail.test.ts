import assert from "node:assert/strict";
import { test } from "node:test";
import type { Envelope } from "@hx-aioa/protocol";
import { EventStore } from "../src/store";
import { memSql } from "./sql";

// #1546: 按 seq 单查先看内存尾巴。回调一回合 (转发, 回合卡, 回执, 补充) 同一条 @ 与回合卡要按 seq 查十几到二十几次 (线上 POST cloud-agent/hook 每小时 849 到 2,214 行 `ev WHERE seq = ?`);
// 尾巴跟着每处写 ev 走, 落在尾巴里的不再读库, 结果与读库一致 (覆盖换 seq, 原地改, 撤回, 清群, 尾巴之前的照旧读库)
const CH = "1001";
const SRC = { id: "user:u", name: "u", type: "user" };
const mk = (id: string, title: string, extra: Partial<Envelope> = {}) => ({ id, seq: 0, ts: 1000, kind: "event", source: SRC, channel: CH, priority: "happening", data: { title }, ...extra }) as unknown as Envelope;

function counted() {
  const sql = memSql();
  const n = { bySeq: 0 };
  const exec = sql.exec.bind(sql);
  (sql as { exec: SqlStorage["exec"] }).exec = ((q: string, ...b: unknown[]) => {
    if (/FROM ev WHERE seq = \?/.test(q)) n.bySeq += exec(q, ...b).toArray().length;
    return exec(q, ...b);
  }) as SqlStorage["exec"];
  return { store: new EventStore(sql, (fn) => fn()), n };
}

test("按 seq 单查: 尾巴里的不读库, 结果与读库一致; 尾巴之前与没装尾巴照旧读库", () => {
  const { store, n } = counted();
  const seqs: number[] = [];
  for (let i = 0; i < 40; i++) seqs.push(store.put(mk(`m${i}`, `消息 ${i}`)).seq);
  // 没装尾巴: 读库
  n.bySeq = 0;
  assert.equal(store.bySeq(seqs[5]!)?.data?.title, "消息 5");
  assert.equal(n.bySeq, 1);
  store.recent(20);
  n.bySeq = 0;
  // 尾巴里的 20 条按 seq 各查 20 次: 改前 400 行, 改后 0 行
  for (let k = 0; k < 20; k++) for (const s of seqs.slice(20)) assert.equal(store.bySeq(s)?.id, `m${seqs.indexOf(s)}`);
  assert.equal(n.bySeq, 0);
  // 尾巴之前: 读库
  assert.equal(store.bySeq(seqs[3]!)?.data?.title, "消息 3");
  assert.equal(n.bySeq, 1);
  // 不存在的 seq (超过最大) 与覆盖后旧 seq: 都是 null, 不读库
  n.bySeq = 0;
  assert.equal(store.bySeq(seqs[39]! + 100), null);
  const moved = store.put(mk("m30", "消息 30 改"));
  assert.equal(store.bySeq(seqs[30]!), null);
  assert.equal(store.bySeq(moved.seq)?.data?.title, "消息 30 改");
  // 原地改 (表情等): seq 不变, 查到新版
  const cur = store.bySeq(seqs[25]!)!;
  assert.ok(store.rewrite({ ...cur, data: { title: "消息 25 原地改" } } as Envelope));
  assert.equal(store.bySeq(seqs[25]!)?.data?.title, "消息 25 原地改");
  // 撤回 (put 带 deleted): 与读库一致
  const del = store.put({ ...store.bySeq(seqs[26]!)!, deleted: { at: 2000, by: "u" } } as Envelope);
  assert.ok(store.bySeq(del.seq)?.deleted);
  assert.equal(n.bySeq, 0);
  // 返回的是副本: 调用方改了不污染尾巴
  (store.bySeq(seqs[27]!)!.data as { title: string }).title = "被改";
  assert.equal(store.bySeq(seqs[27]!)?.data?.title, "消息 27");
  // 清群: 尾巴作废, 回库里读 (查不到)
  store.clearGroup(CH, moved.seq + 1);
  n.bySeq = 0;
  assert.equal(store.bySeq(seqs[28]!), null);
  assert.equal(n.bySeq, 0, "库里也没这行 (读 0 行)");
});
