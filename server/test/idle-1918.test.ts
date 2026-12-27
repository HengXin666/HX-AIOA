import assert from "node:assert/strict";
import { test } from "node:test";
import { IDLE_AFTER_MS, IDLE_REPEAT_MS, type CtxAgentBridge, type CtxIdleRound, type CtxIdleScan } from "@hx-aioa/protocol";
import { IDLE_LOG_KEY, idleRound, idleWatch } from "../src/ctx/idle-run";
import { idleDue, idleJudge, type IdleFacts, type IdleTopic } from "../src/ctx/idle-watch";

// #1918: #1905 部署后对账搜不到 "空闲可点名"; 部署前提醒过的卡点去重键与新文本一样, 3 小时内新提醒被吞; 送了什么发给谁事后查不到
const NOW = 10 * 3_600_000;
const OLD = NOW - IDLE_AFTER_MS - 60_000;
const topic = (id: number, over: Partial<IdleTopic> = {}): IdleTopic => ({ id, room: "r1", title: `活${id}`, by: "ctx:pm", last: OLD, links: [], ...over });
const bridge = (name: string, topicId: number, state: CtxAgentBridge["state"]): CtxAgentBridge => ({ id: name, name, room: "r1", topic: topicId, state, lastActive: OLD });
const facts = (over: Partial<IdleFacts>): IdleFacts => ({ now: NOW, topics: [], bridges: [], fails: [], board: [], closed: new Set(), dispatchers: new Map(), leadRoom: new Map(), ...over });

test("#1918 部署前提醒过同一卡点 (旧文本没有可点名): 部署后带空闲可点名的新提醒不被 3 小时去重吞掉", () => {
  const before = idleJudge(facts({ topics: [topic(4)] })).items[0]!;
  const sent = { [before.key]: NOW - 30 * 60_000 };
  const after = idleJudge(facts({ topics: [topic(4)], bridges: [bridge("甲", 2, "idle")] })).items[0]!;
  assert.match(after.text, /空闲可点名: 甲 \(议题 #2\)/);
  assert.deepEqual(idleDue([after], sent, NOW).due.map((i) => i.key), [after.key], "带了可点名就是新提醒");
  const again = idleJudge(facts({ topics: [topic(4)], bridges: [bridge("乙", 2, "idle")] })).items[0]!;
  assert.equal(again.key, after.key, "名单换人不算新键, 免得每轮刷屏");
});

test("#1918 没有调度方可 @ 的卡点不再无痕滤掉: 扫描结果单列, 送达簿记成没调度方", async () => {
  const r = idleJudge(facts({ topics: [topic(9, { by: "u_owner" })] }));
  assert.deepEqual(r.items, []);
  assert.deepEqual(r.noTo?.map((i) => i.topic), [9]);
});

function harness(scan: CtxIdleScan) {
  const kv = new Map<string, unknown>();
  const storage = { get: async (k: string) => kv.get(k), put: async (k: string, v: unknown) => void kv.set(k, v) } as never;
  let seq = 100;
  const core = {
    users: { ownerId: () => "u_owner", get: () => ({ name: "Heng_Xin" }) },
    ctx: { store: { grant: (id: string) => (id === "pm" ? { name: "NeKo-PM" } : null) } },
    pipeline: { fromInput: async () => ({ seq: ++seq }) },
    l2a: { aspects: (p: string) => (p === "ctx.idle.scan" ? [{ plugin: "t", run: async () => scan }] : []) },
  } as never;
  return { core, storage, kv };
}

const item = (key: string, room: string, to: string[]) => ({ key, kind: "idle" as const, room, topic: 1, to, text: `${key} 没人在干活; 空闲可点名: 甲 (议题 #2)` });

test("#1918 每轮写送达簿: 哪个群, 消息 seq, @ 了谁; 去重与没调度方的写明没送的原因; 手动 force 跳过去重", async () => {
  const scan: CtxIdleScan = { idleAll: false, items: [item("idle:1:a", "r1", ["ctx:pm"]), item("idle:2:a", "r2", ["ctx:pm"])], noTo: [item("idle:3:a", "r3", [])] };
  const h = harness(scan);
  assert.equal(await idleWatch(h.core, h.storage, NOW), 2);
  const r2 = await idleRound(h.core, h.storage, NOW + 60_000);
  assert.deepEqual(r2.sent, []);
  assert.deepEqual(r2.skipped.map((s) => [s.key, s.why]), [["idle:1:a", "dedupe"], ["idle:2:a", "dedupe"], ["idle:3:a", "no_dispatcher"]]);
  const forced = await idleRound(h.core, h.storage, NOW + 120_000, { by: "网关开发-接手psss", force: true });
  assert.deepEqual(forced.sent.map((s) => [s.room, s.seq, s.to]), [["r1", 103, ["NeKo-PM"]], ["r2", 104, ["NeKo-PM"]]]);
  const log = h.kv.get(IDLE_LOG_KEY) as CtxIdleRound[];
  assert.deepEqual(log.map((r) => [r.by, r.force, r.sent.length]), [["网关开发-接手psss", true, 2], ["cron", false, 0], ["cron", false, 2]], "新的在前");
  assert.deepEqual(log[2]!.sent.map((s) => [s.room, s.seq, s.to, s.keys]), [["r1", 101, ["NeKo-PM"], ["idle:1:a"]], ["r2", 102, ["NeKo-PM"], ["idle:2:a"]]]);
  const later = await idleRound(h.core, h.storage, NOW + IDLE_REPEAT_MS + 200_000);
  assert.equal(later.sent.length, 2, "force 也记进去重, 过了 3 小时照常");
});

test("#1918 GET /ctx/idle 读送达簿; 没 dispatch 或不是主人颁发的令牌拒", async () => {
  const { idleLog } = await import("../src/ctx/idle-route");
  const h = harness({ idleAll: false, items: [item("idle:1:a", "r1", ["ctx:pm"])] });
  await idleWatch(h.core, h.storage, NOW);
  const c = (grant: object) => ({ core: { ...(h.core as object), config: { storage: h.storage } }, req: new Request("https://x/api/v1/ctx/idle"), url: new URL("https://x/api/v1/ctx/idle"), params: [], grant }) as never;
  const r = (await (await idleLog(c({ uid: "u_owner", perms: ["dispatch"], name: "x" }))).json()) as { rounds: CtxIdleRound[] };
  assert.deepEqual(r.rounds[0]!.sent.map((s) => [s.room, s.seq, s.to]), [["r1", 101, ["NeKo-PM"]]]);
  await assert.rejects(idleLog(c({ uid: "u_owner", perms: ["read"], name: "x" })), /dispatch/);
  await assert.rejects(idleLog(c({ uid: "u_other", perms: ["dispatch"], name: "x" })), /主人/);
});

test("#1918 派活方是桥接进来的云 Agent (没有房间级调度令牌): @ 这个议题里真派活的人, 没有就 @ 群里派过活的人", async () => {
  const { leadKey } = await import("../src/ctx/idle-watch");
  const leads = new Map([[leadKey("r1", 4), ["ctx:neko"]], [leadKey("r1"), ["ctx:neko", "ctx:muse"]]]);
  const r = idleJudge(facts({ topics: [topic(4, { by: "" }), topic(5, { by: "u_owner" })], leads }));
  assert.deepEqual(r.items.map((i) => [i.topic, i.to]), [[4, ["ctx:neko"]], [5, ["ctx:neko", "ctx:muse"]]]);
  assert.deepEqual(r.noTo, []);
  const own = idleJudge(facts({ topics: [topic(5, { by: "" })], leads, dispatchers: new Map([["r1", ["pm2"]]]) }));
  assert.deepEqual(own.items.map((i) => i.to), [["ctx:pm2"]], "本群有调度令牌时先 @ 它");
});

test("#1918 leadsOf: 取桥接最近一回合那条 @ 的发送者; 自己发的, 已不在的令牌, 不是外接令牌的不算", async () => {
  const { leadsOf } = await import("../src/ctx/idle-run");
  const b = (id: string, room: string, topicId: number | undefined, seq: number) => ({ g: { id }, b: { id, name: id, room, ...(topicId ? { topic: topicId } : {}), state: "idle", lastActive: 0 }, last: { seq } });
  const src: Record<number, string> = { 1: "ctx:neko", 2: "ctx:b2", 3: "ctx:gone", 4: "user:u_owner", 5: "ctx:muse" };
  const core = {
    store: { bySeqs: async (seqs: number[]) => seqs.map((seq) => ({ seq, source: { id: src[seq] } })) },
    ctx: { store: { grant: (id: string) => (id === "gone" ? null : { id, expires: NOW + 1 }) } },
  } as never;
  const out = await leadsOf(core, [b("b1", "r1", 4, 1), b("b2", "r1", 4, 2), b("b3", "r1", 4, 3), b("b4", "r1", 6, 4), b("b5", "r1", undefined, 5)] as never, NOW);
  assert.deepEqual(Object.fromEntries(out), { "r1#4": ["ctx:neko"], "r1#": ["ctx:neko", "ctx:muse"] });
});
