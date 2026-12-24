import assert from "node:assert/strict";
import { test } from "node:test";
import { E2E_MEMBERS_MAX, type CtxScope, type RoomMember, type UserPublic } from "@hx-aioa/protocol";
import { CtxService } from "../src/ctx/service";
import { handleCtx } from "../src/ctx/route";
import { E2eRooms } from "../src/ctx/e2e-room";
import { LegacyUseStore } from "../src/legacy-use";
import { Registry } from "../src/registry";
import { BASE, OWNER_UID, chatCore } from "./chat-core";

// #1295: 测试群里造一次性测试成员与测试员登录, 账号与群一起删; 只进本令牌建的测试群
const REAL = "100008";
const ROOMS = "/api/v1/ctx/e2e-rooms";

async function setup() {
  const t = chatCore();
  const ctx = new CtxService(t.sql, null, () => t.core);
  const gone: string[] = [];
  const registry = new Registry(t.sql, (id) => void gone.push(id));
  const timers = new Map<string, number>();
  const fakeTimers = { set: async (n: string, due: number) => void timers.set(n, due), clear: async (n: string) => void timers.delete(n) };
  const e2e = new E2eRooms(t.sql, fakeTimers as never);
  const dropped: string[] = [];
  e2e.people = {
    create: async (name, display) => {
      const u = { id: name, name, display, role: "member", status: "active" } as UserPublic;
      t.people.set(name, u as never);
      return u;
    },
    issue: async (u) => ({ access: `a_${u.id}`, refresh: `r_${u.id}`, expiresIn: 900, session: "s" }) as never,
    drop: async (uid) => void (dropped.push(uid), t.people.delete(uid)),
  };
  const legacy = new LegacyUseStore(t.sql);
  Object.assign(t.chats, { legacy });
  Object.assign(t.core, {
    ctx,
    registry,
    e2e,
    config: { settings: async () => ({}) },
    plugins: { list: () => [] },
    files: { dropGroup: async () => {} },
    l2a: { aspects: () => [], publish: () => {} },
  });
  Object.assign(t.core.presence, { frame: () => ({ listening: [] }) });
  t.core.pipeline.onSaved = (ev) => ctx.onSaved(ev);
  t.chats.patchChat(REAL, { title: "真实群" });
  const issue = (perms: string[] = ["read", "send"]) => ctx.store.issue(OWNER_UID, { kind: "local", name: "测试", scope: { kind: "room", channel: REAL } as CtxScope, perms: perms as never, ttlMs: 86_400_000 });
  const g = await issue();
  const call = async (method: string, path: string, body?: unknown, token = g.token) => {
    const url = new URL(`${BASE}${path}`);
    const res = await handleCtx(t.core, new Request(url, { method, headers: { Authorization: `Bearer ${token}` }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) }), url);
    const text = await res.text();
    return { status: res.status, body: (text.startsWith("{") ? JSON.parse(text) : null) as Record<string, any> };
  };
  return { ...t, ctx, registry, e2e, timers, legacy, gone, issue, call, dropped };
}

test("造测试成员: 按顺序进群, 名字可指定, 超上限 429, 测试员是管理员拿一对令牌", async () => {
  const t = await setup();
  const ch = (await t.call("POST", ROOMS, { ttl: 300 })).body.channel as string;
  const add = await t.call("POST", `${ROOMS}/${ch}/members`, { count: 3, names: ["甲", "乙"] });
  assert.equal(add.status, 200);
  assert.deepEqual(add.body.members.map((m: { display: string }) => m.display), ["甲", "乙", "测试成员 03"]);
  const order = t.rooms.members(ch).map((m) => m.member);
  assert.deepEqual(order, add.body.members.map((m: RoomMember) => m.id), "进群时间按给的顺序");
  assert.equal((await t.call("POST", `${ROOMS}/${ch}/members`, { count: E2E_MEMBERS_MAX })).status, 429);
  const s = await t.call("POST", `${ROOMS}/${ch}/session`);
  assert.equal(s.status, 200);
  assert.equal(s.body.refresh, `r_${s.body.user.id}`);
  assert.equal(t.rooms.member(ch, s.body.user.id)?.role, "admin");
  const again = await t.call("POST", `${ROOMS}/${ch}/session`);
  assert.equal(again.body.user.id, s.body.user.id, "同一个测试员再登录不另建账号");
  assert.equal((await t.call("POST", `${ROOMS}/${REAL}/members`, { count: 1 })).status, 404, "真实群进不去");
});

test("删测试群: 测试账号一起删, 剩 0 个", async () => {
  const t = await setup();
  const ch = (await t.call("POST", ROOMS, { ttl: 300 })).body.channel as string;
  await t.call("POST", `${ROOMS}/${ch}/members`, { count: 2 });
  await t.call("POST", `${ROOMS}/${ch}/session`);
  const drop = await t.call("DELETE", `${ROOMS}/${ch}`);
  assert.equal(drop.status, 200);
  assert.equal(drop.body.usersLeft, 0);
  assert.equal(t.dropped.length, 3);
  assert.deepEqual(t.e2e.users(ch), []);
});
