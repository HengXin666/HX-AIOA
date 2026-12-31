import assert from "node:assert/strict";
import { test } from "node:test";
import type { CtxIdleScan } from "@hx-aioa/protocol";
import { idleRound } from "../src/ctx/idle-run";
import { idleJudge, leadKey, staleOf, type IdleFacts, type IdleTopic } from "../src/ctx/idle-watch";

// #28936: 半小时对账还 @ 已失效的旧身份 NeKo-PM (现 NekoPM总监), 真负责的人收不到; 等主人看图点头 / 待评审的议题被报成没人干活
const NOW = 100 * 3_600_000;
const OLD = NOW - 120 * 60_000;
const OWNER = "Heng_Xin";
const UID = "u_owner";
const AGENT = { gateway: "gw", agentId: "bot_neko" };
const grant = (id: string, over: object = {}) => ({ id, uid: UID, created: NOW - 48 * 3_600_000, expires: NOW + 3_600_000, used: NOW - 60_000, joined: NOW - 47 * 3_600_000, perms: ["read", "send", "listen", "dispatch"], triggers: ["mention"], ...over }) as never;
const topic = (id: number, over: Partial<IdleTopic> = {}): IdleTopic => ({ id, room: "r1", title: `活${id}`, by: "ctx:old", last: OLD, links: [], ...over });
const facts = (over: Partial<IdleFacts>): IdleFacts => ({ now: NOW, topics: [], bridges: [], fails: [], board: [], closed: new Set(), dispatchers: new Map(), leadRoom: new Map(), owner: OWNER, ...over });

test("#28936 staleOf: 同一网关 Agent 换了新令牌的旧令牌改认新的; 过期, 收不到 @, 一天没用过的失效; 正常的不进结果", () => {
  const grants = [
    grant("old", { target: AGENT, name: "NeKo-PM" }),
    grant("new", { target: AGENT, created: NOW - 3_600_000, name: "NekoPM总监" }),
    grant("gone", { expires: NOW - 1 }),
    grant("ro", { triggers: [] }),
    grant("unjoined", { joined: undefined }),
    grant("selfonly", { uid: "u_other" }),
    grant("sleepy", { used: NOW - 25 * 3_600_000 }),
    grant("ok"),
  ];
  const ids = ["ctx:old", "ctx:new", "ctx:gone", "ctx:ro", "ctx:unjoined", "ctx:selfonly", "ctx:sleepy", "ctx:ok", "ctx:missing", "u_owner"];
  const r = staleOf(grants, ids, UID, NOW);
  assert.deepEqual(Object.fromEntries([...r].map(([k, v]) => [k, [v.why, v.to]])), {
    "ctx:old": ["superseded", "ctx:new"],
    "ctx:gone": ["gone", undefined],
    "ctx:ro": ["deaf", undefined],
    "ctx:unjoined": ["deaf", undefined],
    "ctx:selfonly": ["deaf", undefined],
    "ctx:sleepy": ["dormant", undefined],
    "ctx:missing": ["gone", undefined],
  });
});

test("#28936 旧身份开的议题: 不 @ 旧身份, 改 @ 新令牌; 这一轮记下换了谁", () => {
  const stale = staleOf([grant("old", { target: AGENT }), grant("new", { target: AGENT, created: NOW - 3_600_000 })], ["ctx:old"], UID, NOW);
  const r = idleJudge(facts({ topics: [topic(21337)], stale }));
  assert.deepEqual(r.items.map((i) => i.to), [["ctx:new"]]);
  assert.deepEqual(r.stale, [{ from: "ctx:old", why: "superseded", to: "ctx:new" }]);
});

test("#28936 开启人失效又没新令牌: 往下认这个议题里最近派活的人, 再本群调度令牌; 都失效不发 (进送达簿), 从不 @ 失效的", () => {
  const dead = new Map([["ctx:old", { from: "ctx:old", why: "dormant" as const }]]);
  const leads = new Map([[leadKey("r1", 9), ["ctx:lead"]]]);
  assert.deepEqual(idleJudge(facts({ topics: [topic(9)], stale: dead, leads })).items[0]!.to, ["ctx:lead"]);
  assert.deepEqual(idleJudge(facts({ topics: [topic(9)], stale: dead, dispatchers: new Map([["r1", ["pm2", "old"]]]) })).items[0]!.to, ["ctx:pm2"]);
  const none = idleJudge(facts({ topics: [topic(9)], stale: dead, dispatchers: new Map([["r1", ["old"]]]) }));
  assert.deepEqual(none.items, []);
  assert.deepEqual(none.noTo!.map((i) => i.topic), [9]);
});

test("#28936 这个议题里最近真派活的人排在开启人前: 开启人还在也 @ 现在派活的", () => {
  const leads = new Map([[leadKey("r1", 9), ["ctx:now"]]]);
  assert.deepEqual(idleJudge(facts({ topics: [topic(9)], leads })).items[0]!.to, ["ctx:now"]);
});

test("#28936 看板派活方失效: 换新令牌的 @ 新的, 丢掉的认本群调度令牌", () => {
  const board = [{ id: "t1", title: "修登录", state: "doing" as const, who: "人b1", updated: OLD, leadId: "old" }];
  const bridges = [{ id: "b1", name: "人b1", room: "r9", state: "idle" as const, lastActive: OLD }];
  const sup = new Map([["ctx:old", { from: "ctx:old", why: "superseded" as const, to: "ctx:new" }]]);
  assert.deepEqual(idleJudge(facts({ board, bridges, leadRoom: new Map([["old", "r9"]]), stale: sup })).items[0]!.to, ["ctx:new"]);
  const gone = new Map([["ctx:old", { from: "ctx:old", why: "gone" as const }]]);
  assert.deepEqual(idleJudge(facts({ board, bridges, leadRoom: new Map([["old", "r9"]]), stale: gone, dispatchers: new Map([["r9", ["pm9"]]]) })).items[0]!.to, ["ctx:pm9"]);
});

test("#28936 #2423 等主人只看 state: 卡上 \"现在\" 写待评审 / 等看图点头一律不认, wait_owner 才单列不报停滞", () => {
  for (const now of ["PR #2001 已开, 待评审", "图已交, 等看图点头", "【评审件·待主人看图】", "门禁绿, 待验收"]) {
    const r = idleJudge(facts({ topics: [topic(25768, { by: "ctx:pm", state: "doing" })] }));
    assert.deepEqual(r.items.map((i) => i.kind), ["idle"], now);
  }
  const r = idleJudge(facts({ topics: [topic(25768, { state: "wait_owner", by: "ctx:pm" })] }));
  assert.deepEqual(r.items.map((i) => [i.kind, i.to]), [["wait", []]]);
});

test("#2423 卡上写了负责人就 @ 负责人, 租约过期 @ parent (只读, 不改卡); 没写负责人的照旧按派活人找", () => {
  const leads = new Map([[leadKey("r1", 9), ["ctx:now"]]]);
  const owner = { id: "ctx:own", name: "负责", lease: NOW + 60_000, parent: "ctx:boss" };
  assert.deepEqual(idleJudge(facts({ topics: [topic(9, { owner })], leads })).items[0]!.to, ["ctx:own"]);
  assert.deepEqual(idleJudge(facts({ topics: [topic(9, { owner: { ...owner, lease: NOW - 60_000 } })], leads })).items[0]!.to, ["ctx:boss"]);
  assert.deepEqual(idleJudge(facts({ topics: [topic(9, { owner: { ...owner, lease: 0 } })], leads })).items[0]!.to, ["ctx:own"], "没设租约不过期");
  assert.deepEqual(idleJudge(facts({ topics: [topic(9)], leads })).items[0]!.to, ["ctx:now"]);
});

test("#28936 一轮对账: 送达簿写明不 @ 的旧身份与改 @ 的新身份 (名字)", async () => {
  const kv = new Map<string, unknown>();
  const storage = { get: async (k: string) => kv.get(k), put: async (k: string, v: unknown) => void kv.set(k, v) } as never;
  const sent: { mentions: string[]; data: { summary: string } }[] = [];
  const scan: CtxIdleScan = { idleAll: false, items: [{ key: "idle:9:x", kind: "idle", room: "r1", topic: 9, to: ["ctx:new"], text: "议题 #9 没人在干活" }], stale: [{ from: "ctx:old", why: "superseded", to: "ctx:new" }] };
  const names: Record<string, string> = { old: "NeKo-PM", new: "NekoPM总监" };
  const core = {
    users: { ownerId: () => UID, get: () => ({ name: OWNER }) },
    ctx: { store: { grant: (id: string) => (names[id] ? { name: names[id] } : null) } },
    pipeline: { fromInput: async (i: { mentions: string[]; data: { summary: string } }) => (sent.push(i), { seq: 101 }) },
    l2a: { aspects: (p: string) => (p === "ctx.idle.scan" ? [{ plugin: "t", run: async () => scan }] : []) },
  } as never;
  const r = await idleRound(core, storage, NOW);
  assert.deepEqual(r.sent.map((s) => s.to), [["NekoPM总监"]]);
  assert.deepEqual(r.stale, [{ from: "NeKo-PM", why: "superseded", to: "NekoPM总监" }]);
  assert.deepEqual(sent[0]!.mentions, ["ctx:new"]);
  assert.match(sent[0]!.data.summary, /^@NekoPM总监 调度提醒/);
  assert.doesNotMatch(sent[0]!.data.summary, /NeKo-PM/);
});
