import assert from "node:assert/strict";
import { test } from "node:test";
import { PATH_EVENTS, PATH_EVENT_GROUPS, dmChannel, parseClientFrame, selfChannel, type Envelope, type Favorite, type SendFrame } from "@hx-aioa/protocol";
import { BUNDLE_ROUTES } from "../src/api-bundle";
import { CHAT_ROUTES } from "../src/api-chats";
import { EVENT_ROUTES } from "../src/api-events";
import { chatSend } from "../src/chat-send";
import { PROTO_V1 } from "../src/constants";
import { RECALL_ROUTES } from "../src/recall";
import type { Attachment } from "../src/sockets";
import { OWNER_UID, call, chatCore, ownerWho } from "./chat-core";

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
