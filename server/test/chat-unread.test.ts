import assert from "node:assert/strict";
import { test } from "node:test";
import { QUERY_BEFORE, QUERY_LIMIT, QUERY_UNREAD_AFTER, UNREAD_COUNT_MAX, type ChatMeta, type Envelope } from "@hx-aioa/protocol";
import { CHAT_META_ROUTES } from "../src/api-chat-meta";
import { CHAT_ROUTES } from "../src/api-chats";
import { syncChat } from "../src/chat-sync";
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

// 服务端未读基线 (#529): GET /chats 与 chat_sync 每群带 unread / mention / unreadAt, 按收到的人算
const list = (t: ReturnType<typeof setup>, who: Parameters<typeof call>[2], etag?: string) => call(t.core, CHAT_META_ROUTES, who, "GET", "/api/v1/chats", undefined, etag ? { "if-none-match": etag } : {});
const row = (r: Awaited<ReturnType<typeof list>>) => (r.body.chats as ChatMeta[]).find((c) => c.channel === CH);

test("GET /chats: 每群带本人的未读基线与 head, 自己发的与撤回的不算, 读到最新不带", async () => {
  const t = setup();
  const read = t.sent[1]!.seq;
  await call(t.core, CHAT_META_ROUTES, memberWho("u_a"), "PATCH", `/api/v1/chats/${encodeURIComponent(CH)}`, { read });
  const a = await list(t, memberWho("u_a"));
  assert.equal(a.status, 200);
  assert.equal(row(a)?.unread, othersAfter(t.sent, read, "u_a"), "m3 m4 m6 m7, 自己发的 m2 m5 m8 不算");
  assert.equal(row(a)?.unreadAt, t.sent[3]!.seq);
  assert.equal(row(a)?.mention, undefined);
  assert.equal(a.body.head, t.store.head());
  await call(t.core, CHAT_META_ROUTES, ownerWho, "PATCH", `/api/v1/chats/${encodeURIComponent(CH)}`, { title: "家里" });
  const owner = await list(t, ownerWho);
  assert.equal(row(owner)?.unread, 9, "主人没读过, 九条都是别人发的");
  await call(t.core, CHAT_META_ROUTES, memberWho("u_a"), "PATCH", `/api/v1/chats/${encodeURIComponent(CH)}`, { read: t.store.head() });
  const done = await list(t, memberWho("u_a"));
  assert.equal(row(done)?.unread, undefined);
  assert.equal(row(done)?.unreadAt, undefined);
});

test("GET /chats: @我 与 @所有人算 mention, @别人不算; 超过 1000 条封顶且不带 unreadAt", async () => {
  const t = setup();
  await call(t.core, CHAT_META_ROUTES, memberWho("u_a"), "PATCH", `/api/v1/chats/${encodeURIComponent(CH)}`, { read: t.store.head() });
  t.store.put(msg(20, "u_b", { mentions: ["u_c"] }));
  assert.equal(row(await list(t, memberWho("u_a")))?.mention, undefined);
  t.store.put(msg(21, "u_b", { mentions: ["all"] }));
  assert.equal(row(await list(t, memberWho("u_a")))?.mention, true);
  const u = chatCore(["u_a"]);
  u.rooms.add(CH, "u_a", "member", 10);
  u.store.put(msg(0, "u_b", { mentions: ["u_a"] }));
  for (let i = 1; i <= UNREAD_COUNT_MAX + 5; i++) u.store.put(msg(i, "u_b"));
  const big = (await call(u.core, CHAT_META_ROUTES, memberWho("u_a"), "GET", "/api/v1/chats")).body.chats as ChatMeta[];
  const g = big.find((c) => c.channel === CH)!;
  assert.equal(g.unread, UNREAD_COUNT_MAX);
  assert.equal(g.unreadAt, undefined, "封顶了不是准数");
  assert.equal(g.mention, undefined, "只看最新的 1000 条未读");
});

test("GET /chats: ETag 含 head, 有新消息才重算, 没变 304", async () => {
  const t = setup();
  const first = await list(t, memberWho("u_a"));
  assert.equal((await list(t, memberWho("u_a"), first.etag!)).status, 304);
  t.store.put(msg(30, "u_b"));
  const next = await list(t, memberWho("u_a"), first.etag!);
  assert.equal(next.status, 200);
  assert.equal(row(next)?.unread, (row(first)?.unread ?? 0) + 1);
});

test("未读只数群流, 走 ev_stream 索引, 最多读 cap 行", () => {
  const t = setup();
  t.store.put(msg(40, "u_b", { topic: 7 } as Partial<Envelope>));
  assert.equal(t.store.unreadSum(CH, 0, "u_a", UNREAD_COUNT_MAX).n, 6, "议题里的不算");
  const plan = t.sql.exec<{ detail: string }>("EXPLAIN QUERY PLAN SELECT seq FROM ev INDEXED BY ev_stream WHERE grp = ?1 AND seq > ?2 AND topic IS NULL AND gone IS NULL ORDER BY seq DESC LIMIT 5", CH, 0).toArray().map((r) => r.detail).join(" ");
  assert.match(plan, /ev_stream/);
  assert.doesNotMatch(plan, /TEMP B-TREE/, "按索引倒序, 不排序");
});

test("chat_sync: 同步发出, 不带未读基线 (端上以 GET /chats 为基线, 之后按 ev 帧增量)", () => {
  const t = setup();
  const ws = t.connect({ uid: "u_a", member: true });
  syncChat(t.core, CH);
  const f = ws.frames.find((x) => x.t === "chat_sync") as { chat?: ChatMeta } | undefined;
  assert.ok(f?.chat, "不等存储, 当拍就发");
  assert.equal(f.chat.unread, undefined);
  assert.equal(f.chat.mention, undefined);
});

test("未读基线记在内存只数增量: 新消息加上, 撤回已数过的那条整群重数", async () => {
  const t = setup();
  const before = row(await list(t, memberWho("u_a")))?.unread ?? 0;
  const late = t.store.put(msg(50, "u_b"));
  assert.equal(row(await list(t, memberWho("u_a")))?.unread, before + 1);
  t.store.put({ ...t.sent[0]!, seq: 0, deleted: { at: 9, seq: t.sent[0]!.seq, mode: "recall" } } as Envelope);
  assert.equal(row(await list(t, memberWho("u_a")))?.unread, before, "m0 撤回, 墓碑在增量里, 整群重数");
  assert.equal(t.store.unreadSum(CH, 0, "u_a", UNREAD_COUNT_MAX, late.seq).stale, true);
});

test("未读基线增量: 覆盖 put 换了新号 (回合卡落定, 改消息) 不重复数, 整群重数", async () => {
  const t = setup();
  const before = row(await list(t, memberWho("u_a")))?.unread ?? 0;
  const old = t.sent[0]!;
  t.store.put({ ...old, seq: 0, data: { title: "改过的第0条", severity: "normal" } } as Envelope);
  assert.equal(row(await list(t, memberWho("u_a")))?.unread, before, "旧号没了新号进来, 还是同一条");
  t.store.put(msg(60, "u_b"));
  assert.equal(row(await list(t, memberWho("u_a")))?.unread, before + 1);
});
