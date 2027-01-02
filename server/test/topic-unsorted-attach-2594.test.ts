import assert from "node:assert/strict";
import { test } from "node:test";
import { UNSORTED_ATTACH_ERR, unsortedAttachCore, unsortedAttachNote, type CtxGrant, type TopicList } from "@hx-aioa/protocol";
import { UNSORTED_ATTACH_ROUTES } from "../src/converge/attach";
import { ApiFail } from "../src/http";
import { call, memberWho, ownerWho } from "./chat-core";
import { G, OTHER, STRANGER, T0, setup, topicOf } from "./topic-core";

// #2594: 未归类一行挂到议题; core 只放行仍在未归类的令牌, 本群进行中的议题, 派活人或群主; 接口挂上后令牌范围进议题, 未归类少一条, 议题里记一句
const HOUR = 3_600_000;
const TARGET = { gateway: "gw1", agentId: "codex" };
const g = (over: Partial<CtxGrant> = {}): CtxGrant =>
  ({ id: "g1", name: "Codex 修登录", uid: "u_owner", kind: "local", scope: { kind: "room", channel: G }, perms: ["read"], triggers: ["mention"], prefix: "x", created: T0, expires: T0 + HOUR, target: TARGET, ...over }) as CtxGrant;
const OPEN = { room: G, status: "open" };
const base = { grant: g(), topic: OPEN, issuer: true, owner: false, now: T0 };

test("core: 仍在未归类, 本群进行中的议题, 派活人或群主才放行", () => {
  assert.deepEqual(unsortedAttachCore(base), {});
  assert.deepEqual(unsortedAttachCore({ ...base, issuer: false, owner: true }), {});
  assert.equal(unsortedAttachCore({ ...base, issuer: false }).deny, UNSORTED_ATTACH_ERR.who);
  for (const over of [{ scope: { kind: "room", channel: G, topic: 7 } }, { expires: T0 }, { shadowOf: "g0" }, { target: undefined }] as Partial<CtxGrant>[])
    assert.equal(unsortedAttachCore({ ...base, grant: g(over) }).deny, UNSORTED_ATTACH_ERR.gone, JSON.stringify(over));
  assert.equal(unsortedAttachCore({ ...base, topic: undefined }).deny, UNSORTED_ATTACH_ERR.topic);
  assert.equal(unsortedAttachCore({ ...base, topic: { room: OTHER, status: "open" } }).deny, UNSORTED_ATTACH_ERR.topic);
  assert.equal(unsortedAttachCore({ ...base, topic: { room: G, status: "done" } }).deny, UNSORTED_ATTACH_ERR.closed);
  assert.equal(unsortedAttachNote("主人", "Codex"), "主人 把 Codex 从未归类挂到了本议题");
});

test("接口: 挂上后令牌范围进议题, 未归类不再列它, 议题里记一句; 再挂一次 409", async () => {
  const t = setup();
  const now = Date.now();
  const { grant } = await t.ctx.store.issue("u_owner", { kind: "local", name: "整群派活", scope: { kind: "room", channel: G }, perms: ["read", "send"], ttlMs: 86_400_000, target: TARGET }, now);
  const topic = topicOf(await t.api(ownerWho, "POST", `/api/v1/chats/${G}/topics`, { title: "修登录" })).id;
  const before = (await t.api(ownerWho, "GET", `/api/v1/chats/${G}/topics`)).body as unknown as TopicList;
  assert.deepEqual(before.unsorted?.map((x) => x.gid), [grant.id]);
  const attach = (who: typeof ownerWho, body: unknown) => call(t.core, UNSORTED_ATTACH_ROUTES, who, "POST", `/api/v1/ctx-grants/${grant.id}/attach`, body);
  const r = await attach(ownerWho, { topic });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(r.body, { gid: grant.id, topic });
  assert.deepEqual(t.ctx.store.grant(grant.id)?.scope, { kind: "room", channel: G, topic });
  const after = (await t.api(ownerWho, "GET", `/api/v1/chats/${G}/topics`)).body as unknown as TopicList;
  assert.equal(after.unsorted, undefined, "未归类空了不带字段");
  const page = (await t.api(ownerWho, "GET", `/api/v1/chats/${G}/topics/${topic}`)).body as { messages?: { data?: { text?: string } }[] };
  assert.ok(JSON.stringify(page).includes("从未归类挂到了本议题"), "议题里记了一句");
  await assert.rejects(attach(ownerWho, { topic }), (e: ApiFail) => e.status === 409 && e.message === UNSORTED_ATTACH_ERR.gone);
});

test("接口: 议题在别的群 / 已结 / 不是派活人也不是群主 / topic 不合法都拒, 令牌原样留在未归类", async () => {
  const t = setup();
  const { grant } = await t.ctx.store.issue("u_owner", { kind: "local", name: "整群派活", scope: { kind: "room", channel: G }, perms: ["read"], ttlMs: 86_400_000, target: TARGET });
  const other = topicOf(await t.api(ownerWho, "POST", `/api/v1/chats/${OTHER}/topics`, { title: "别的群" })).id;
  const closed = topicOf(await t.api(ownerWho, "POST", `/api/v1/chats/${G}/topics`, { title: "结了" })).id;
  await t.api(ownerWho, "POST", `/api/v1/chats/${G}/topics/${closed}/close`, { conclusion: "好了" });
  const open = topicOf(await t.api(ownerWho, "POST", `/api/v1/chats/${G}/topics`, { title: "进行中" })).id;
  const attach = (who: typeof ownerWho, body: unknown) => call(t.core, UNSORTED_ATTACH_ROUTES, who, "POST", `/api/v1/ctx-grants/${grant.id}/attach`, body);
  await assert.rejects(attach(ownerWho, { topic: other }), (e: ApiFail) => e.status === 409 && e.message === UNSORTED_ATTACH_ERR.topic);
  await assert.rejects(attach(ownerWho, { topic: 999_999 }), (e: ApiFail) => e.status === 409 && e.message === UNSORTED_ATTACH_ERR.topic);
  assert.notEqual(t.chats.topics.get(closed)?.status, "open", "议题已结");
  await assert.rejects(attach(ownerWho, { topic: closed }), (e: ApiFail) => e.status === 409 && e.message === UNSORTED_ATTACH_ERR.closed);
  await assert.rejects(attach(ownerWho, { topic: "1" }), (e: ApiFail) => e.status === 400);
  await assert.rejects(attach(memberWho(STRANGER), { topic: open }), (e: ApiFail) => e.status === 403 || (e.status === 409 && e.message === UNSORTED_ATTACH_ERR.who));
  assert.deepEqual(t.ctx.store.grant(grant.id)?.scope, { kind: "room", channel: G });
});
