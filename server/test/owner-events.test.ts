import assert from "node:assert/strict";
import { test } from "node:test";
import { PATH_EVENTS, PATH_EVENT_GROUPS, dmChannel, parseClientFrame, selfChannel, type Envelope, type Favorite, type SendFrame } from "@hx-aioa/protocol";
import { BUNDLE_ROUTES } from "../src/api-bundle";
import { CHAT_DELETE_ROUTES } from "../src/api-chat-delete";
import { CHAT_META_ROUTES } from "../src/api-chat-meta";
import { CHAT_ROUTES } from "../src/api-chats";
import { EVENT_ROUTES } from "../src/api-events";
import { typingFrom } from "../src/api-presence";
import { chatSend } from "../src/chat-send";
import { PROTO_V1 } from "../src/constants";
import { FILE_ROUTES } from "../src/files/api";
import { MAIL_RULE_ROUTES } from "../src/mail/rules";
import { canWriteTodos } from "../src/plugins/api-todos";
import { RECALL_ROUTES } from "../src/recall";
import type { Attachment } from "../src/sockets";
import { OWNER_UID, call, chatCore, memberWho, ownerWho } from "./chat-core";

// 母号的 /events, /event-groups 与按群读历史只含它的群列表看得到的群 (#476 之后的漏网, 见 #200 #259)
const ROUTES = [...EVENT_ROUTES, ...CHAT_ROUTES];
const SUB = selfChannel("u_sub", "project-approval");
const MINE = selfChannel(OWNER_UID, "project-approval");
const DM = dmChannel("u_sub", "u_other");

function put(t: ReturnType<typeof chatCore>, channel: string, title: string): Envelope {
  return t.store.put({ id: `e_${title}`, seq: 0, ts: 1, kind: "event", source: { id: "sys", name: "sys" }, channel, groupKey: `g:${channel}`, priority: "need_me", data: { title, severity: "normal" } } as Envelope);
}

function seed() {
  const t = chatCore(["u_sub", "u_other"]);
  put(t, "team", "群里的");
  put(t, SUB, "子号的待审批");
  put(t, DM, "别人的单聊");
  put(t, MINE, "母号的待审批");
  put(t, SUB, "子号的分享邀请");
  put(t, "team", "群里的2");
  return t;
}

const channels = (evs: Envelope[]) => evs.map((e) => e.channel);

test("母号 GET /events: 不含别的账号自己的通知群与别人之间的单聊, 自己的通知群照常", async () => {
  const t = seed();
  const r = await call(t.core, ROUTES, ownerWho, "GET", `${PATH_EVENTS}?since=0&limit=50&kind=event`);
  assert.equal(r.status, 200);
  assert.deepEqual(channels(r.body.events as Envelope[]), ["team", MINE, "team"]);
});

test("母号 GET /events 翻页: 跳过看不到的群后仍凑满一页, 不满一页就停的客户端不会提前停", async () => {
  const t = seed();
  const r = await call(t.core, ROUTES, ownerWho, "GET", `${PATH_EVENTS}?since=0&limit=2`);
  assert.deepEqual(channels(r.body.events as Envelope[]), ["team", MINE]);
  const last = (r.body.events as Envelope[]).at(-1)!.seq;
  const r2 = await call(t.core, ROUTES, ownerWho, "GET", `${PATH_EVENTS}?since=${last}&limit=2`);
  assert.deepEqual(channels(r2.body.events as Envelope[]), ["team"]);
});

test("母号 GET /event-groups: 不含别的账号自己的通知群的卡, 自己的照常", async () => {
  const t = seed();
  const r = await call(t.core, ROUTES, ownerWho, "GET", PATH_EVENT_GROUPS);
  const keys = (r.body.groups as { key: string }[]).map((g) => g.key).sort();
  assert.deepEqual(keys, [`g:${MINE}`, "g:team"].sort());
});

test("母号按群读历史与按 seq 取单条: 别的账号自己的通知群 403/404, 自己的照常", async () => {
  const t = seed();
  const enc = encodeURIComponent;
  assert.equal((await call(t.core, ROUTES, ownerWho, "GET", `/api/v1/chats/${enc(SUB)}/messages`)).status, 403);
  assert.equal((await call(t.core, ROUTES, ownerWho, "GET", `/api/v1/chats/${enc(DM)}/messages`)).status, 403);
  assert.equal((await call(t.core, ROUTES, ownerWho, "GET", `/api/v1/chats/${enc(MINE)}/messages`)).status, 200);
  const hidden = t.store.get("e_子号的待审批")!.seq;
  const own = t.store.get("e_母号的待审批")!.seq;
  assert.equal((await call(t.core, ROUTES, ownerWho, "GET", `/api/v1/events/seq/${hidden}`)).status, 404);
  assert.equal((await call(t.core, ROUTES, ownerWho, "GET", `/api/v1/events/seq/${own}`)).status, 200);
});

// 按 seq 拿事件的其余入口 (#485): 合并转发详情, 收藏, 撤回删除, send 帧的转发 / 合并 / 引用, 看不到的一律当不存在
const seqOf = (t: ReturnType<typeof chatCore>, title: string) => t.store.get(`e_${title}`)!.seq;
const ownerAtt = { device: "d", proto: PROTO_V1, role: "client", uid: OWNER_UID } as Attachment;
const frame = (extra: Record<string, unknown>) => parseClientFrame(JSON.stringify({ t: "send", cid: `c${Math.random()}`, body: { kind: "text", text: "看看" }, channel: "team", ...extra })) as SendFrame;

test("母号 GET /events/seq?seqs=: 不返回别的账号通知群与别人单聊的事件, 自己的照常", async () => {
  const t = seed();
  const seqs = ["子号的待审批", "别人的单聊", "母号的待审批", "群里的"].map((x) => seqOf(t, x));
  const r = await call(t.core, BUNDLE_ROUTES, ownerWho, "GET", `/api/v1/events/seq?seqs=${seqs.join(",")}`);
  assert.equal(r.status, 200);
  assert.deepEqual(channels(r.body.events as Envelope[]), ["team", MINE]);
});

test("母号收藏: 看不到的 seq 收藏 404, 早先收藏的也不再列出", async () => {
  const t = seed();
  for (const x of ["子号的待审批", "别人的单聊"]) assert.equal((await call(t.core, ROUTES, ownerWho, "PUT", `/api/v1/favorites/${seqOf(t, x)}`)).status, 404);
  assert.equal((await call(t.core, ROUTES, ownerWho, "PUT", `/api/v1/favorites/${seqOf(t, "群里的")}`)).status, 200);
  t.chats.addFavorite(OWNER_UID, t.store.get("e_别人的单聊")!);
  const r = await call(t.core, ROUTES, ownerWho, "GET", "/api/v1/favorites");
  assert.deepEqual((r.body.favorites as Favorite[]).map((f) => f.seq), [seqOf(t, "群里的")]);
});

test("母号撤回 / 删除看不到的消息: 404, 原消息不动", async () => {
  const t = seed();
  Object.assign(t.core, { files: { track: async () => undefined } });
  const dm = seqOf(t, "别人的单聊");
  await assert.rejects(call(t.core, RECALL_ROUTES, ownerWho, "DELETE", `/api/v1/events/seq/${dm}`), { status: 404 });
  assert.equal(t.store.bySeq(dm)?.deleted, undefined);
  assert.equal((await call(t.core, RECALL_ROUTES, ownerWho, "DELETE", `/api/v1/events/seq/${seqOf(t, "群里的")}`)).status, 200);
});

test("母号 send 帧: 转发 / 合并 / 引用看不到的 seq 当不存在, 全文不落进自己的群", async () => {
  const t = seed();
  const me = t.connect({ uid: OWNER_UID });
  const hidden = [seqOf(t, "别人的单聊"), seqOf(t, "子号的待审批")];
  for (const fwd of hidden) await assert.rejects(chatSend(t.core, me, ownerAtt, frame({ fwd }), null), /不存在/);
  await assert.rejects(chatSend(t.core, me, ownerAtt, frame({ bundle: { from: "x", seqs: hidden } }), null));
  const head = t.store.head();
  await chatSend(t.core, me, ownerAtt, frame({ reply: hidden[0] }), null);
  assert.equal(t.store.since(head, 10)[0]?.reply, undefined);
  await chatSend(t.core, me, ownerAtt, frame({ fwd: seqOf(t, "母号的待审批") }), null);
  assert.equal(t.store.since(head, 10).length, 2);
});

// 写入与读取一致 (#487): 母号对看不到的群 (别人之间的单聊, 子号的通知群) 按不存在处理, 子号照旧
const WRITE_ROUTES = [...CHAT_ROUTES, ...CHAT_META_ROUTES, ...CHAT_DELETE_ROUTES, ...EVENT_ROUTES, ...MAIL_RULE_ROUTES, ...FILE_ROUTES];
const enc = encodeURIComponent;
const status = async (p: Promise<{ status: number }>) => p.then((r) => r.status, (e: { status?: number }) => e.status ?? 0);

test("母号 send 帧发到看不到的群: 当群不存在, 不落库; 自己的群照常", async () => {
  const t = seed();
  const me = t.connect({ uid: OWNER_UID });
  const head = t.store.head();
  for (const channel of [DM, SUB]) await assert.rejects(chatSend(t.core, me, ownerAtt, frame({ channel }), null), /不存在/);
  assert.equal(t.store.since(head, 10).length, 0);
  await chatSend(t.core, me, ownerAtt, frame({ channel: MINE }), null);
  assert.deepEqual(channels(t.store.since(head, 10)), [MINE]);
});

test("母号 send 帧之外的写入口: 看不到的群一律 404 / 403, 数据不动", async () => {
  const t = seed();
  t.chats.replaceChat({ channel: DM, kind: "dm", updated: 1 });
  Object.assign(t.core, { files: { enabled: true, dropGroup: async () => undefined } });
  for (const ch of [DM, SUB]) {
    const at = `/api/v1/chats/${enc(ch)}`;
    assert.equal(await status(call(t.core, WRITE_ROUTES, ownerWho, "POST", "/api/v1/messages", { text: "x", channel: ch })), 404);
    assert.equal(await status(call(t.core, WRITE_ROUTES, ownerWho, "POST", "/api/v1/events", { kind: "event", channel: ch, data: { title: "x", severity: "info" } })), 404);
    assert.equal(await status(call(t.core, WRITE_ROUTES, ownerWho, "PATCH", at, { read: 99, pinned: true })), 403);
    assert.equal(await status(call(t.core, WRITE_ROUTES, ownerWho, "DELETE", `${at}/messages`)), 404);
    assert.equal(await status(call(t.core, WRITE_ROUTES, ownerWho, "POST", `${at}/agents`, { name: "a" })), 404);
    assert.equal(await status(call(t.core, WRITE_ROUTES, ownerWho, "DELETE", at)), 404);
    assert.equal(await status(call(t.core, WRITE_ROUTES, ownerWho, "POST", "/api/v1/files", { name: "a.txt", size: 1, channel: ch })), 404);
    assert.equal(canWriteTodos(t.core, ownerWho, ch), false);
  }
  assert.equal(t.chats.reads.get(OWNER_UID, DM), 0);
  assert.equal(t.store.get("e_别人的单聊")?.deleted, undefined);
  assert.equal(t.chats.chat(DM)?.deleted, undefined);
  assert.equal(canWriteTodos(t.core, ownerWho, "team"), true);
});

test("母号转发邮件到看不到的群: 404, 不落库", async () => {
  const t = seed();
  t.chats.replaceChat({ channel: DM, kind: "dm", updated: 1 });
  const mail = t.store.put({ id: "e_mail", seq: 0, ts: 1, kind: "event", source: { id: "mail:x", name: "x" }, channel: "mail", priority: "worth_reading", data: { title: "信", severity: "info", mail: { from: "a@b.c", vendor: "x" } } } as Envelope);
  const head = t.store.head();
  assert.equal(await status(call(t.core, WRITE_ROUTES, ownerWho, "POST", `/api/v1/mail/${mail.id}/forward`, { channel: DM })), 404);
  assert.equal(t.store.since(head, 10).length, 0);
});

test("母号正在输入: 看不到的群不报", () => {
  const t = seed();
  const typed: string[] = [];
  Object.assign(t.core, { presence: { typed: (ch: string) => typed.push(ch) } });
  for (const ch of [DM, SUB, "team"]) typingFrom(t.core, ownerAtt, ch);
  assert.deepEqual(typed, ["team"]);
});

test("合并转发卡片: 母号做的旧卡片里看不到的消息, 谁展开都不给; 子号做的卡片照旧", async () => {
  const t = seed();
  t.rooms.add("team", "u_sub", "member");
  const hidden = [seqOf(t, "别人的单聊"), seqOf(t, "子号的待审批")];
  const visible = seqOf(t, "群里的");
  const card = (id: string, by: string) =>
    t.store.put({ id, seq: 0, ts: 1, kind: "event", by, source: { id: `user:${by}`, name: by }, channel: "team", priority: "happening", data: { title: "[聊天记录]", severity: "normal", bundle: { from: "x", count: 3, refs: [...hidden, visible], head: [] } } } as Envelope).seq;
  const all = [...hidden, visible].join(",");
  const expand = async (who: typeof ownerWho, via: number) => channels((await call(t.core, BUNDLE_ROUTES, who, "GET", `/api/v1/events/seq?seqs=${all}&via=${via}`)).body.events as Envelope[]);
  const old = card("c_owner", OWNER_UID);
  assert.deepEqual(await expand(memberWho("u_sub"), old), ["team"]);
  assert.deepEqual(await expand(ownerWho, old), ["team"]);
  const subs = card("c_sub", "u_sub");
  assert.equal((await expand(memberWho("u_sub"), subs)).length, 3);
  assert.equal((await expand(ownerWho, subs)).length, 3);
});

test("子号转发母号做的旧合并转发卡片: 新卡片不带出母号看不到的消息", async () => {
  const t = seed();
  t.people.set("u_x", t.people.get("u_other")!);
  t.rooms.add("team", "u_x", "member");
  const hidden = [seqOf(t, "别人的单聊"), seqOf(t, "子号的待审批")];
  const visible = seqOf(t, "群里的");
  const old = t.store.put({ id: "c_old", seq: 0, ts: 1, kind: "event", by: OWNER_UID, source: { id: `user:${OWNER_UID}`, name: "主人" }, channel: "team", priority: "happening", data: { title: "[聊天记录]", severity: "normal", bundle: { from: "x", count: 3, refs: [...hidden, visible], head: [] } } } as Envelope).seq;
  const x = memberWho("u_x");
  const xAtt = { device: "x", proto: PROTO_V1, role: "client", uid: "u_x", member: true } as Attachment;
  const head = t.store.head();
  await chatSend(t.core, t.connect(xAtt), xAtt, frame({ fwd: old }), x);
  const again = t.store.since(head, 10)[0]!;
  assert.equal(again.by, "u_x");
  const r = await call(t.core, BUNDLE_ROUTES, x, "GET", `/api/v1/events/seq?seqs=${[...hidden, visible].join(",")}&via=${again.seq}`);
  assert.deepEqual(channels(r.body.events as Envelope[]), ["team"]);
  assert.deepEqual(again.kind === "event" ? again.data.bundle?.refs : null, [visible]);
});
