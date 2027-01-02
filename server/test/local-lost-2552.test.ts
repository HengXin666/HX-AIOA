import assert from "node:assert/strict";
import { test } from "node:test";
import { AGENT_LOCAL_GUARD, SETTING_LOCAL_LOST_AFTER, localFailCounts, localLine, localLostAfterOf, localLostOf, localPickBlock, localPickCore, localSwapCore, type CtxGrant, type CtxIdleRound, type CtxLocalAgent } from "@hx-aioa/protocol";
import { Config } from "../src/config";
import { IDLE_LOG_KEY, idleRound } from "../src/ctx/idle-run";
import { listenTag } from "../src/ctx/listen";
import { dispatchPickLocal, localPool } from "../src/ctx/local-pool";
import { localBeat, touchBeat } from "../src/ctx/local-status";

// #2552 本地 Agent 失联判定接心跳超时 (补 L4 #2430, 第二批 #2498 遗留): 心跳取 listen 长连的 ping / 连上 / 状态上报最近一次;
// 阈值 ctx.local.lost.after 没配是影子 (只记静默多久), 配了超时的不进派活候选, 行上显示失联, 影子换人记 lost 归 timeout 落送达簿

const NOW = 100 * 3_600_000;
const MIN = 60_000;
const clock = (at: number) => `T${at}`;
const row = (over: Partial<CtxLocalAgent>): CtxLocalAgent => ({ id: "x", name: "x", kind: "local", online: true, guard: AGENT_LOCAL_GUARD, inbox: 0, line: "在听", can: true, ...over });

test("协议: 阈值没配 / 不合法是影子不判失联; 配了且心跳超时才算失联, 没心跳记录的判不了", () => {
  for (const v of [undefined, null, 0, -5, 1.5, "600000"]) assert.equal(localLostAfterOf(v), undefined, `${String(v)} 不算配了`);
  assert.equal(localLostAfterOf(600_000), 600_000);
  assert.equal(localLostOf(NOW - 20 * MIN, NOW, undefined), false, "影子: 静默再久也不判");
  assert.equal(localLostOf(NOW - 20 * MIN, NOW, 10 * MIN), true);
  assert.equal(localLostOf(NOW - 5 * MIN, NOW, 10 * MIN), false);
  assert.equal(localLostOf(undefined, NOW, 10 * MIN), false, "没心跳记录不判");
});

test("协议: 失联压过工作中与阻塞的状态句; 选人判据先挡失联, 失联的不进 localPickCore", () => {
  assert.equal(localLine({ working: { phase: "写测试", ts: 1 } }, true, clock, NOW - 20 * MIN), `失联 · 最后心跳 T${NOW - 20 * MIN}`);
  assert.equal(localLine({ working: { phase: "写测试", ts: 1 } }, true, clock), "工作中 · 写测试", "不给 lost 照旧");
  assert.equal(localPickBlock({ online: true, lost: true }), "失联 (心跳超时)");
  assert.equal(localPickBlock({ online: true }), "");
  assert.deepEqual(localPickCore([row({ id: "ok", name: "a" }), row({ id: "gone", name: "b", lost: true })], {}, NOW).map((r) => r.id), ["ok"]);
});

test("协议 localSwapCore: 心跳超时记 why lost, age 是静默多久, 归 timeout; 阻塞优先; 没 lost 照旧", () => {
  const base = { gid: "g", name: "n", now: NOW, state: {} };
  assert.deepEqual(localSwapCore({ ...base, lost: true, beat: NOW - 20 * MIN, online: true }), { gid: "g", name: "n", at: NOW, swap: false, why: "lost", age: 20 * MIN, kind: "timeout" });
  assert.equal(localSwapCore({ ...base, state: { blocked: { reason: "quota" } }, lost: true, beat: 1 })?.why, "blocked_quota");
  assert.equal(localSwapCore({ ...base, online: true }), null);
  assert.deepEqual(localFailCounts([localSwapCore({ ...base, lost: true, beat: 1 })!]), { timeout: 1 });
});

// 两把在线本地令牌: L1 刚 ping 过, L2 的长连还挂着但 20 分钟没 ping (半开连接); 桩里的 host 带 DO 的 getWebSocketAutoResponseTimestamp
function stub(settings: Record<string, unknown> = {}) {
  const kv = new Map<string, unknown>();
  const local = (id: string): CtxGrant => ({ id, uid: "u_owner", name: `本地${id}`, kind: "local", scope: { kind: "room", channel: "r1" }, perms: ["read", "listen"], expires: NOW * 2, created: 0, joined: 1 }) as unknown as CtxGrant;
  const grants = [local("L1"), local("L2")];
  const pings: Record<string, number> = { L1: NOW - 10_000, L2: NOW - 20 * MIN };
  const ws = (gid: string) => ({ gid, deserializeAttachment: () => ({}) });
  const host = {
    getWebSockets: (tag: string) => grants.filter((g) => listenTag(g.id) === tag).map((g) => ws(g.id)),
    getWebSocketAutoResponseTimestamp: (w: { gid: string }) => new Date(pings[w.gid]!),
  };
  const aspects = (p: string) => (p === "ctx.idle.scan" ? [{ plugin: "t", run: async () => ({ items: [], idleAll: false }) }] : p === "ctx.dispatch.agents" ? [{ plugin: "t", run: async () => ({ agents: [] }) }] : []);
  const storage = { get: async (k: string) => kv.get(k), put: async (k: string, v: unknown) => void kv.set(k, v) };
  const core = {
    users: { ownerId: () => "u_owner", get: () => ({ name: "Heng_Xin" }) },
    kernel: { isEnabled: () => true },
    config: { settings: async () => settings, storage },
    l2a: { aspects, get: () => ({ todos: { list: () => [], upsert: () => ({ todos: [], rev: 0 }) } }) },
    ctx: { store: { grant: (id: string) => grants.find((g) => g.id === id) ?? null, grants: () => grants, bridgeOf: () => null }, host },
    chats: { topics: { get: () => undefined } },
    pipeline: { fromInput: async () => ({ seq: 1 }) },
  };
  return { core: core as never, kv, storage: storage as never };
}

test("心跳: 取 listen ping, 连上与状态上报里最近的一次; 一次都没有给 undefined", () => {
  const s = stub();
  assert.equal(localBeat(s.core, "L2"), NOW - 20 * MIN, "只有 ping");
  touchBeat(s.core, "L2", NOW - 1000);
  assert.equal(localBeat(s.core, "L2"), NOW - 1000, "连上 (或上报) 更新就取它");
  assert.equal(localBeat(s.core, "L9"), undefined);
});

test("人员池: 阈值没配 (影子) 两把都可派、不带 lost; 配了 10 分钟, 半开的 L2 失联, 行上显示失联, 不进派活候选", async () => {
  const shadow = await localPool(stub().core, "u_owner", NOW);
  assert.deepEqual(shadow.map((r) => [r.id, r.can, r.lost ?? false, r.beat]), [["L1", true, false, NOW - 10_000], ["L2", true, false, NOW - 20 * MIN]]);
  const rows = await localPool(stub({ [SETTING_LOCAL_LOST_AFTER]: 10 * MIN }).core, "u_owner", NOW);
  const l2 = rows.find((r) => r.id === "L2")!;
  assert.deepEqual([l2.lost, l2.can, l2.why], [true, false, "失联 (心跳超时)"]);
  assert.match(l2.line, /^失联 · 最后心跳 /);
  const pick = await dispatchPickLocal({ grant: {} as CtxGrant, agents: [], locals: rows });
  assert.deepEqual(pick.local?.map((r) => r.id), ["L1"], "失联的不进候选");
});

test("对账轮: 配了阈值, 失联的本地 Agent 记进送达簿 (localSwap why lost, localFails timeout, localBeats 带 lost); 没配只记静默多久", async () => {
  const on = stub({ [SETTING_LOCAL_LOST_AFTER]: 10 * MIN });
  const round = await idleRound(on.core, on.storage, NOW);
  assert.deepEqual(round.localSwap?.map((x) => [x.gid, x.why, x.kind, x.age]), [["L2", "lost", "timeout", 20 * MIN]]);
  assert.deepEqual(round.localFails, { timeout: 1 });
  assert.deepEqual(round.localBeats, [{ gid: "L1", name: "本地L1", online: true, silent: 10_000 }, { gid: "L2", name: "本地L2", online: true, silent: 20 * MIN, lost: true }]);
  assert.equal((on.kv.get(IDLE_LOG_KEY) as CtxIdleRound[])[0]!.localBeats?.length, 2, "落在送达簿");
  const off = stub();
  const r2 = await idleRound(off.core, off.storage, NOW);
  assert.equal(r2.localSwap, undefined, "影子: 不判失联, 不记本该换");
  assert.deepEqual(r2.localBeats?.map((b) => [b.gid, b.silent, b.lost ?? false]), [["L1", 10_000, false], ["L2", 20 * MIN, false]]);
});

test("设置校验: ctx.local.lost.after 只收正整数毫秒, null 删掉回到影子", async () => {
  const kv = new Map<string, unknown>();
  const cfg = new Config({ get: async (k: string) => kv.get(k), put: async (k: string, v: unknown) => void kv.set(k, v) } as never);
  assert.match(String(await cfg.patchSettings({ [SETTING_LOCAL_LOST_AFTER]: "10m" })), /正整数/);
  assert.match(String(await cfg.patchSettings({ [SETTING_LOCAL_LOST_AFTER]: 0 })), /正整数/);
  assert.equal(((await cfg.patchSettings({ [SETTING_LOCAL_LOST_AFTER]: 600_000 })) as Record<string, unknown>)[SETTING_LOCAL_LOST_AFTER], 600_000);
  assert.equal(((await cfg.patchSettings({ [SETTING_LOCAL_LOST_AFTER]: null })) as Record<string, unknown>)[SETTING_LOCAL_LOST_AFTER], undefined);
});
