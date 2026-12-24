import assert from "node:assert/strict";
import { test } from "node:test";
import { QUERY_BEFORE, QUERY_LIMIT, QUERY_STREAM, QUERY_UNREAD_AFTER, type Envelope } from "@hx-aioa/protocol";
import { CHAT_ROUTES } from "../src/api-chats";
import { call, chatCore, memberWho } from "./chat-core";

// #1326: 群历史翻页带 stream=1 只回群流 (普通消息, 议题卡), 议题里的消息不读回来; 游标接着翻每条正好一次
const CH = "议题多的群";
const url = (before: number, limit: number, extra = "") =>
  `/api/v1/chats/${encodeURIComponent(CH)}/messages?${QUERY_BEFORE}=${before}&${QUERY_LIMIT}=${limit}${extra}`;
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
    ...(topic === undefined ? {} : { topic }),
  }) as Envelope;

// 6 轮: 每轮群流 3 条 (第 3 条当议题卡, topic 列为空) + 议题里 10 条
function setup() {
  const t = chatCore(["u_a"]);
  t.rooms.add(CH, "u_a", "member", 10);
  const stream: Envelope[] = [];
  let i = 0;
  for (let r = 0; r < 6; r++) {
    for (let k = 0; k < 3; k++) stream.push(t.store.put(msg(i++, "u_b")));
    for (let k = 0; k < 10; k++) t.store.put(msg(i++, "u_b", 100 + r));
  }
  return { ...t, stream };
}

test("stream=1: 一页 limit 条全是群流, 游标接着翻不重不漏, 翻到头为空", async () => {
  const t = setup();
  const seen: string[] = [];
  let before = Number.MAX_SAFE_INTEGER;
  for (;;) {
    const r = await call(t.core, CHAT_ROUTES, memberWho("u_a"), "GET", url(before, 5, `&${QUERY_STREAM}=1`));
    assert.equal(r.status, 200);
    const got = r.body.messages as Envelope[];
    if (!got.length) break;
    assert.ok(got.every((m) => m.topic === undefined), "页里没有议题内消息");
    assert.ok(got.length === 5 || got.length === t.stream.length % 5, "满页或最后一页");
    seen.unshift(...got.map((m) => m.id));
    before = got[0]!.seq;
  }
  assert.deepEqual(seen, t.stream.map((m) => m.id));
});

test("不带 stream 照旧: 议题内消息也在页里", async () => {
  const t = setup();
  const r = await call(t.core, CHAT_ROUTES, memberWho("u_a"), "GET", url(Number.MAX_SAFE_INTEGER, 20));
  const got = r.body.messages as Envelope[];
  assert.equal(got.length, 20);
  assert.ok(got.some((m) => m.topic !== undefined));
});

test("stream=1 带 unreadAfter: 页前未读只数群流", async () => {
  const t = setup();
  const r = await call(t.core, CHAT_ROUTES, memberWho("u_a"), "GET", url(Number.MAX_SAFE_INTEGER, 3, `&${QUERY_STREAM}=1&${QUERY_UNREAD_AFTER}=0`));
  assert.equal((r.body.messages as Envelope[]).length, 3);
  assert.equal(r.body.unreadBefore, t.stream.length - 3);
  const all = await call(t.core, CHAT_ROUTES, memberWho("u_a"), "GET", url(Number.MAX_SAFE_INTEGER, 3, `&${QUERY_UNREAD_AFTER}=0`));
  assert.equal(all.body.unreadBefore, 6 * 13 - 3, "不带 stream 照旧连议题内一起数");
});
