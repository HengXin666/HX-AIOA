import assert from "node:assert/strict";
import { test } from "node:test";
import { PATH_EVENTS, PATH_EVENT_GROUPS, dmChannel, selfChannel, type Envelope } from "@hx-aioa/protocol";
import { CHAT_ROUTES } from "../src/api-chats";
import { EVENT_ROUTES } from "../src/api-events";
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
