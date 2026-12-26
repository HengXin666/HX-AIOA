import assert from "node:assert/strict";
import { test } from "node:test";
import { ctxMention, type Envelope, type Topic } from "@hx-aioa/protocol";
import { migrateStatV2 } from "../src/topic/store";
import { packStat } from "../src/topic/sum";
import { ownerWho } from "./chat-core";
import { G, MIN, T0, setup, topicOf } from "./topic-core";

// #1450: 议题列表的语句数与读行不随消息数增长; 外接令牌的 mine 走汇总表 (src 2); 已有汇总表的库迁移一次补齐

type T = ReturnType<typeof setup>;
type Q = { q: string; rows: number };
const WHO = "COALESCE(json_extract(body, '$.by'), json_extract(body, '$.source.id'))";
const SENDERS = [
  { id: "user:bob", name: "Bob", type: "user", by: "bob" },
  { id: "bot:ci", name: "CI", type: "bot" },
  { id: "user:amy", name: "Amy", type: "user", by: "amy" },
];
const LIST = `/api/v1/chats/${G}/topics`;
const TOKEN_LIST = `/topics?room=${G}`;

// 同 topic-rows-bench 的造数: 每个议题收 3 条, 早期一人发一句, 之后主人与机器人交替, 夹覆盖与 @
async function build(topics: number, per: number) {
  const t = setup();
  const g = await t.grant({ kind: "room", channel: G });
  let ts = T0;
  for (let k = 0; k < topics; k++) {
    const seed = await Promise.all([0, 1, 2].map(() => t.post("起点", { ts: (ts += MIN) })));
    const id = topicOf(await t.api(ownerWho, "POST", LIST, { title: `议题${k}`, anchor: seed[0]!.seq, seqs: seed.map((s) => s.seq) })).id;
    await t.post("早期一句", { topic: id, ts: (ts += MIN), from: SENDERS[2] });
    for (let i = 0; i < per; i++) {
      const from = i % 3 === 0 ? SENDERS[1] : i % 3 === 1 ? SENDERS[0] : undefined;
      const ev = await t.post(`第${i}条`, { topic: id, ts: (ts += MIN), ...(from ? { from } : {}), ...(k % 2 === 0 && i === 1 ? { mentions: [ctxMention(g.id)] } : {}) });
      if (i % 7 === 0) t.store.put({ ...ev, ts: (ts += MIN), data: { ...ev.data, text: `第${i}条 (改)` } } as never);
    }
  }
  return { t, g };
}

// 唤醒只丢内存: 汇总表建没建过要重判
const wake = (t: T) => {
  const ts = t.chats.topics as unknown as { statReady: boolean; per: Map<number, unknown> };
  ts.statReady = false;
  ts.per.clear(); // 待并只在内存 (#1616)
};

async function record(t: T, fn: () => Promise<unknown>): Promise<Q[]> {
  const log: Q[] = [];
  const orig = t.sql.exec.bind(t.sql);
  (t.sql as { exec: unknown }).exec = (q: string, ...b: unknown[]) => {
    const c = orig(q, ...b);
    log.push({ q, rows: c.toArray().length });
    return c;
  };
  try {
    await fn();
  } finally {
    (t.sql as { exec: unknown }).exec = orig;
  }
  return log;
}

/** 原读法逐议题整段扫: count, last, 参与者顺序 (开的人在前, 其余按首条 seq), mention 给了算 mine。 */
function scanTopic(t: T, tp: Topic, mention?: string) {
  const own = t.sql.exec<{ who: string; n: number; last: number; first: number }>(`SELECT ${WHO} AS who, COUNT(*) AS n, MAX(ts) AS last, MIN(seq) AS first FROM ev WHERE topic = ? AND gone IS NULL GROUP BY who`, tp.id).toArray();
  const col = t.sql.exec<{ who: string; first: number }>(`SELECT ${WHO} AS who, MIN(seq) AS first FROM ev WHERE seq IN (SELECT value FROM json_each(?)) AND gone IS NULL GROUP BY who`, JSON.stringify(tp.collected)).toArray();
  const order = [...own, ...col].sort((a, b) => a.first - b.first).map((r) => r.who);
  const people = [tp.by, ...[...new Set(order)].filter((w) => w !== tp.by)];
  const q = mention === undefined ? null : JSON.stringify(mention);
  const hit = (where: string, arg: unknown) => t.sql.exec<{ n: number }>(`SELECT COUNT(*) AS n FROM ev WHERE ${where} AND gone IS NULL AND instr(COALESCE(json_extract(body, '$.mentions'), ''), ?) > 0`, arg, q).one().n > 0;
  const mine = q !== null && (hit("topic = ?", tp.id) || hit("seq IN (SELECT value FROM json_each(?))", JSON.stringify(tp.collected)));
  return { id: tp.id, count: own.reduce((n, r) => n + r.n, 0) + tp.collected.length, last: Math.max(t.chats.topics.get(tp.id)!.last, ...own.map((r) => r.last)), people: people.slice(0, 6), mine };
}

const shape = (tp: Topic) => ({ id: tp.id, count: tp.count, last: tp.last, people: (tp.people ?? []).map((p) => p.id).slice(0, 6), mine: tp.mine === true });

async function lists(t: T, g: Awaited<ReturnType<T["grant"]>>) {
  wake(t);
  const human = await record(t, () => t.api(ownerWho, "GET", LIST));
  wake(t);
  const token = await record(t, () => g.req("GET", TOKEN_LIST));
  return { human, token };
}

test("列表唤醒后第一次: 语句数与每句读出的行数不随消息数变, 不再分组扫 ev; 结果与整段扫一致", async () => {
  const small = await build(4, 6);
  const large = await build(4, 60);
  const a = await lists(small.t, small.g);
  const b = await lists(large.t, large.g);
  for (const k of ["human", "token"] as const) {
    assert.equal(a[k].length, b[k].length, `${k}: 语句数 ${a[k].length} 对 ${b[k].length}`);
    // #1616: 汇总每议题 1 行, 待并不到 8 条, 不随消息数涨
    for (const [i, x] of b[k].entries()) assert.ok(x.rows <= Math.max(a[k][i]!.rows, 4 * 16), `${k}: 第 ${i} 句读 ${x.rows} 行, 少的那份 ${a[k][i]!.rows}`);
    const scans = b[k].filter((x) => /FROM ev\b/.test(x.q) && /GROUP BY/.test(x.q));
    assert.equal(scans.length, 0, `${k}: 不该分组扫 ev: ${scans.map((x) => x.q).join(" ; ")}`);
  }
  for (const { t, g } of [small, large]) {
    const human = ((await t.api(ownerWho, "GET", LIST)).body as { topics: Topic[] }).topics;
    assert.deepEqual(human.map(shape), human.map((tp) => scanTopic(t, tp)).map((x) => ({ ...x, mine: false })), "人读与整段扫一致");
    const token = (await g.req("GET", TOKEN_LIST)).body.topics as Topic[];
    assert.deepEqual(token.map(shape), token.map((tp) => scanTopic(t, tp, ctxMention(g.id))), "外接令牌读与整段扫一致");
    assert.ok(token.some((tp) => tp.mine) && token.some((tp) => !tp.mine), "有的议题 @ 过它, 有的没有");
  }
});

test("mine: 议题里 @ 它为真, 撤回后为假; 只在收进来的消息里 @ 它也为真, 那条撤回后为假", async () => {
  const t = setup();
  const g = await t.grant({ kind: "room", channel: G });
  const me = ctxMention(g.id);
  const mineOf = async (id: number) => ((await g.req("GET", TOKEN_LIST)).body.topics as Topic[]).find((x) => x.id === id)?.mine === true;
  const id = topicOf(await t.api(ownerWho, "POST", LIST, { title: "直接 @" })).id;
  await t.post("先说", { topic: id, ts: T0 });
  assert.equal(await mineOf(id), false, "没 @ 过");
  const at = await t.post("@助手 看下", { topic: id, ts: T0 + MIN, mentions: [me] });
  assert.equal(await mineOf(id), true, "议题里 @ 了它");
  t.store.put({ ...at, deleted: { at: T0 + 2 * MIN, by: "owner" } } as Envelope);
  assert.equal(await mineOf(id), false, "唯一那条撤回");

  const s = await t.post("@助手 群里先问", { ts: T0 + 3 * MIN, mentions: [me] });
  const other = topicOf(await t.api(ownerWho, "POST", LIST, { title: "收进来的 @", anchor: s.seq, seqs: [s.seq] })).id;
  assert.equal(await mineOf(other), true, "收进来的消息 @ 了它");
  t.store.put({ ...t.store.bySeq(s.seq)!, deleted: { at: T0 + 4 * MIN, by: "owner" } } as Envelope);
  assert.equal(await mineOf(other), false, "收进来的那条撤回");
});

const msg = (id: string, topic: number, by: string, ts: number) => ({ id, ts, kind: "message", source: { id: by, name: by, type: "user" }, channel: G, topic, data: { text: id } }) as unknown as Envelope;

test("随机发, 覆盖, 挪议题, 撤回, 带提及: 汇总 (n, first, 议题 last, mine) 与整段扫逐项一致", async () => {
  const t = setup();
  const ids = [1, 2, 3];
  for (const id of ids) t.chats.topics.put({ id, room: G, status: "open", title: `议题${id}`, by: "x", collected: [], last: 0 } as unknown as Topic);
  t.chats.topics.stats(ids);
  const keys = ["ctx:a", "ctx:b"];
  let seed = 7;
  const rnd = (n: number) => ((seed = (seed * 1103515245 + 12345) % 2147483648), seed % n);
  const check = (why: string) => {
    for (const k of [undefined, ...keys]) {
      const got = new Map<number, { rows: string[]; last: number; mine: boolean }>();
      for (const { id, row } of t.chats.topics.stats(ids, k)) {
        const e = got.get(id) ?? got.set(id, { rows: [], last: 0, mine: false }).get(id)!;
        e.rows.push(`${row.who}|${row.n}|${row.first}`);
        e.last = Math.max(e.last, row.last);
        e.mine ||= row.mine === 1;
      }
      for (const id of ids) {
        const own = t.sql.exec<{ who: string; n: number; last: number; first: number }>(`SELECT ${WHO} AS who, COUNT(*) AS n, MAX(ts) AS last, MIN(seq) AS first FROM ev WHERE topic = ? AND gone IS NULL GROUP BY who`, id).toArray();
        const mine = k !== undefined && t.sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM ev WHERE topic = ? AND gone IS NULL AND instr(COALESCE(json_extract(body, '$.mentions'), ''), ?) > 0", id, JSON.stringify(k)).one().n > 0;
        const e = got.get(id) ?? { rows: [], last: 0, mine: false };
        assert.deepEqual([...e.rows].sort(), own.map((r) => `${r.who}|${r.n}|${r.first}`).sort(), `${why}, 议题 ${id}`);
        assert.equal(e.last, own.length ? Math.max(...own.map((r) => r.last)) : 0, `${why}, 议题 ${id} last`);
        assert.equal(e.mine, mine, `${why}, 议题 ${id} mine ${k}`);
      }
    }
  };
  for (let i = 0; i < 300; i++) {
    const id = rnd(4) === 0 && i > 5 ? `m${rnd(i)}` : `m${i}`;
    const ev = { ...msg(id, 1 + rnd(3), ["x", "y", "z"][rnd(3)]!, 1000 + i), ...(rnd(4) === 0 ? { mentions: [["ctx:a", "u1", "ctx:b"][rnd(3)]!] } : {}), ...(rnd(12) === 0 ? { deleted: { at: 1 } } : {}) } as Envelope;
    t.store.put(ev);
    if (i % 20 === 0 || i > 290) check(`第 ${i} 条`);
  }
});

test("迁移: 老库的多行汇总 (缺 src 2, first 悬空) 先补 (#1450) 再打包成每议题一行, 与整段扫一致", async () => {
  const { t, g } = await build(3, 12);
  const topics = () => t.api(ownerWho, "GET", LIST) as Promise<{ body: { topics: Topic[] } }>;
  const token = async () => (await g.req("GET", TOKEN_LIST)).body.topics as Topic[];
  const want = { human: (await topics()).body.topics.map((tp) => scanTopic(t, tp)).map((x) => ({ ...x, mine: false })), token: (await token()).map((tp) => scanTopic(t, tp, ctxMention(g.id))) };
  const got = async () => ({ human: (await topics()).body.topics.map(shape), token: (await token()).map(shape) });
  assert.deepEqual(await got(), want, "迁移前一致");
  // 换回上线前的样子: 多行汇总 topic_stat (发进来的与收进来的), 缺被 @ 的 src 2, Bob 的 first 悬空, 还没有 topic_sum
  t.sql.exec("DROP TABLE topic_sum");
  t.sql.exec("CREATE TABLE topic_stat (topic INTEGER NOT NULL, src INTEGER NOT NULL, who TEXT NOT NULL, name TEXT, type TEXT, n INTEGER NOT NULL, last INTEGER NOT NULL, first INTEGER NOT NULL, PRIMARY KEY (topic, src, who)) WITHOUT ROWID");
  t.sql.exec(`INSERT INTO topic_stat SELECT topic, 0, ${WHO} AS w, json_extract(body, '$.source.name'), json_extract(body, '$.source.type'), COUNT(*), MAX(ts), MIN(seq) FROM ev WHERE topic IS NOT NULL AND gone IS NULL GROUP BY topic, w`);
  t.sql.exec(`INSERT INTO topic_stat SELECT t.id, 1, COALESCE(json_extract(e.body, '$.by'), json_extract(e.body, '$.source.id')) AS w, NULL, NULL, 0, 0, MIN(e.seq) FROM topic t JOIN json_each(t.body, '$.collected') j JOIN ev e ON e.seq = j.value WHERE e.gone IS NULL GROUP BY t.id, w`);
  t.sql.exec("UPDATE topic_stat SET first = 0 WHERE src = 0 AND who = 'bob'");
  migrateStatV2(t.sql);
  packStat(t.sql);
  wake(t);
  assert.deepEqual(await got(), want, "迁移后一致");
  assert.equal(t.sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM pragma_table_info('topic_stat')").one().n, 0, "多行汇总表打包后删掉");
  assert.equal(t.sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM topic_sum").one().n, 3, "每议题一行");
});
