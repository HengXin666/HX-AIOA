import assert from "node:assert/strict";
import { test } from "node:test";
import { QUERY_BEFORE, QUERY_LIMIT, QUERY_STREAM, QUERY_UNREAD_AFTER, type Envelope } from "@hx-aioa/protocol";
import { CHAT_ROUTES } from "../src/api-chats";
import { call, chatCore, memberWho } from "./chat-core";

// 群流翻页 (#17869): 议题多的群向上翻, stream=1 时页里只有群流 (议题卡在, 议题内消息不在), 一页 limit 条, 游标接着翻不重不漏;
// 查询钉在 ev_stream 部分索引上 (INDEXED BY), 索引用不上时 SQLite 直接报错, 所以这里跑通即走了索引
const CH = "议题多的群";
const NEWEST = Number.MAX_SAFE_INTEGER;
const url = (before: number, limit: number, extra = "") => `/api/v1/chats/${encodeURIComponent(CH)}/messages?${QUERY_BEFORE}=${before}&${QUERY_LIMIT}=${limit}${extra}`;
const msg = (i: number, by: string, topic?: number) =>
  ({
    id: `m${i}`,
    seq: 0,
    ts: i,
    kind: "event",
    source: { id: `user:${by}`, name: by },
    channel: CH,
    by,
    priority: "happening",
    data: { title: `第${i}条`, severity: "normal" },
    ...(topic ? { topic } : {}),
  }) as Envelope;

// 每 6 条里 1 条在群流, 5 条发进议题 7: 30 条里群流 5 条
function setup() {
  const t = chatCore(["u_a"]);
  t.rooms.add(CH, "u_a", "member", 10);
  const sent = Array.from({ length: 30 }, (_, i) => t.store.put(msg(i, "u_b", i % 6 ? 7 : undefined)));
  return { ...t, sent, stream: sent.filter((m) => m.topic === undefined) };
}

test("stream=1: 页里只有群流, 满 limit 条; 用这页最早一条当游标接着翻, 不重不漏到头", async () => {
  const t = setup();
  const seen: number[] = [];
  let before = NEWEST;
  for (let i = 0; i < 5; i++) {
    const r = await call(t.core, CHAT_ROUTES, memberWho("u_a"), "GET", url(before, 2, `&${QUERY_STREAM}=1`));
    const page = r.body.messages as Envelope[];
    assert.ok(page.every((m) => m.topic === undefined), "页里没有议题内消息");
    seen.unshift(...page.map((m) => m.seq));
    if (page.length < 2) break;
    before = page[0]!.seq;
  }
  assert.deepEqual(seen, t.stream.map((m) => m.seq), "群流每条正好一次, 按 seq 升序");
});

test("不带 stream: 照旧含议题内消息 (Agent 统计与历史同步要全量)", async () => {
  const t = setup();
  const r = await call(t.core, CHAT_ROUTES, memberWho("u_a"), "GET", url(NEWEST, 6));
  assert.equal((r.body.messages as Envelope[]).filter((m) => m.topic !== undefined).length, 5);
});

test("stream=1 的 unreadBefore 只数群流, 与本页一起正好是群流未读", async () => {
  const t = setup();
  const r = await call(t.core, CHAT_ROUTES, memberWho("u_a"), "GET", url(NEWEST, 2, `&${QUERY_STREAM}=1&${QUERY_UNREAD_AFTER}=0`));
  assert.equal((r.body.unreadBefore as number) + (r.body.messages as Envelope[]).length, t.stream.length);
});
