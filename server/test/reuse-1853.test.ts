import assert from "node:assert/strict";
import { test } from "node:test";
import { BRIDGE_REASON, IDLE_AFTER_MS, type CtxAgentBridge, type CtxDispatchBridgeReq, type CtxGrant, type CtxGrantSwap } from "@hx-aioa/protocol";
import { noteBase, swapUnstarted } from "../src/ctx/auto-swap";
import { bridgeCore } from "../src/ctx/dispatch";
import { idleJudge, IDLE_SPARE_MAX, type IdleFacts, type IdleTopic } from "../src/ctx/idle-watch";
import { rememberQuota } from "../src/cloud-agent/quota-known";
import { topicHeldAll } from "../src/ctx/pool";
import { CtxStore } from "../src/ctx/store";
import { memSql } from "./sql";

// #1853 d8 d9: 同一议题已有空闲或在干的接入就复用, 不再接新人; 没开工自动换人先转给议题里空闲的; 无人干活提醒摆清谁空闲, 不自动派
const ISSUER = "u_in";
const ROOM = "100008";
const TOPIC = 42;
const NOW = Date.now();
const DAY_MS = 86_400_000;
// 网关服务只给 list: 过了复用这一步要读网关工作区 (铸新令牌前) 就报这个
const MINTED = "workspace is not a function";
type G = CtxGrant & CtxGrantSwap;

function setup() {
  const store = new CtxStore(memSql());
  const forwarded: { grant: CtxGrant; seq: number; text: string }[] = [];
  const asked: CtxDispatchBridgeReq[] = [];
  const lines: string[] = [];
  const issue = async (name: string, agentId: string, topic: number | undefined, extra: Partial<G> = {}) => {
    const r = await store.issue(ISSUER, { kind: "cloud-user", name, scope: { kind: "room", channel: ROOM, ...(topic ? { topic } : {}) }, perms: ["read", "send", "dispatch"], ttlMs: DAY_MS });
    const g = { ...store.grant(r.grant.id)!, target: { gateway: "gw", agentId, accountId: `acc_${agentId}` }, workspace: true, ...extra } as G;
    store.update(g);
    return store.grant(g.id)! as G;
  };
  const aspects = (p: string) => {
    if (p === "ctx.dispatch.agents") return [{ plugin: "t", run: async () => ({ agents: [] }) }];
    if (p === "ctx.dispatch.bridge") return [{ plugin: "t", run: async (x: { req: CtxDispatchBridgeReq }) => (asked.push(x.req), Promise.reject(new Error("不该开新桥接"))) }];
    if (p === "ctx.dispatch.unplace") return [{ plugin: "t", run: async () => null }];
    if (p === "agent.mention.forward") return [{ plugin: "t", run: async (x: { grant: CtxGrant; seq: number; text: string }) => (forwarded.push(x), { handled: true }) }];
    return [];
  };
  const svc = { uid: ISSUER, list: async () => [{ id: "gw" }] };
  const core = {
    l2a: { on: () => true, get: () => ({ of: () => svc }), aspects },
    ctx: { store, revoked: () => undefined },
    chats: { topics: { get: (id: number) => ({ id, room: ROOM, collected: [] }) } },
    pipeline: { fromInput: async (i: unknown) => void lines.push(JSON.stringify(i)) },
    store: { bySeq: async (seq: number) => ({ seq, kind: "event", by: "u_owner", source: { id: "user:u_owner", type: "user" }, data: { title: "", summary: "@服务端开发-小降 修一下 #1853" } }) },
  } as never;
  return { core, store, forwarded, asked, lines, issue };
}

const req = (agentId: string, over: Partial<CtxDispatchBridgeReq> = {}): CtxDispatchBridgeReq => ({ gateway: "gw", agentId, room: ROOM, topic: TOPIC, name: "服务端开发-新人", workspace: true, auto: true, ...over });
// 人员池读数簿里的读数: 已用 used / 8M token
const reading = (agentId: string, used: number) => rememberQuota(ISSUER, "gw", [{ accountId: `acc_${agentId}`, meters: [{ id: "d", label: "今日额度", used, limit: 8_000_000, unit: "token" }] }]);

test("#1853 同议题已有空闲的别人: 再派新人回 reused 带它的名字与状态, 不铸新令牌; 别的议题与没议题的不算", async () => {
  const t = setup();
  const idle = await t.issue("服务端开发-小统", "b1", TOPIC, { joined: NOW - 600_000 });
  reading("b1", 1_000_000);
  const before = t.store.grants(ISSUER).length;
  const run = bridgeCore(t.core, new URL("https://aioa.example.com/api/v1/ctx/me"));
  const by = t.store.grant(idle.id)!;
  const out = await run({ grant: by, req: req("b9") });
  assert.equal(out.grant.id, idle.id);
  assert.deepEqual(out.reused, { name: "服务端开发-小统", state: "idle" });
  assert.equal(t.store.grants(ISSUER).length, before, "没铸新令牌");
  await assert.rejects(run({ grant: by, req: req("b9", { topic: TOPIC + 1 }) }), new RegExp(MINTED), "别的议题照新接");
  await assert.rejects(run({ grant: by, req: req("b9", { topic: undefined }) }), new RegExp(MINTED), "没议题只配没议题的");
  await assert.rejects(run({ grant: by, req: req("b1") }), new RegExp(MINTED), "同一 Agent 重派交给原来的逻辑");
});

// #1929 主人原话: 指定谁就该是谁, 额度见底的人更不该被选中
test("#1929 点名不让给议题里的别人; 自动挑人时议题里的人已用超过 85%, 用完, 读不出额度的不转给它", async () => {
  const t = setup();
  const by = await t.issue("服务端开发-小统", "b1", TOPIC, { joined: NOW - 600_000 });
  reading("b1", 1_000_000);
  const run = bridgeCore(t.core, new URL("https://aioa.example.com/api/v1/ctx/me"));
  await assert.rejects(run({ grant: by, req: req("b9", { auto: undefined }) }), new RegExp(MINTED), "点名照接点名的人");
  reading("b1", 7_280_000);
  await assert.rejects(run({ grant: by, req: req("b9") }), new RegExp(MINTED), "已用 91% 的不转");
  reading("b1", 8_000_000);
  await assert.rejects(run({ grant: by, req: req("b9") }), new RegExp(MINTED), "用完的不转");
  const u = setup();
  const nobook = await u.issue("服务端开发-小量", "b5", TOPIC, { joined: NOW - 600_000 });
  await assert.rejects(bridgeCore(u.core, new URL("https://aioa.example.com/api/v1/ctx/me"))({ grant: nobook, req: req("b9") }), new RegExp(MINTED), "读不出额度的不转");
});

test("#1853 取消重开 (reconnect) 不复用; 在干与报到时限内待报到的也算, 空闲优先; 要工作区时没带工作区的老接入不算", async () => {
  const t = setup();
  const work = await t.issue("服务端开发-小寻", "b2", TOPIC, { joined: NOW - 600_000 });
  t.store.bridge({ gid: work.id, seq: 9, room: ROOM, gateway: "gw", mid: "m", state: "queued", reason: "", at: NOW - 60_000, done: 0 });
  const run = bridgeCore(t.core, new URL("https://aioa.example.com/api/v1/ctx/me"));
  await assert.rejects(run({ grant: work, req: req("b9", { reconnect: true }) }), new RegExp(MINTED));
  assert.equal(topicHeldAll(t.core, ISSUER, req("b9"))[0]?.b.state, "working");
  await t.issue("服务端开发-小统", "b1", TOPIC, { joined: NOW - 600_000 });
  assert.equal(topicHeldAll(t.core, ISSUER, req("b9"))[0]?.b.name, "服务端开发-小统", "空闲优先");
  const u = setup();
  await u.issue("前端开发-小界", "b3", TOPIC, { delivered: NOW - 60_000, anchor: "p_b3" }); // #2107 直送记下了接入说明的对话
  assert.equal(topicHeldAll(u.core, ISSUER, req("b9"))[0]?.b.state, "pending");
  const v = setup();
  await v.issue("前端开发-老接", "b4", TOPIC, { joined: NOW - 600_000, workspace: undefined });
  assert.equal(topicHeldAll(v.core, ISSUER, req("b9"))[0], undefined);
  assert.ok(topicHeldAll(v.core, ISSUER, req("b9", { workspace: undefined, readonly: true }))[0]);
});

test("#1853 没开工自动换人: 议题里有空闲的别人就把原活转给它, 收回原令牌, 不开新桥接", async () => {
  const t = setup();
  noteBase(new URL("https://aioa.example.com/api/v1/ctx/me"));
  const g = await t.issue("服务端开发-小降", "old", TOPIC, { joined: NOW - 3600_000 });
  t.store.bridge({ gid: g.id, seq: 25783, room: ROOM, gateway: "gw", mid: "m1", state: "failed", reason: BRIDGE_REASON.unstarted, at: NOW - 600_000, done: NOW - 10 });
  const mate = await t.issue("服务端开发-小统", "b1", TOPIC, { joined: NOW - 600_000 });
  reading("b1", 1_000_000);
  assert.equal(await swapUnstarted(t.core, { gid: g.id, seq: 25783 }, BRIDGE_REASON.unstarted), "服务端开发-小统");
  assert.equal(t.asked.length, 0, "没开新桥接");
  assert.equal(t.store.grant(g.id), null, "原令牌已收回");
  assert.equal(t.forwarded.length, 1);
  assert.equal(t.forwarded[0]!.grant.id, mate.id);
  assert.equal(t.forwarded[0]!.seq, 25783);
  assert.match(t.forwarded[0]!.text, /修一下 #1853\n\(这句话原本 @ 的是 服务端开发-小降/);
  assert.match(t.store.bridgeOf(g.id, 25783)!.reason, /; 已转给议题里空闲的 服务端开发-小统$/);
  assert.match(t.lines[0]!, /已转给议题里空闲的 服务端开发-小统/);
});

const OLD = NOW - IDLE_AFTER_MS - 60_000;
const topic = (id: number): IdleTopic => ({ id, room: "r1", title: `活${id}`, by: "ctx:pm", last: OLD, links: [] });
const bridge = (name: string, topicId: number | undefined, state: CtxAgentBridge["state"], room = "r1"): CtxAgentBridge => ({ id: name, name, room, ...(topicId ? { topic: topicId } : {}), state, lastActive: OLD });
const facts = (over: Partial<IdleFacts>): IdleFacts => ({ now: NOW, topics: [], bridges: [], fails: [], board: [], closed: new Set(), dispatchers: new Map(), leadRoom: new Map(), ...over });

test("#1853 无人干活提醒列空闲可点名的 (本议题在前, 同群, 在干的与别群的不列, 最多 5 个); 去重键不随名单变", () => {
  const bridges = [bridge("甲", 2, "idle"), bridge("乙", 1, "idle"), bridge("丙", undefined, "idle"), bridge("丁", 3, "working"), bridge("戊", 2, "idle", "r2")];
  const r = idleJudge(facts({ topics: [topic(1), topic(4)], bridges }));
  const by = new Map(r.items.map((i) => [i.topic, i]));
  assert.match(by.get(1)!.text, /; 空闲可点名: 乙 \(议题 #1\), 甲 \(议题 #2\), 丙 \(群里待命\)$/);
  assert.match(by.get(4)!.text, /议题里没有接入的 Agent; 空闲可点名: 甲 \(议题 #2\), 乙 \(议题 #1\), 丙 \(群里待命\)$/);
  assert.equal(by.get(4)!.key, "idle:4:议题里没有接入的 Agent:可点名", "名单不进去重键, 只记有无可点名 (#1918)");
  const many = Array.from({ length: IDLE_SPARE_MAX + 2 }, (_, i) => bridge(`人${i}`, 9, "idle"));
  const m = idleJudge(facts({ topics: [topic(4)], bridges: many })).items[0]!.text;
  assert.equal(m.split("空闲可点名: ")[1]!.split(", ").length, IDLE_SPARE_MAX);
  assert.doesNotMatch(idleJudge(facts({ topics: [topic(4)], bridges: [bridge("丁", 3, "working")] })).items[0]?.text ?? "", /空闲可点名/);
});
