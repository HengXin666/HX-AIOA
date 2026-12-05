import assert from "node:assert/strict";
import { test } from "node:test";
import { QUERY_BEFORE, QUERY_LIMIT, QUERY_UNREAD_AFTER, type Envelope } from "@hx-aioa/protocol";
import { CHAT_ROUTES } from "../src/api-chats";
import { OWNER_UID, call, chatCore, memberWho, ownerWho } from "./chat-core";

const CH = "家里";
const NEWEST = Number.MAX_SAFE_INTEGER;
const page = (limit: number, after?: number) =>
  `/api/v1/chats/${encodeURIComponent(CH)}/messages?${QUERY_BEFORE}=${NEWEST}&${QUERY_LIMIT}=${limit}${after === undefined ? "" : `&${QUERY_UNREAD_AFTER}=${after}`}`;
const msg = (i: number, by: string, extra: Partial<Envelope> = {}) =>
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
    ...extra,
  }) as Envelope;

// 九条, 每第三条是 u_a 自己发的
function setup() {
  const t = chatCore(["u_a"]);
  t.rooms.add(CH, "u_a", "member", 10);
  const sent = Array.from({ length: 9 }, (_, i) => t.store.put(msg(i, i % 3 === 2 ? "u_a" : "u_b")));
  return { ...t, sent };
}
const othersAfter = (list: Envelope[], read: number, me: string) => list.filter((m) => m.seq > read && m.by !== me && !m.deleted).length;

test("最新一页带 unreadAfter: 页前的未读加本页的未读 = 服务端已读位置之后的全部未读 (#408 跟进)", async () => {
  const t = setup();
  const read = t.sent[1]!.seq;
  const r = await call(t.core, CHAT_ROUTES, memberWho("u_a"), "GET", page(3, read));
  assert.equal(r.status, 200);
  const got = r.body.messages as Envelope[];
  assert.deepEqual(
    got.map((m) => m.id),
    ["m6", "m7", "m8"],
  );
  assert.equal(r.body.unreadBefore, 2, "页前 m2..m5, 其中 m2 m5 是自己发的");
  assert.equal((r.body.unreadBefore as number) + othersAfter(got, read, "u_a"), othersAfter(t.sent, read, "u_a"));
});

test("unreadAfter: 自己按看的人算, 撤回的不算, 不带参数不报", async () => {
  const t = setup();
  const owner = await call(t.core, CHAT_ROUTES, ownerWho, "GET", page(2, 0));
  assert.equal(owner.body.unreadBefore, 7, "主人看 m0..m6 都是别人发的");
  t.store.put({
    ...t.sent[0]!,
    seq: 0,
    deleted: { at: 5, seq: t.sent[0]!.seq, mode: "recall" },
  } as Envelope);
  const after = await call(t.core, CHAT_ROUTES, ownerWho, "GET", page(9, 0));
  const got = after.body.messages as Envelope[];
  assert.equal(after.body.unreadBefore, 0);
  assert.equal(othersAfter(got, 0, OWNER_UID), 8, "撤回的 m0 换了新 seq 也不算");
  const tail = await call(t.core, CHAT_ROUTES, ownerWho, "GET", page(1, 0));
  assert.equal(tail.body.unreadBefore, 8, "页前 m1..m8, 撤回的 m0 不算");
  const plain = await call(t.core, CHAT_ROUTES, ownerWho, "GET", page(2));
  assert.equal(plain.body.unreadBefore, undefined);
});
