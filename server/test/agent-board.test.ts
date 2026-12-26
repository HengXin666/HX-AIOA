import assert from "node:assert/strict";
import { test } from "node:test";
import { agentBoard, agentBoardSummary, bridgeLastAt, ctxMention, ctxWorkOf, type AgentBoardIn, type CtxGrantTarget, type Envelope, type EventInput, type PresenceFrame, type Project } from "@hx-aioa/protocol";
import { messageInput } from "../src/api-events";
import { CtxService } from "../src/ctx/service";
import { Presence } from "../src/presence";
import { turnTopic } from "../src/topic/service";
import { OWNER_UID, chatCore } from "./chat-core";

// #1490: 全局 Agent 状态; 桥接 Agent 的工作状态经 WS presence 帧送到群成员, 端上按 agentBoard 合成每个 Agent 一行
const WS = "w:team";
const G1 = "1001";
const ISSUER = "u_in";
const PEER = "u_two";
const TARGET: CtxGrantTarget = { gateway: "gw", agentId: "a1", accountId: "acc", projectId: "p1" };
const proj: Project = { id: "j:a", workspace: WS, name: "j:a", access: "workspace", status: "active", createdBy: OWNER_UID, created: 1, ord: 0 };

test("桥接 Agent 被 @ 后, 群成员的连接收到带 work (含最后活动 at) 的 presence 帧, 不用进群也不用轮询", async () => {
  const t = chatCore([ISSUER, PEER]);
  const ctx = new CtxService(t.sql, null, () => t.core);
  const gateway = { plugin: "test", run: async (x: { projectId?: string }) => ({ accountId: "acc", projectId: x.projectId, messageId: "m1" }) };
  Object.assign(t.core, { ctx, config: { settings: async () => ({}) }, l2a: { aspects: (p: string) => (p === "agent.session.send" ? [gateway] : []) } });
  Object.assign(t.core, { presence: new Presence(t.core.sockets, t.chats, t.rooms, () => ctx) });
  t.core.pipeline.onSaved = (ev) => ctx.onSaved(ev);
  t.projects.ensureWorkspace({ id: WS, name: "团队", createProject: "anyone", builtin: false, ord: 1 });
  for (const u of [ISSUER, PEER]) t.projects.joinWorkspace(WS, u, "member");
  t.projects.ensureProject(proj);
  t.projects.place(G1, "j:a", 0);
  for (const u of [ISSUER, PEER]) t.rooms.add(G1, u, "member", 1);
  const ws = t.connect({ uid: ISSUER, member: true });
  const r = await ctx.store.issue(ISSUER, { kind: "cloud-user", name: "Hark", product: "hark", scope: { kind: "room", channel: G1 }, perms: ["read"], mention: { mode: "all" }, ttlMs: 86_400_000 });
  ctx.store.update({ ...ctx.store.grant(r.grant.id)!, target: TARGET });
  ctx.store.join(ctx.store.grant(r.grant.id)!);
  const before = Date.now();
  const input = messageInput({ text: "@Hark 干活" }) as EventInput;
  Object.assign(input, { channel: G1, mentions: [ctxMention(r.grant.id)] });
  await t.core.pipeline.fromInput(input, { source: { id: `user:${PEER}`, name: PEER, type: "user" }, by: PEER } as never, { action: "push", channels: ["ws"], reason: "测试" } as never);
  await new Promise((res) => setTimeout(res, 50));
  const frames = ws.frames.filter((f) => f.t === "presence") as unknown as PresenceFrame[];
  const e = frames.at(-1)?.typing.find((x) => x.id === ctxMention(r.grant.id));
  assert.ok(e?.work, "成员连接收到了它的工作状态");
  assert.equal(ctxWorkOf(e, Date.now()).state, "working");
  assert.ok((e.work.at ?? 0) >= before, "带这一回合最近一次动静的时间");
  assert.equal(e.topic, undefined, "群流里的 @ 不带议题");
  const board = agentBoard({ rooms: [{ channel: G1, ...frames.at(-1)! }], grants: [ctx.store.grant(r.grant.id)!], now: Date.now() });
  assert.deepEqual(board.rows.map((x) => [x.name, x.label, x.channel]), [["Hark", "工作中", G1]], "工作中的不再重复算空闲");
});

test("桥接回合在议题里: 取最近一次转发那条 @ 的议题", async () => {
  const t = chatCore([]);
  const put = (seq: number, topic?: number) => t.store.put({ id: `m${seq}`, seq, ts: 1, kind: "event", source: { id: "user:a", name: "a" }, channel: G1, priority: "happening", data: { title: "x", severity: "normal" }, ...(topic ? { topic } : {}) } as Envelope);
  const a = put(0), b = put(0, 7);
  assert.deepEqual(await turnTopic(t.core, [{ seq: a.seq, at: 1 }, { seq: b.seq, at: 2 }]), { topic: 7 });
  assert.deepEqual(await turnTopic(t.core, [{ seq: a.seq, at: 3 }, { seq: b.seq, at: 2 }]), {});
  assert.equal(bridgeLastAt([{ at: 5, done: 0 }, { at: 3, done: 9 }]), 9);
});

const NOW = 1_800_000_000_000;
const grant = (id: string, name: string, x: Partial<AgentBoardIn["grants"][number]> = {}): AgentBoardIn["grants"][number] => ({ id, name, scope: { kind: "room", channel: "g2" }, joined: NOW - 86_400_000, expires: NOW + 86_400_000, ...x });

test("agentBoard: 工作中 (含读写 Agent 自报) > 异常 > 在线 · 待命 > 空闲, 真人输入中与没接入, 过期的令牌不算", () => {
  const b = agentBoard({
    now: NOW,
    rooms: [
      {
        channel: "g1",
        typing: [
          { id: "ctx:a", name: "桥接甲", work: { state: "working", due: NOW + 60_000, live: "正在执行 跑测试", at: NOW - 5_000 }, topic: 3 },
          { id: "ctx:b", name: "读写乙", until: NOW + 60_000, seen: NOW - 1_000 },
          { id: "u_c", name: "真人丙", until: NOW + 5_000 },
          { id: "ctx:d", name: "桥接丁", work: { state: "working", due: NOW - 1 } },
          { id: "ctx:e", name: "桥接戊", work: { state: "failed", reason: "它回复出错" } },
        ],
        listening: [{ id: "k1", name: "巡群己", seen: NOW - 9_000 }],
      },
    ],
    grants: [grant("a", "桥接甲"), grant("f", "空闲庚", { used: NOW - 600_000 }), grant("g", "没接入辛", { joined: undefined }), grant("h", "过期壬", { expires: NOW - 1 })],
  });
  assert.deepEqual(
    b.rows.map((r) => [r.name, r.label]),
    [["读写乙", "工作中"], ["桥接甲", "工作中"], ["桥接丁", "超时"], ["桥接戊", "出错"], ["巡群己", "在线 · 待命"], ["空闲庚", "空闲"]],
  );
  const a = b.rows[1]!;
  assert.equal(a.text, "正在执行 跑测试");
  assert.equal(a.topic, 3);
  assert.equal(a.at, NOW - 5_000);
  assert.equal(b.rows[0]!.at, NOW - 1_000, "没带 at 时用端上收到的时间, 同组按最后活动新的在前");
  assert.equal(b.rows[2]!.text, ctxWorkOf({ work: { state: "working", due: NOW - 1 } }, NOW).reason, "到截止还在工作中就如实翻超时");
  assert.equal(b.rows[5]!.channel, "g2");
  assert.equal(b.rows[5]!.at, NOW - 600_000, "空闲的最后活动是令牌最近一次使用");
  assert.deepEqual(b.count, { working: 2, abnormal: 2, standby: 1, idle: 1 });
  assert.equal(agentBoardSummary(b.count), "2 工作中 · 2 异常 · 1 待命 · 1 空闲");
  assert.equal(agentBoardSummary({ working: 0, abnormal: 0, standby: 0, idle: 0 }), "还没有接入的 Agent");
});
