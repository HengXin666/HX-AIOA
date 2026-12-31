import assert from "node:assert/strict";
import { test } from "node:test";
import { AGENT_LOCAL_GUARD, SETTING_ADVANCE_MODE, agentGuardLine, localFailCounts, localPickCore, localSwapCore, renderCtxPacket, type CtxGatewayAgent, type CtxGrant, type CtxIdleRound, type CtxLocalAgent, type CtxMsg, type TodoItem } from "@hx-aioa/protocol";
import { advanceRound } from "../src/ctx/advance";
import { IDLE_LOG_KEY, idleRound } from "../src/ctx/idle-run";
import { listenTag } from "../src/ctx/listen";
import { dispatchPickLocal, shadowsOf } from "../src/ctx/local-pool";

// #2492 (补 L4 #2419): 本地 Agent 进派活候选 (影子, 不真派), 派活包带保护路径, 影子换人与本地失败计数落送达簿

const NOW = 100 * 3_600_000;
const CAPS = { models: ["claude-opus"], runTests: true, writeRepo: true, product: "claude" };
const local = (id: string, over: Partial<CtxGrant> = {}): CtxGrant => ({ id, uid: "u_owner", name: `本地${id}`, kind: "local", scope: { kind: "room", channel: "r1" }, perms: ["read", "listen"], expires: NOW * 2, created: 0, joined: 1, ...over }) as unknown as CtxGrant;
const row = (over: Partial<CtxLocalAgent>): CtxLocalAgent => ({ id: "x", name: "x", kind: "local", online: true, guard: AGENT_LOCAL_GUARD, inbox: 0, line: "在听", can: true, ...over });

test("#2492 localPickCore: 阻塞 / 离线 / 能力不够的不进, 没在干活的在前, 额度多的在前", () => {
  const rows = [
    row({ id: "busy", name: "忙", working: { phase: "写", ts: 1 }, quota: { left: 99 } }),
    row({ id: "low", name: "少", quota: { left: 5 } }),
    row({ id: "rich", name: "多", quota: { left: 80 } }),
    row({ id: "unk", name: "未知" }),
    row({ id: "q", name: "没额度", blocked: { reason: "quota", until: NOW + 1 } }),
    row({ id: "off", name: "离线", online: false }),
  ];
  assert.deepEqual(localPickCore(rows, {}, NOW).map((r) => r.id), ["rich", "low", "unk", "busy"]);
  assert.deepEqual(localPickCore([row({ id: "t", name: "t", caps: { ...CAPS, runTests: false } })], { runTests: true }, NOW), []);
});

test("#2492 ctx.dispatch.pick 的 core: 本地行排进 local (影子), pick 只有网关 Agent", async () => {
  const gw = { gateway: "gw", gatewayName: "gw", agentId: "a1", name: "人a1", busy: false, attached: true, quotaLeft: 90, quotaMeters: [{ unit: "token", limit: 10_000_000, used: 0 }] } as unknown as CtxGatewayAgent;
  const r = await dispatchPickLocal({ grant: {} as CtxGrant, agents: [gw], locals: [row({ id: "ok", name: "可派" }), row({ id: "q", name: "没额度", blocked: { reason: "quota" } })] });
  assert.deepEqual(r.pick.map((a) => a.agentId), ["a1"]);
  assert.deepEqual(r.local?.map((l) => l.id), ["ok"]);
  assert.equal((await dispatchPickLocal({ grant: {} as CtxGrant, agents: [gw] })).local, undefined, "没有本地行不带 local");
});

test("#2492 失联影子判定与失败计数: 离线又有没回执的指令归 timeout, 在线只是没回执不计; 阻塞按原因归类", () => {
  const base = { gid: "g", name: "n", now: NOW, state: {} };
  assert.equal(localSwapCore({ ...base, oldestUnacked: NOW - 5, online: false })?.kind, "timeout");
  assert.equal(localSwapCore({ ...base, oldestUnacked: NOW - 5, online: true })?.kind, undefined);
  const list = [localSwapCore({ ...base, state: { blocked: { reason: "quota" } } })!, localSwapCore({ ...base, state: { blocked: { reason: "auth" } } })!, localSwapCore({ ...base, oldestUnacked: 1, online: false })!, localSwapCore({ ...base, oldestUnacked: 1, online: true })!];
  assert.deepEqual(localFailCounts(list), { no_quota: 1, no_auth: 1, timeout: 1 });
});

test("#2492 派活包: 本地令牌的触发包首部带护栏一句 (不许部署, 不许改 tests/ .github/), 没有 guard 的不带", () => {
  const trigger: CtxMsg = { seq: 5, ts: NOW, room: "r1", from: "u_owner", name: "Heng_Xin", text: "@本地 修一下" } as unknown as CtxMsg;
  const text = renderCtxPacket({ trigger, chain: [], context: [], cursor: 5, guard: agentGuardLine(AGENT_LOCAL_GUARD) });
  assert.match(text.split("\n")[1]!, /^guard 不许部署; 不许改 tests\/ \.github\/$/);
  assert.doesNotMatch(renderCtxPacket({ trigger, chain: [], context: [], cursor: 5 }), /guard/);
});

// 推进器与对账用的桩: 一把在线可派的本地令牌, 一把阻塞的
function stub(rows: TodoItem[], settings: Record<string, unknown> = {}) {
  const kv = new Map<string, unknown>();
  const sent: string[] = [];
  const pm = { id: "pm", uid: "u_owner", name: "NeKo-PM", kind: "cloud-user", scope: { kind: "room", channel: "r1" }, perms: ["read", "send", "dispatch"], expires: NOW * 2, created: 0 } as unknown as CtxGrant;
  const grants = [local("L1", { local: { caps: { ...CAPS } } } as Partial<CtxGrant>), local("L2", { local: { blocked: { reason: "quota" }, blockedAt: NOW - 60_000 } } as Partial<CtxGrant>), local("L3", { local: { inbox: [{ t: "ctl", id: "f1", ctl: { op: "cancel" }, at: NOW - 120_000, by: "pm" }] } } as Partial<CtxGrant>), pm];
  const online = new Set([listenTag("L1")]);
  const aspects = (p: string) => {
    if (p === "ctx.dispatch.agents") return [{ plugin: "t", run: async () => ({ agents: [] }) }];
    if (p === "ctx.idle.scan") return [{ plugin: "t", run: async () => ({ items: [], idleAll: false }) }];
    if (p === "ctx.dispatch.send") return [{ plugin: "t", run: async (x: { req: { agentId: string } }) => (sent.push(x.req.agentId), { messageId: "m", gateway: "gw", agentId: x.req.agentId }) }];
    return [];
  };
  const todos = { list: () => rows, upsert: () => ({ todos: [], rev: 0 }) };
  const storage = { get: async (k: string) => kv.get(k), put: async (k: string, v: unknown) => void kv.set(k, v) };
  const ctx = { store: { grant: (id: string) => grants.find((g) => g.id === id) ?? null, grants: () => grants, bridgeOf: () => null }, host: { getWebSockets: (tag: string) => (online.has(tag) ? [{ deserializeAttachment: () => ({}) }] : []) } };
  const core = {
    users: { ownerId: () => "u_owner", get: () => ({ name: "Heng_Xin" }) },
    kernel: { isEnabled: () => true },
    config: { settings: async () => settings, storage },
    l2a: { aspects, get: () => ({ todos }) },
    ctx,
    chats: { topics: { get: () => undefined } },
    pipeline: { fromInput: async () => ({ seq: 1 }) },
  };
  return { core: core as never, kv, sent, storage: storage as never, raw: core };
}

const todo = (id: string, state: TodoItem["state"], after?: string[]): TodoItem => ({ id, title: `活${id}`, state, prio: "normal", created: 0, updated: 0, leadId: "pm", lead: "NeKo-PM", ...(after ? { after } : {}) }) as unknown as TodoItem;

test("#2492 推进器: 本地行进候选, 结果行记 local (本来会派给的本地 Agent), 阻塞 / 离线的不选; 开关为 on 也不真派给本地", async () => {
  for (const mode of ["shadow", "on"]) {
    const s = stub([todo("A", "done"), todo("B", "open", ["A"]), todo("C", "open", ["A"])], { [SETTING_ADVANCE_MODE]: mode });
    const r = await advanceRound(s.core, "u_owner", NOW);
    assert.deepEqual(r.advanced.map((a) => [a.id, a.outcome, a.local ?? null]), [["B", "no_agent", "本地L1"], ["C", "no_agent", null]], `${mode}: 同一轮同一个本地 Agent 只记一次`);
    assert.deepEqual(s.sent, [], `${mode}: 本地一路不经 ctx.dispatch.send`);
  }
});

test("#2492 对账轮: 本地影子换人与失败计数写进送达簿, 不再只在内存; 冷实例的人员池从送达簿回填", async () => {
  const s = stub([]);
  const round = await idleRound(s.core, s.storage, NOW);
  assert.deepEqual(round.localSwap?.map((x) => [x.gid, x.why, x.kind ?? null, x.swap]).sort(), [["L2", "blocked_quota", "no_quota", false], ["L3", "no_ack", "timeout", false]]);
  assert.deepEqual(round.localFails, { no_quota: 1, timeout: 1 });
  const log = s.kv.get(IDLE_LOG_KEY) as CtxIdleRound[];
  assert.equal(log[0]!.localSwap?.length, 2, "送达簿里有这一轮的本地影子");
  const cold = { ...s.raw, ctx: { ...s.raw.ctx } } as never; // 新 DO 实例: 内存记录是空的
  assert.deepEqual((await shadowsOf(cold, "u_owner")).map((x) => x.gid).sort(), ["L2", "L3"]);
});
