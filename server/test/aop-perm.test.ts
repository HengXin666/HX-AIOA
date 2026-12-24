import assert from "node:assert/strict";
import { test } from "node:test";
import { dmChannel, selfChannel } from "@hx-aioa/protocol";
import type { ChainAspect } from "../src/aop/run";
import type { Core } from "../src/core";
import { ERR_CTX_KIND, ERR_CTX_PERMS } from "../src/ctx/constants";
import { CTX_GRANT_ROUTES } from "../src/ctx/grants-api";
import { CtxService } from "../src/ctx/service";
import { ctxCanSee, kindPermsOk, ownerSeesRoom, permCheck, permCore, seesRoom } from "../src/perm";
import { ownerFeed } from "../src/room-access";
import { hintRoute } from "../src/rules/engine";
import { OWNER_UID, call, chatCore, memberWho } from "./chat-core";

// #1168 第 3 块: 切点 perm.check (新登记, 同步, 插件只能收紧) 与种类校验经 agent.kinds; 空链行为与改前一字不差
const G1 = "1001";
const A = "u_a";
type Aspects = Record<string, ChainAspect[]>;
const host = (core: Core, a: Aspects) => Object.assign(core, { l2a: { aspects: (p: string) => a[p] ?? [] } });
const ROOM = { kind: "room" as const, channel: G1 };
// 别的账号自己的通知群与别人之间的单聊不给主人看 (#200 #487)
const OTHERS_SELF = selfChannel(A, "share");
const OTHERS_DM = dmChannel(A, "u_b");

function base(a: Aspects = {}) {
  const t = chatCore([A]);
  t.rooms.add(G1, A, "member");
  Object.assign(t.core, { chats: { ...t.core.chats, chat: (ch: string) => ({ channel: ch, updated: 0 }) } });
  host(t.core, a);
  return t;
}

test("perm.check 空链: 结果与 core 一样 (room.see / ctx.see / agent.perms)", () => {
  const { core } = base();
  for (const ch of [G1, OTHERS_SELF, OTHERS_DM]) assert.equal(ownerSeesRoom(core, ch), permCore(core, { uid: OWNER_UID, action: "room.see", channel: ch }).allowed);
  assert.deepEqual([ownerSeesRoom(core, G1), ownerSeesRoom(core, OTHERS_SELF), ownerSeesRoom(core, OTHERS_DM)], [true, false, false]);
  assert.deepEqual([seesRoom(core, A, G1), seesRoom(core, A, "2002")], [true, false], "子号只按成员表");
  assert.equal(ctxCanSee(core, { uid: OWNER_UID, scope: ROOM }, G1), true);
  assert.equal(ctxCanSee(core, { uid: OWNER_UID, scope: ROOM }, "2002"), false, "不在范围里");
  assert.deepEqual([kindPermsOk(core, OWNER_UID, "cloud-poll", ["read", "send"]), kindPermsOk(core, OWNER_UID, "cloud-poll", ["dispatch"]), kindPermsOk(core, OWNER_UID, "local", [])], [true, false, false]);
  const evs = [G1, OTHERS_SELF].map((channel, i) => ({ id: `e${i}`, seq: i + 1, ts: 1, kind: "event", channel, source: { id: "x", name: "x" }, priority: "happening", data: { title: "t", severity: "normal" } })) as never[];
  assert.equal(ownerFeed(core, evs).length, 1, "总览照旧滤掉别的账号的通知群");
});

test("perm.check: 插件能收紧 (拒掉一个群, 拒掉一项权限), 放不开 core 拒的", () => {
  const seen: unknown[] = [];
  const deny: ChainAspect = {
    plugin: "x.lock",
    mode: "around",
    writes: [{ field: "out.allowed", set: true }],
    run: (x: { action: string; channel?: string; perms?: string[] }, next) => {
      const out = (next as () => { allowed: boolean })();
      seen.push(out.allowed);
      if (x.action === "room.see" && x.channel === G1) return { ...out, allowed: false, reason: "锁群" };
      if (x.action === "agent.perms" && x.perms?.includes("send")) return { ...out, allowed: false };
      return out;
    },
  };
  const loosen: ChainAspect = { plugin: "x.open", mode: "around", writes: [{ field: "out.allowed", set: true }], run: () => ({ allowed: true }) };
  const { core } = base({ "perm.check": [deny] });
  assert.equal(ownerSeesRoom(core, G1), false, "插件拒了主人看这个群");
  assert.equal(seesRoom(core, A, G1), false, "子号同样被拒");
  assert.equal(ownerSeesRoom(core, "2002"), true, "别的群不受影响");
  assert.equal(kindPermsOk(core, OWNER_UID, "local", ["read", "send"]), false);
  assert.equal(kindPermsOk(core, OWNER_UID, "local", ["read"]), true);
  assert.equal(ctxCanSee(core, { uid: OWNER_UID, scope: ROOM }, G1), false, "ctx.see 里套的 room.see 一样收紧");
  assert.ok(seen.length > 0, "切面拿到 core 的结果");
  const open = base({ "perm.check": [loosen] }).core;
  assert.equal(ownerSeesRoom(open, OTHERS_SELF), false, "deny-wins: core 不许的切面放不开");
  assert.equal(kindPermsOk(open, OWNER_UID, "cloud-poll", ["dispatch"]), false);
  assert.equal(permCheck(open, { uid: OWNER_UID, action: "room.see", channel: G1 }), true);
});

function issuing(a: Aspects) {
  const t = chatCore([A]);
  const ctx = new CtxService(t.sql, null, () => t.core);
  Object.assign(t.core, { ctx, config: { settings: async () => ({}) } });
  t.rooms.add(G1, A, "member");
  host(t.core, a);
  return (body: Record<string, unknown>) =>
    call(t.core, CTX_GRANT_ROUTES, memberWho(A), "POST", "/api/v1/ctx-grants", { scope: ROOM, perms: ["read", "send"], ...body }).then(
      (r) => ({ status: r.status, error: (r.body as { error?: string }).error }),
      (e: { status: number; message: string }) => ({ status: e.status, error: e.message }),
    );
}

test("颁发: 空链照旧; 种类经 agent.kinds (插件改了凭据就拒), 权限经 perm.check (插件收紧就拒)", async () => {
  const plain = issuing({});
  assert.equal((await plain({ kind: "local", product: "codex" })).status, 200);
  assert.equal((await plain({ kind: "cloud-poll" })).error, ERR_CTX_KIND, "定时巡群拿群密钥, 不颁外接令牌");
  const keyOnly: ChainAspect = {
    plugin: "x.kinds",
    run: async (_x, next) => {
      const out = (await (next as () => Promise<{ kinds: Record<string, object>; featured: unknown }>)()) as { kinds: Record<string, Record<string, unknown>>; featured: unknown };
      return { ...out, kinds: { ...out.kinds, local: { ...out.kinds.local, credential: "key" } } };
    },
  };
  assert.equal((await issuing({ "agent.kinds": [keyOnly] })({ kind: "local", product: "codex" })).error, ERR_CTX_KIND);
  const noSend: ChainAspect = { plugin: "x.nosend", mode: "around", writes: [{ field: "out.allowed", set: true }], run: (x: { action: string; perms?: string[] }, next) => (x.action === "agent.perms" && x.perms?.includes("send") ? { allowed: false } : next()) };
  const lock = issuing({ "perm.check": [noSend] });
  assert.equal((await lock({ kind: "local", product: "codex" })).error, ERR_CTX_PERMS);
  assert.equal((await lock({ kind: "local", product: "codex", perms: ["read"] })).status, 200);
});

test("路由档位 hintRoute: 与改前各处写死的路由一字不差, 每次给新数组", () => {
  assert.deepEqual(hintRoute("quiet", "Agent 接入"), { action: "silent", channels: ["ws"], reason: "Agent 接入" });
  assert.deepEqual(hintRoute("room", "群聊"), { action: "push", channels: ["ws"], reason: "群聊" });
  assert.deepEqual(hintRoute("loud", "插件提醒"), { action: "push", channels: ["ws", "mipush", "wxpusher", "webpush"], reason: "插件提醒" });
  assert.deepEqual(Object.keys(hintRoute("loud", "x")), ["action", "channels", "reason"]);
  const a = hintRoute("loud", "x");
  a.channels.pop();
  assert.equal(hintRoute("loud", "x").channels.length, 4);
});
