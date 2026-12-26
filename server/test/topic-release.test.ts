import assert from "node:assert/strict";
import { test } from "node:test";
import { ctxMention, type CtxGrantTarget, type Principal } from "@hx-aioa/protocol";
import { CTX_GRANT_ROUTES } from "../src/ctx/grants-api";
import { dropTopicGrants } from "../src/ctx/topic-release";
import { ApiFail } from "../src/http";
import { call, memberWho, ownerWho } from "./chat-core";
import { G, STRANGER, setup, topicOf } from "./topic-core";

// #881: 结议题时议题里的 Agent 一起删除或回到群里; 只有接入人与群主; 回到群里同一令牌范围放宽到群, 下一次群里 @ 时同账号新开对话带群场景
const TARGET: CtxGrantTarget = { gateway: "gw", agentId: "a1", accountId: "acc", projectId: "p-old" };
const PEER = "u_peer";
const tick = () => new Promise((r) => setTimeout(r, 20));
const AS_ISSUER = { from: { id: `user:${STRANGER}`, name: "小明", type: "user", by: STRANGER } };

async function world() {
  const t = setup();
  t.rooms.add(G, STRANGER, "member");
  t.rooms.add(G, PEER, "member");
  const sent: { text: string; projectId?: string }[] = [];
  const gateway = { plugin: "test", run: async (x: { text: string; projectId?: string }) => (sent.push(x), { accountId: "acc", projectId: x.projectId ?? `p${sent.length}`, messageId: `m${sent.length}` }) };
  Object.assign(t.core, { l2a: { aspects: (p: string) => (p === "agent.session.send" ? [gateway] : []) } });
  const id = topicOf(await t.api(ownerWho, "POST", `/api/v1/chats/${G}/topics`, { title: "登录页白屏", goal: "修好" })).id;
  // 接入人是子号 STRANGER, 群主是主人
  const r = await t.ctx.store.issue(STRANGER, { kind: "local", name: "助手", scope: { kind: "room", channel: G, topic: id }, perms: ["read", "send"], ttlMs: 86_400_000 });
  const gid = r.grant.id;
  t.ctx.store.update({ ...t.ctx.store.grant(gid)!, target: TARGET, joined: 1 });
  const release = (who: Principal, action: string) =>
    call(t.core, CTX_GRANT_ROUTES, who, "POST", `/api/v1/ctx-grants/${gid}/release`, { action }).catch((e: ApiFail) => ({ status: e.status, body: { error: e.message } }));
  const close = () => t.api(ownerWho, "POST", `/api/v1/chats/${G}/topics/${id}/close`, { conclusion: "修好了" });
  return { t, sent, id, gid, release, close };
}

test("议题进行中也能处理 (#1821 不再被状态拦); 别的成员 403, 接入人与群主可以", async () => {
  const { release } = await world();
  assert.equal((await release(memberWho(PEER), "room")).status, 403, "别的成员不行");
  assert.equal((await release(memberWho(STRANGER), "bogus")).status, 400);
  assert.equal((await release(ownerWho, "room")).status, 200, "群主可以");
});

test("回到群里: 同一令牌, 范围放宽到群, 权限不变, 清掉旧对话, 议题里有系统消息; 下一次群里 @ 同账号新开对话, 带群场景, 不带旧议题", async () => {
  const { t, sent, id, gid, release, close } = await world();
  await close();
  const r = await release(memberWho(STRANGER), "room");
  assert.equal(r.status, 200);
  const g = t.ctx.store.grant(gid)!;
  assert.deepEqual(g.scope, { kind: "room", channel: G }, "范围放宽到群");
  assert.deepEqual(g.perms, ["read", "send"], "权限位不变");
  assert.equal(g.target?.accountId, "acc", "同一网关账号");
  assert.equal(g.target?.projectId, undefined, "旧对话清掉");
  assert.equal(g.released?.topic, id);
  const note = t.store.groupBefore(G, Number.MAX_SAFE_INTEGER, 500).find((e) => e.topic === id && e.kind === "event" && /助手/.test(e.data.title ?? ""));
  assert.ok(note, "议题里有系统消息");
  assert.equal(sent.length, 0, "不 @ 不发任何东西");
  await t.post("@助手 你现在在哪, 负责什么", { mentions: [ctxMention(gid)], ...AS_ISSUER });
  await tick();
  assert.equal(sent.length, 1, "群里 @ 才送达");
  assert.equal(sent[0]!.projectId, undefined, "同账号新开对话");
  assert.match(sent[0]!.text, /你现在接在群「群1001」\(群 id 1001\) 里, 之前所在的议题 #\d+ 已结束/);
  assert.doesNotMatch(sent[0]!.text, /登录页白屏|修好/, "不带旧议题的卡");
  await t.post("@助手 再看下", { mentions: [ctxMention(gid)], ...AS_ISSUER });
  await tick();
  assert.equal(sent[1]!.projectId, "p1", "之后进新开的那个对话");
  assert.doesNotMatch(sent[1]!.text, /之前所在的议题/, "场景只在新开对话时带");
});

test("一起删除: 吊销令牌, 议题里有系统消息", async () => {
  const { t, id, gid, release, close } = await world();
  await close();
  const r = await release(memberWho(STRANGER), "revoke");
  assert.equal(r.status, 200);
  assert.equal(t.ctx.store.grant(gid), null);
  assert.ok(t.store.groupBefore(G, Number.MAX_SAFE_INTEGER, 500).some((e) => e.topic === id && /删除了 助手/.test(e.kind === "event" ? (e.data.title ?? "") : "")));
});

test("切点 agent.topic.release 能拒绝", async () => {
  const { t, release, close } = await world();
  await close();
  const deny = { plugin: "test", run: async () => ({ allow: false, reason: "插件不让" }) };
  Object.assign(t.core, { l2a: { aspects: (p: string) => (p === "agent.topic.release" ? [deny] : []) } });
  const r = await release(ownerWho, "room");
  assert.equal(r.status, 403);
});

test("连带删除: 议题被删 (删群 / 清空) 后范围指着它的令牌被吊销, 群级的不动", async () => {
  const { t, gid } = await world();
  const room = await t.ctx.store.issue(STRANGER, { kind: "local", name: "群助手", scope: { kind: "room", channel: G }, perms: ["read"], ttlMs: 86_400_000 });
  t.chats.topics.dropRoom(G);
  assert.equal(await dropTopicGrants(t.core, G), 1);
  assert.equal(t.ctx.store.grant(gid), null, "议题范围的吊销");
  assert.ok(t.ctx.store.grant(room.grant.id), "群级的不动");
});

// #893: 有 dispatch 的外接令牌以颁发人身份让它调度进议题的 Agent 回群或删除; 只碰颁发人自己接入的
test("外接令牌回收调度的 Agent: 没 dispatch 403, 别人接入的 404, 颁发人的 dispatch 令牌可让它回到群里", async () => {
  const { t, gid, close } = await world();
  await close();
  const { releaseRouteByCtx } = await import("../src/ctx/topic-release");
  const by = (uid: string, perms: string[]) => {
    const url = new URL(`https://aioa.example.com/api/v1/ctx/grants/${gid}/release`);
    const grant = { id: "ctx_disp", name: "调度", uid, kind: "local", scope: { kind: "room", channel: G }, perms, triggers: ["mention"], prefix: "", created: 1, expires: 9e15 };
    const req = new Request(url, { method: "POST", body: JSON.stringify({ action: "room" }), headers: { "Content-Type": "application/json" } });
    return releaseRouteByCtx({ core: t.core, grant, url, params: [gid], req } as never).then((r) => r.status, (e: ApiFail) => e.status);
  };
  assert.equal(await by(STRANGER, ["read"]), 403, "没有 dispatch");
  assert.equal(await by(PEER, ["read", "dispatch"]), 404, "不是它颁发人接入的");
  assert.equal(await by(STRANGER, ["read", "dispatch"]), 200);
  assert.deepEqual(t.ctx.store.grant(gid)!.scope, { kind: "room", channel: G }, "回到群里");
});

// #1821: 删除不看状态: 议题开着能删, 群里待命 (没议题) 的也能删; 回到群里只对接在议题里的
test("议题开着直接删除; 群里待命的能删不能回群", async () => {
  const { t, gid, release } = await world();
  assert.equal((await release(memberWho(STRANGER), "revoke")).status, 200, "议题开着也删");
  assert.equal(t.ctx.store.grant(gid), null);
  const r = await t.ctx.store.issue(STRANGER, { kind: "local", name: "待命", scope: { kind: "room", channel: G }, perms: ["read", "send"], ttlMs: 86_400_000 });
  const drop = (action: string) => call(t.core, CTX_GRANT_ROUTES, memberWho(STRANGER), "POST", `/api/v1/ctx-grants/${r.grant.id}/release`, { action }).catch((e: ApiFail) => ({ status: e.status }));
  assert.equal((await drop("room")).status, 409, "没议题回不了群");
  assert.equal((await drop("revoke")).status, 200, "群里待命的能删");
  assert.equal(t.ctx.store.grant(r.grant.id), null);
});
