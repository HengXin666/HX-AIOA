import assert from "node:assert/strict";
import { test } from "node:test";
import { E2E_ROOM_PREFIX, E2E_TTL_MAX_S, type CtxScope } from "@hx-aioa/protocol";
import { CtxService } from "../src/ctx/service";
import { handleCtx } from "../src/ctx/route";
import { E2eRooms, TIMER_E2E_PREFIX } from "../src/ctx/e2e-room";
import { runTimer } from "../src/timer-jobs";
import { LegacyUseStore } from "../src/legacy-use";
import { Registry } from "../src/registry";
import { BASE, OWNER_UID, chatCore } from "./chat-core";

// #1195: 外接令牌自助建一次性测试群与限时群密钥; 密钥只进测试群, 数量有上限, 删群或到期清干净, 真实群进不去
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
  return { ...t, ctx, registry, e2e, timers, legacy, gone, issue, call };
}

test("建测试群, 颁的密钥只进这个群且与群同时过期, 每群最多 2 把, 每把令牌同时 1 个群", async () => {
  const t = await setup();
  const made = await t.call("POST", ROOMS, { ttl: 120 });
  assert.equal(made.status, 200);
  const ch = made.body.channel as string;
  assert.ok(ch.startsWith(E2E_ROOM_PREFIX));
  assert.equal(t.timers.get(TIMER_E2E_PREFIX + ch), made.body.expires);
  assert.equal((await t.call("POST", ROOMS, {})).status, 409, "同一把令牌第二个群拒收");
  assert.equal((await t.call("POST", ROOMS, { ttl: E2E_TTL_MAX_S + 1 })).status, 400);
  const k1 = await t.call("POST", `${ROOMS}/${ch}/keys`, {});
  assert.equal(k1.status, 200);
  const info = t.registry.key(k1.body.keyId)!;
  assert.deepEqual(info.channels, [ch]);
  assert.equal(info.expires, made.body.expires);
  assert.equal((await t.call("POST", `${ROOMS}/${ch}/keys`, {})).status, 200);
  assert.equal((await t.call("POST", `${ROOMS}/${ch}/keys`, {})).status, 429, "第 3 把拒收");
  const said = await t.call("POST", `${ROOMS}/${ch}/messages`, { text: `@${k1.body.name} 叫醒` });
  assert.equal(said.status, 200);
  assert.deepEqual(t.store.bySeq(said.body.seq)?.mentions, [`agent:${k1.body.keyId}`]);
  assert.equal(t.store.bySeq(said.body.seq)?.source.id, `user:${OWNER_UID}`, "以颁发人身份说, watch / next 当人叫醒");
  const view = await t.call("GET", `${ROOMS}/${ch}`);
  assert.equal(view.body.keys.length, 2);
  assert.equal(view.body.messages, 1);
});

test("真实群与别人的测试群一律 404; 没有 send 权限不能建", async () => {
  const t = await setup();
  for (const [m, p] of [["GET", `${ROOMS}/${REAL}`], ["POST", `${ROOMS}/${REAL}/keys`], ["POST", `${ROOMS}/${REAL}/messages`], ["DELETE", `${ROOMS}/${REAL}`]] as const) {
    assert.equal((await t.call(m, p, m === "POST" ? { text: "x" } : undefined)).status, 404, `${m} ${p}`);
  }
  assert.equal(t.chats.chat(REAL)?.agents, undefined, "真实群没多出 Agent");
  const ch = (await t.call("POST", ROOMS, {})).body.channel as string;
  const other = await t.issue();
  assert.equal((await t.call("POST", `${ROOMS}/${ch}/keys`, {}, other.token)).status, 404);
  assert.equal((await t.call("DELETE", `${ROOMS}/${ch}`, undefined, other.token)).status, 404);
  const ro = await t.issue(["read"]);
  assert.equal((await t.call("POST", ROOMS, {}, ro.token)).status, 403);
});

test("删 key 走 registry 断流; 删群后 key, Agent, 消息, 计量行与闹钟都清掉", async () => {
  const t = await setup();
  const ch = (await t.call("POST", ROOMS, {})).body.channel as string;
  const k1 = (await t.call("POST", `${ROOMS}/${ch}/keys`, {})).body;
  const k2 = (await t.call("POST", `${ROOMS}/${ch}/keys`, {})).body;
  t.legacy.hit(k2.keyId, "next", { channel: ch });
  t.legacy.hit(k1.keyId, "next", { channel: ch });
  t.legacy.hit("k_old", "next", { channel: `${E2E_ROOM_PREFIX}gone` });
  t.legacy.hit("k_real", "next", { channel: REAL });
  await t.call("POST", `${ROOMS}/${ch}/messages`, { text: "一" });
  const del = await t.call("DELETE", `${ROOMS}/${ch}/keys/${k1.keyId}`);
  assert.equal(del.body.keysLeft, 1);
  assert.deepEqual(t.gone, [k1.keyId]);
  const out = await t.call("DELETE", `${ROOMS}/${ch}`);
  assert.equal(out.status, 200);
  assert.deepEqual([out.body.keysLeft, out.body.agentsLeft, out.body.messagesLeft], [0, 0, 0]);
  assert.ok(out.body.deleted >= 1);
  assert.deepEqual(t.legacy.list().map((u) => u.keyId), ["k_real"], "测试密钥 (含先删的与以前的) 的计量清掉, 真实 key 的不动");
  assert.equal(t.e2e.list().length, 0);
  assert.equal(t.timers.size, 0);
  assert.equal((await t.call("GET", `${ROOMS}/${ch}`)).status, 404);
  assert.equal((await t.call("POST", ROOMS, {})).status, 200, "清掉后能再建");
});

test("到期: 闹钟删群; key 过期后认不出", async () => {
  const t = await setup();
  const ch = (await t.call("POST", ROOMS, {})).body.channel as string;
  const k = (await t.call("POST", `${ROOMS}/${ch}/keys`, {})).body;
  await runTimer(t.core, TIMER_E2E_PREFIX + ch);
  assert.equal(t.registry.key(k.keyId), null);
  assert.equal(t.e2e.list().length, 0);
  assert.equal(t.chats.chat(ch)?.agents?.length ?? 0, 0);
});
