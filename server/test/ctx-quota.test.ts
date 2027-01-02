import assert from "node:assert/strict";
import { test } from "node:test";
import { AOP_POINTS, ctxMention, type CloudAccountQuota, type CtxAgentGroup, type CtxGrant, type EventData, type EventInput } from "@hx-aioa/protocol";
import { messageInput } from "../src/api-events";
import { quotaFailed, quotaSeen, resetQuotaReadings } from "../src/ctx/quota-watch";
import { handoffOf } from "../src/ctx/register";
import { CtxService } from "../src/ctx/service";
import { chatCore, said } from "./chat-core";
import { forwarded } from "./bridge-wait";

// #894: 额度越过预警线群里说一次 (回到线下再越线才再说); 用完时交接包存服务端, 同组有备用就切给剩得最多的并把卡住的那条转过去, 没有就说卡点
const ROOM = "2001";
const ISSUER = "u_in";
const GW = "gw";
const GROUP: CtxAgentGroup = { project: "HX-AIOA", purpose: "写代码", account: "主账号" };
const OTHER: CtxAgentGroup = { project: "HX-AIOA", purpose: "评审", account: "主账号" };

type Posted = { input: { channel?: string; kind: string; data: EventData }; source: { id: string } };
type Forwarded = { grant: CtxGrant; channel: string; seq: number; text: string };
type Aspect = { plugin: string; run: (x: never, next: () => Promise<unknown>) => Promise<unknown> };

function setup(extra: Record<string, Aspect> = {}) {
  resetQuotaReadings();
  const t = chatCore([ISSUER]);
  const ctx = new CtxService(t.sql, null, () => t.core);
  const posted: Posted[] = [];
  const forwarded: Forwarded[] = [];
  const forward = { plugin: "test", run: async (x: Forwarded) => (forwarded.push(x), { handled: true }) };
  const aspects = (p: string) => (p === "agent.mention.forward" ? [forward] : extra[p] ? [extra[p]] : []);
  const pipeline = { fromInput: async (input: Posted["input"], meta: { source: Posted["source"] }) => void posted.push({ input, source: meta.source }) };
  Object.assign(t.core, { ctx, pipeline, l2a: { aspects } });
  const agent = async (name: string, accountId: string, group?: CtxAgentGroup): Promise<CtxGrant> => {
    const r = await ctx.store.issue(ISSUER, { kind: "local", name, scope: { kind: "room", channel: ROOM }, perms: ["read"], mention: { mode: "all" }, ttlMs: 86_400_000 });
    ctx.store.update({ ...ctx.store.grant(r.grant.id)!, kind: "cloud-user", product: "hark", target: { gateway: GW, agentId: `a_${accountId}`, accountId, projectId: "p" }, ...(group ? { group } : {}) });
    return ctx.store.grant(r.grant.id)!;
  };
  const lines = () => posted.filter((p) => p.input.data.systemLine).map((p) => p.input.data.title);
  return { t, ctx, posted, forwarded, agent, lines };
}

const reading = (accountId: string, percent: number): CloudAccountQuota => ({ accountId, meters: [{ id: "daily", label: "今日额度", used: percent, limit: 100, unit: "token", percent }] });

test("切点登记: agent.quota.low / agent.quota.switch 在 AOP_POINTS, 服务端运行", () => {
  assert.equal(AOP_POINTS["agent.quota.low"].run, "server");
  assert.deepEqual(Object.keys(AOP_POINTS["agent.quota.switch"].output), ["to", "text", "skip"]);
});

test("额度低于阈值: 群里一行系统提示 (居中灰字, 不响铃), 每次越线只说一次, 回到线下再越线再说", async () => {
  const s = setup();
  await s.agent("甲", "acc_a", GROUP);
  await quotaSeen(s.t.core, ISSUER, GW, [reading("acc_a", 50)]);
  assert.deepEqual(s.lines(), [], "线下不说");
  await quotaSeen(s.t.core, ISSUER, GW, [reading("acc_a", 92)]);
  assert.deepEqual(s.lines(), ["甲 的今日额度已用 92%, 快用完了"]);
  const [p] = s.posted;
  assert.equal(p!.input.channel, ROOM);
  assert.equal(p!.source.id, "system:quota", "系统发, 不以 Agent 身份");
  await quotaSeen(s.t.core, ISSUER, GW, [reading("acc_a", 95)]);
  assert.equal(s.lines().length, 1, "同一次越线不再说");
  await quotaSeen(s.t.core, ISSUER, GW, [reading("acc_a", 30)]);
  await quotaSeen(s.t.core, ISSUER, GW, [reading("acc_a", 91)]);
  assert.deepEqual(s.lines().at(-1), "甲 的今日额度已用 91%, 快用完了", "回到线下后再越线再说");
  assert.equal(s.lines().length, 2);
});

test("额度耗尽, 同组有备用: 切给剩得最多的, 群里说已切给它, 交接包存服务端并带上, 卡住的那条转给它", async () => {
  const s = setup();
  const a = await s.agent("甲", "acc_a", GROUP);
  const b = await s.agent("乙", "acc_b", GROUP);
  await s.agent("丙", "acc_c", GROUP);
  await s.agent("丁", "acc_d", OTHER);
  // 读数: 乙剩 60, 丙剩 20, 丁 (别组) 剩 90
  await quotaSeen(s.t.core, ISSUER, GW, [reading("acc_b", 40), reading("acc_c", 80), reading("acc_d", 10)]);
  s.t.chats.setMemory(`handoff:${a.id}`, JSON.stringify({ progress: "", conclusions: "接口按 #877 的分组", todos: "", memory: "" }));
  const ev = said(s.t.store, ROOM, "@甲 把额度预警写完");
  await quotaFailed(s.t.core, { gid: a.id, seq: ev.seq, room: ROOM }, "upstream: quota exhausted for this account");
  assert.deepEqual(s.lines(), ["甲 额度用完, 已切给 乙, 交接包已带上"]);
  const saved = handoffOf(s.t.core, a)!;
  assert.match(saved.progress, /卡在: @甲 把额度预警写完/, "空段记下卡点, 存在服务端");
  assert.equal(saved.conclusions, "接口按 #877 的分组");
  const carried = handoffOf(s.t.core, b)!;
  assert.equal(carried.conclusions, "接口按 #877 的分组", "交接包带给接手的");
  assert.match(carried.progress, /卡在/);
  assert.equal(s.forwarded.length, 1);
  assert.equal(s.forwarded[0]!.grant.id, b.id);
  assert.equal(s.forwarded[0]!.seq, ev.seq);
  assert.match(s.forwarded[0]!.text, /^@甲 把额度预警写完\n\(这句话原本 @ 的是 甲, 甲 额度用完后转给了你\)$/, "只传信息, 加事实标注");
});

test("额度耗尽, 没有备用: 群里说卡点与交接包已保存; 同一次用完不重复; 不像额度用完的失败不管", async () => {
  const s = setup();
  const a = await s.agent("甲", "acc_a", GROUP);
  await s.agent("丁", "acc_d", OTHER);
  await quotaSeen(s.t.core, ISSUER, GW, [reading("acc_d", 10)]);
  const ev = said(s.t.store, ROOM, "@甲 跑一遍单测");
  await quotaFailed(s.t.core, { gid: a.id, seq: ev.seq, room: ROOM }, "网关连不上");
  assert.deepEqual(s.lines(), [], "别的失败不当用完");
  await s.t.chats.setMemory(`handoff:${a.id}`, JSON.stringify({ progress: "单测写到第 2 个", conclusions: "", todos: "", memory: "" }));
  await quotaSeen(s.t.core, ISSUER, GW, [reading("acc_a", 100)]);
  assert.deepEqual(s.lines(), ["甲 额度用完, 同组没有备用, 卡在: 单测写到第 2 个; 交接包已保存"]);
  assert.equal(handoffOf(s.t.core, a)!.progress, "单测写到第 2 个", "已有的交接包不改");
  await quotaSeen(s.t.core, ISSUER, GW, [reading("acc_a", 100)]);
  assert.equal(s.lines().length, 1, "同一次用完不重复");
  assert.equal(s.forwarded.length, 0);
  // 回合失败时卡在那条 @ 上, 空包记下卡点 (戊一个人一组)
  const b = await s.agent("戊", "acc_e", { ...OTHER, purpose: "部署" });
  const ev2 = said(s.t.store, ROOM, "@戊 合并前再看一眼");
  await quotaFailed(s.t.core, { gid: b.id, seq: ev2.seq, room: ROOM }, "余额不足");
  assert.equal(s.lines().at(-1), "戊 额度用完, 同组没有备用, 卡在: @戊 合并前再看一眼; 交接包已保存");
  assert.match(handoffOf(s.t.core, b)!.progress, /卡在: @戊 合并前再看一眼/);
});

test("切点共存: 插件可在 agent.quota.low 静默, 在 agent.quota.switch 改文案 (条件短路, 其余照 core)", async () => {
  const quiet = setup({ "agent.quota.low": { plugin: "q", run: async () => ({ skip: true }) } });
  await quiet.agent("甲", "acc_a", GROUP);
  await quiet.agent("乙", "acc_b", GROUP);
  await quotaSeen(quiet.t.core, ISSUER, GW, [reading("acc_a", 93)]);
  assert.deepEqual(quiet.lines(), []);
  const tag = { plugin: "t", run: (async (_x: never, next: () => Promise<{ text?: string }>) => ({ ...(await next()), text: `${(await next()).text} (已记录)` })) as never };
  const custom = setup({ "agent.quota.switch": tag });
  await custom.agent("甲", "acc_a", GROUP);
  await custom.agent("乙", "acc_b", GROUP);
  await quotaSeen(custom.t.core, ISSUER, GW, [reading("acc_b", 10), reading("acc_a", 100)]);
  assert.deepEqual(custom.lines(), ["甲 额度用完, 已切给 乙, 交接包已带上 (已记录)"]);
});

test("端到端: 真管线里 @甲 转给网关, 回调说额度用完, 同组的乙经桥接接手 (进乙自己的对话), 群里那行是系统提示", async () => {
  resetQuotaReadings();
  const t = chatCore([ISSUER]);
  const ctx = new CtxService(t.sql, null, () => t.core);
  const sent: { text: string; projectId?: string }[] = [];
  const gateway = { plugin: "test", run: async (x: { text: string; projectId?: string }) => (sent.push(x), { accountId: "acc", projectId: x.projectId, messageId: `m${sent.length}` }) };
  Object.assign(t.core, { ctx, config: { settings: async () => ({}) }, l2a: { aspects: (p: string) => (p === "agent.session.send" ? [gateway] : []) } });
  t.core.pipeline.onSaved = (ev) => ctx.onSaved(ev);
  // 系统提示行不带固定路由, 走规则引擎: 夹具的管线补一份空设置
  Object.assign(t.core.pipeline, { config: { rules: async () => [], settings: async () => ({}), tz: async () => "UTC" } });
  t.rooms.add(ROOM, ISSUER, "member");
  const join = async (name: string, accountId: string) => {
    const r = await ctx.store.issue(ISSUER, { kind: "cloud-user", name, product: "hark", scope: { kind: "room", channel: ROOM }, perms: ["read"], mention: { mode: "all" }, ttlMs: 86_400_000 });
    ctx.store.update({ ...ctx.store.grant(r.grant.id)!, target: { gateway: GW, agentId: `a_${accountId}`, accountId, projectId: `p_${accountId}` }, group: GROUP });
    ctx.store.join(ctx.store.grant(r.grant.id)!);
    return r.grant.id;
  };
  const a = await join("甲", "acc_a");
  const b = await join("乙", "acc_b");
  await quotaSeen(t.core, ISSUER, GW, [reading("acc_b", 30)]);
  const input = messageInput({ text: "@甲 把额度预警写完" }) as EventInput;
  Object.assign(input, { channel: ROOM, mentions: [ctxMention(a)] });
  const ev = await t.core.pipeline.fromInput(input, { source: { id: `user:${ISSUER}`, name: ISSUER, type: "user" }, by: ISSUER } as never);
  await forwarded(ctx, a, ev.seq);
  assert.equal(sent.length, 1);
  assert.equal(sent[0]!.projectId, "p_acc_a");
  const row = ctx.store.bridgeOf(a, ev.seq)!;
  await ctx.bridged(GW, row.mid, [], false, "quota exhausted");
  await quotaFailed(t.core, row, "quota exhausted");
  assert.equal(sent.length, 2, "卡住的那条转给乙");
  assert.equal(sent[1]!.projectId, "p_acc_b", "进乙自己的对话");
  assert.match(sent[1]!.text, /把额度预警写完/);
  assert.match(sent[1]!.text, /这句话原本 @ 的是 甲, 甲 额度用完后转给了你/);
  const line = t.store.since(0, 50).find((e) => e.kind === "event" && e.data.systemLine);
  assert.equal(line?.kind === "event" ? line.data.title : "", "甲 额度用完, 已切给 乙, 交接包已带上");
  assert.equal(line?.channel, ROOM);
  assert.ok(ctx.store.bridgeOf(b, ev.seq), "乙这边记了一回合转发");
});

// #1495: 越线判定不再扫最近事件; 额度系统行带去重键, 回收后按键点查恢复; 档位没变且状态在内存就不判
test("回收后恢复越线状态走去重键, 不扫群里最近消息; 档位没变不再读库", async () => {
  resetQuotaReadings();
  const t = chatCore([ISSUER]);
  const ctx = new CtxService(t.sql, null, () => t.core);
  Object.assign(t.core, { ctx, config: { settings: async () => ({}) }, l2a: { aspects: () => [] } });
  Object.assign(t.core.pipeline, { config: { rules: async () => [], settings: async () => ({}), tz: async () => "UTC" } });
  t.rooms.add(ROOM, ISSUER, "member");
  const r = await ctx.store.issue(ISSUER, { kind: "cloud-user", name: "甲", product: "hark", scope: { kind: "room", channel: ROOM }, perms: ["read"], mention: { mode: "all" }, ttlMs: 86_400_000 });
  ctx.store.update({ ...ctx.store.grant(r.grant.id)!, target: { gateway: GW, agentId: "a_acc_a", accountId: "acc_a", projectId: "p" } });
  const said = () => t.store.since(0, 50).filter((e) => e.kind === "event" && e.data.systemLine).length;
  await quotaSeen(t.core, ISSUER, GW, [reading("acc_a", 92)]);
  assert.equal(said(), 1, "越线说一次");
  let scans = 0;
  let keyed = 0;
  const store = t.core.store;
  const groupBefore = store.groupBefore.bind(store);
  const byPrefix = store.byDedupePrefix.bind(store);
  Object.assign(store, { groupBefore: (...a: Parameters<typeof groupBefore>) => (scans++, groupBefore(...a)), byDedupePrefix: (p: string) => (keyed++, byPrefix(p)) });
  resetQuotaReadings();
  await quotaSeen(t.core, ISSUER, GW, [reading("acc_a", 94)]);
  assert.equal(said(), 1, "回收后同一次越线不重复说");
  assert.equal(scans, 0, "不扫群里最近消息");
  assert.equal(keyed, 1, "按去重键点查一次");
  await quotaSeen(t.core, ISSUER, GW, [reading("acc_a", 96)]);
  assert.equal(keyed, 1, "档位没变不再读库");
});
