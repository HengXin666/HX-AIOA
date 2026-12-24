import assert from "node:assert/strict";
import { test } from "node:test";
import { hmac } from "../src/auth";
import { BRIDGE_SCHED, TIMER_BRIDGE, fireBridge, watchBridge, type BridgeWatch } from "../src/cloud-agent/bridge-watch";
import { normalizeMessage } from "../src/cloud-agent/render";
import { WatchStore, rearm } from "../src/cloud-agent/watch";
import { handleCloudAgentHook, resetDeliveries } from "../src/cloud-agent/webhook";
import { memSql } from "./sql";
import { meterWrites } from "./write-meter";

// #1350: 桥接回合的回调不再画插件通知群卡也不排跟进; 盯梢行只改排程 (next, poll, tries) 不写库, 闹钟没变不重设
const subtle = crypto.subtle as SubtleCrypto & { timingSafeEqual?: (a: ArrayBufferView, b: ArrayBufferView) => boolean };
subtle.timingSafeEqual ??= (a, b) => Buffer.compare(Buffer.from(a.buffer, a.byteOffset, a.byteLength), Buffer.from(b.buffer, b.byteOffset, b.byteLength)) === 0;
const SECRET = "whsec";
const OWNER = "u1";

async function signed(body: unknown, delivery: string): Promise<Request> {
  const raw = JSON.stringify(body);
  const ts = Math.floor(Date.now() / 1000);
  const sig = "sha256=" + (await hmac(SECRET, `${ts}.${raw}`));
  return new Request("https://aioa.example.com/api/v1/cloud-agent/hook/gw", { method: "POST", headers: { "X-Webhook-Id": "wh", "X-Webhook-Timestamp": String(ts), "X-Webhook-Signature": sig, "X-Webhook-Delivery": delivery }, body: raw });
}

function hookKit(bridged: boolean) {
  resetDeliveries();
  const posted: unknown[] = [];
  const armed: number[] = [];
  const finished: unknown[][] = [];
  const sent = { gateway: "gw", message_id: "m1", agent_id: "a1", agent_name: null, account_id: "acc", project_id: "p1", text: "转发", at: Date.now() - 1000, status: "running", done_at: null, error: null, reply_id: null };
  const svc = {
    uid: OWNER,
    hookSecrets: async () => ({ hookId: "wh", secrets: [SECRET] }),
    claimDelivery: () => "claimed",
    finishDelivery: () => undefined,
    releaseDelivery: () => undefined,
    sentOf: (_g: string, id: string) => (id === "m1" ? sent : undefined),
    runs: () => [],
    finishRun: (...a: unknown[]) => void finished.push(a),
    markHook: () => undefined,
    messages: async () => [normalizeMessage({ id: "m1", role: "user", text: "转发", createdAt: 1 }), normalizeMessage({ id: "r1", role: "assistant", text: "做完了", createdAt: 2 })],
  };
  const hub = { ownerOf: () => OWNER, of: () => svc, arm: async (now: number) => void armed.push(now), bridges: null, ctx: null };
  // 桥接这一行已在盯梢 (首段已开张), 回调只叫醒盯梢; 这里没有盯梢表, 直接算接住
  const row = { gid: "g1", seq: 9, room: "r1", gateway: "gw", mid: "m1", state: "watching", reason: "", at: 1, done: 1 };
  const core = {
    l2a: { on: () => true, get: () => hub },
    users: { ownerId: () => OWNER },
    chats: { chat: () => null, patchChat: () => undefined },
    store: { byDedupe: () => null },
    pipeline: { fromInput: async (input: unknown) => void posted.push(input) },
    sockets: { toUser: () => undefined },
    ctx: { store: { bridgeByMid: (_g: string, mid: string) => (bridged && mid === "m1" ? row : null) }, stream: { ask: () => undefined } },
  };
  const body = { id: "evt", type: "message.completed", createdAt: 1, botId: "a1", accountId: "acc", projectId: "p1", messageId: "r1", replyTo: "m1", status: "done" };
  return { core, body, posted, armed, finished };
}

test("桥接回合的回调: 不写插件通知群的卡, 不排 cloud-agent:follow 跟进, 只把发送记成落定", async () => {
  const t = hookKit(true);
  assert.equal((await handleCloudAgentHook(t.core as never, await signed(t.body, "d1"), "gw")).status, 200);
  assert.deepEqual(t.posted, [], "群里已有回合卡, 通知群不再画一张");
  assert.deepEqual(t.armed, [], "不排跟进闹钟");
  assert.equal(t.finished.length, 1);
  assert.deepEqual(t.finished[0]!.slice(0, 3), ["gw", "m1", "done"]);
});

test("对照: 不是桥接的发送照旧画通知群卡并排跟进", async () => {
  const t = hookKit(false);
  assert.equal((await handleCloudAgentHook(t.core as never, await signed(t.body, "d1"), "gw")).status, 200);
  assert.equal(t.posted.length, 1);
  assert.equal(t.armed.length, 1);
});

test("盯梢: K 轮没有新回复的轮询, 第一轮之后盯梢表一行不写, 闹钟只在到期时刻变时重设; 休眠后旧 next 当已到期", async () => {
  const sql = memSql();
  const store = new WatchStore<BridgeWatch>(sql, "p_w", BRIDGE_SCHED);
  const sets: [string, number][] = [];
  const core = { ctx: { bridgeLive: () => true, bridgeMore: async () => true, bridgeDoing: async () => true, bridgeEnd: async () => undefined } };
  const pctx = { core: () => core, timers: { set: async (k: string, at: number) => void sets.push([k, at]), clear: async () => undefined } } as never;
  const msgs = [normalizeMessage({ id: "m1", role: "user", text: "转发", createdAt: 1 }), normalizeMessage({ id: "r1", role: "assistant", text: "首段", createdAt: 2 })];
  const svc = { messages: async () => msgs };
  const t0 = 1_800_000_000_000;
  await watchBridge(store, pctx, { uid: OWNER, gateway: "gw", mid: "m1", agentId: "a1", cur: "r1", seen: t0 }, t0);
  const w = meterWrites(sql);
  let at = store.list()[0]!.next;
  await fireBridge(() => svc as never, store, pctx, at);
  const first = w.total();
  const K = 8;
  for (let i = 0; i < K; i++) {
    at = store.list()[0]!.next;
    await fireBridge(() => svc as never, store, pctx, at);
  }
  assert.equal(w.total() - first, 0, `第一轮之后 ${K} 轮一行不写 (按表 ${JSON.stringify(w.by)})`);
  assert.ok(store.list()[0]!.next > at, "内存里排到了下一轮");
  // 最早到期没变时 rearm 不再碰定时表
  const before = sets.length;
  await rearm(store, pctx, TIMER_BRIDGE, t0);
  await rearm(store, pctx, TIMER_BRIDGE, t0);
  assert.equal(sets.length, before, "最早到期没变, 不重设闹钟");
  // 休眠: 新实例读库, 那行的 next 是旧的, 闹钟到点就当已到期
  const cold = new WatchStore<BridgeWatch>(sql, "p_w", BRIDGE_SCHED);
  assert.ok(cold.list()[0]!.next <= store.list()[0]!.next);
  assert.equal(sets.at(-1)?.[0], TIMER_BRIDGE);
});
