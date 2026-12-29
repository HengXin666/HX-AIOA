import assert from "node:assert/strict";
import { test } from "node:test";
import { AGENT_INIT_VERSION, CTX_BRIDGE_SLOTS, ctxMention, ctxQueueText, ctxWorkOf, type CtxGrantTarget, type CtxScope, type EventInput, type MentionDeliveries, type MsgCardPart, type Project } from "@hx-aioa/protocol";
import { messageInput } from "../src/api-events";
import { CTX_GRANT_ROUTES } from "../src/ctx/grants-api";
import type { WsContext } from "../src/ctx/grant-points";
import { CtxService } from "../src/ctx/service";
import { OWNER_UID, call, chatCore, memberWho } from "./chat-core";

// #723: 一次接入的范围 Agent 在范围内各群都能 @; 桥接时每群一个上游对话, 每把令牌最多 3 个群同时在跑, 其余先来先到排队
const WS = "w:team";
const ISSUER = "u_in";
const ROOMS = ["2001", "2002", "2003", "2004", "2005"] as const;
const [G1, G2, G3, G4, G5] = ROOMS;
const ROUTE_ROOM = { action: "push", channels: ["ws"], reason: "测试" } as const;
const ACCOUNT: CtxGrantTarget = { gateway: "gw", agentId: "a1", accountId: "acc", projectId: "p_connect" };
const proj: Project = { id: "j:a", workspace: WS, name: "j:a", access: "workspace", status: "active", createdBy: OWNER_UID, created: 1, ord: 0 };
const md = (text: string): MsgCardPart[] => [{ type: "markdown", text }];
const tick = () => new Promise((r) => setTimeout(r, 20));

type Sent = { gateway: string; accountId?: string; projectId?: string; title: string; text: string; mid: string };
type Admit = { plugin: string; run: (x: { channel: string; busy: string[]; slots: number }, next: () => Promise<{ admit: boolean }>) => Promise<{ admit: boolean }> };

type WsAspect = { plugin: string; run: () => Promise<{ list: WsContext[] }> };

function setup(admit: Admit[] = [], ws: WsAspect[] = []) {
  const t = chatCore([ISSUER]);
  const ctx = new CtxService(t.sql, null, () => t.core);
  const sent: Sent[] = [];
  const gw = { fail: false };
  let n = 0;
  const gateway = {
    plugin: "test",
    run: async (x: Omit<Sent, "mid">) => {
      if (gw.fail) throw new Error("网关挂了");
      const mid = `m${++n}`;
      // 只给账号不给对话时网关新开一个, 对话 id 按标题
      const projectId = x.projectId ?? (x.accountId ? `p:${x.title}` : undefined);
      sent.push({ ...x, mid });
      return { accountId: x.accountId, projectId, messageId: mid };
    },
  };
  Object.assign(t.core, { ctx, config: { settings: async () => ({}) }, l2a: { aspects: (p: string) => (p === "agent.session.send" ? [gateway] : p === "agent.bridge.admit" ? admit : p === "workspace.context" ? ws : []) } });
  t.core.pipeline.onSaved = (ev) => ctx.onSaved(ev);
  t.projects.ensureWorkspace({ id: WS, name: "团队", createProject: "anyone", builtin: false, ord: 1 });
  t.projects.joinWorkspace(WS, ISSUER, "member");
  t.projects.ensureProject(proj);
  ROOMS.forEach((ch, i) => t.projects.place(ch, "j:a", i));
  const grant = async (target: CtxGrantTarget, scope: CtxScope = { kind: "project", id: "j:a" }) => {
    const r = await ctx.store.issue(ISSUER, { kind: "cloud-user", name: "Hark", product: "hark", scope, perms: ["read"], mention: { mode: "all" }, ttlMs: 86_400_000 });
    ctx.store.update({ ...ctx.store.grant(r.grant.id)!, target, delivered: 1, told: { [target.projectId ?? "@current"]: { v: AGENT_INIT_VERSION } } }); // 收过最新版初始化 (#2350)
    ctx.store.join(ctx.store.grant(r.grant.id)!);
    return r.grant.id;
  };
  const say = async (channel: string, id: string, text: string) => {
    const input = messageInput({ text: `@Hark ${text}` }) as EventInput;
    Object.assign(input, { channel, mentions: [ctxMention(id)] });
    const ev = await t.core.pipeline.fromInput(input, { source: { id: `user:${ISSUER}`, name: ISSUER, type: "user" }, by: ISSUER } as never, ROUTE_ROOM);
    await tick();
    return (ev as { seq: number }).seq;
  };
  const state = (id: string, seq: number) => ctx.store.bridgeOf(id, seq)?.state;
  const status = async (channel: string, seq: number) => ((await call(t.core, CTX_GRANT_ROUTES, memberWho(ISSUER), "GET", `/api/v1/chats/${channel}/mentions/${seq}`)).body as MentionDeliveries).items[0]!;
  const roomText = (channel: string) => JSON.stringify(t.store.groupBefore(channel, Number.MAX_SAFE_INTEGER, 50));
  return { ...t, ctx, sent, gw, grant, say, state, status, roomText };
}

test("范围令牌: 范围内各群都能 @, 每群在同一账号下各开一个对话 (标题带群名), 再 @ 进同一个", async () => {
  const t = setup();
  const id = await t.grant(ACCOUNT);
  await t.say(G1, id, "一");
  await t.ctx.bridged("gw", "m1", md("好"), true);
  await t.ctx.bridgeEnd("gw", "m1");
  await t.say(G1, id, "二");
  await t.say(G2, id, "三");
  assert.deepEqual(
    t.sent.map((s) => [s.accountId, s.projectId ?? "", s.title]),
    [
      ["acc", "", `Hark · ${G1}`],
      ["acc", `p:Hark · ${G1}`, `Hark · ${G1}`],
      ["acc", "", `Hark · ${G2}`],
    ],
    "第一次新开, 之后进该群的对话; 别的群另开, 不进接入时的对话",
  );
  assert.deepEqual({ ...t.ctx.store.session(id, G2) }, { accountId: "acc", projectId: `p:Hark · ${G2}` });
});

test("单群令牌照旧进接入时的对话, 不新开", async () => {
  const t = setup();
  const id = await t.grant(ACCOUNT, { kind: "room", channel: G1 });
  await t.say(G1, id, "一");
  assert.deepEqual(t.sent.map((s) => [s.projectId, s.title]), [["p_connect", "Hark"]]);
});

test(`调度: 最多 ${CTX_BRIDGE_SLOTS} 个群同时在跑, 第 4 个群排队 (回合卡与状态行写排第几, 投递状态写原因), 坑位空出来先来先到放行`, async () => {
  const t = setup();
  const id = await t.grant(ACCOUNT);
  await t.say(G1, id, "一");
  await t.say(G2, id, "二");
  await t.say(G3, id, "三");
  const q4 = await t.say(G4, id, "四");
  const q5 = await t.say(G5, id, "五");
  assert.equal(t.sent.length, 3, "只转了 3 个群");
  assert.deepEqual([t.state(id, q4), t.state(id, q5)], ["queued", "queued"]);
  assert.match(t.roomText(G4), new RegExp(ctxQueueText(1)), "第 4 个群的回合卡写排队中 第1");
  assert.match(t.roomText(G5), new RegExp(ctxQueueText(2)));
  const w = t.ctx.workEntries(G4)[0]!;
  assert.deepEqual([ctxWorkOf(w, Date.now()).state, w.work?.live], ["working", ctxQueueText(1)], "工作轨写排队中");
  const s4 = await t.status(G4, q4);
  assert.equal(s4.state, "forwarded");
  assert.match(s4.reason ?? "", /排队中 第1/);
  // 同群在跑时再 @: 不占新坑位, 直接进同一个对话 (网关并成一回合)
  await t.say(G2, id, "二补充");
  assert.equal(t.sent.length, 4);
  assert.equal(t.sent[3]!.projectId, `p:Hark · ${G2}`);
  // 排着队的群再 @: 跟在后面排, 位次不变
  const q4b = await t.say(G4, id, "四补充");
  assert.equal(t.state(id, q4b), "queued");
  assert.equal(t.sent.length, 4);
  // G1 回完 (回调到了, 不再等): 坑位空出来, 排头 G4 两条按顺序转出, G5 升到第 1
  await t.ctx.bridged("gw", "m1", md("一好了"), true);
  await tick();
  assert.deepEqual(
    t.sent.slice(4).map((s) => [s.title, s.text.split("\n").find((l) => l.includes("在群「"))!.split(": ").at(-1)]),
    [
      [`Hark · ${G4}`, "四"],
      [`Hark · ${G4}`, "四补充"],
    ],
  );
  assert.equal(t.sent[5]!.projectId, `p:Hark · ${G4}`, "同群第二条进第一条新开的对话");
  assert.deepEqual([4, 5].map((i) => t.sent[i]!.text.startsWith("你是 HX-AIOA")), [true, false], "新开对话先带初始化说明, 同一对话之后不再带 (#2061)");
  assert.deepEqual([t.state(id, q4), t.state(id, q4b), t.state(id, q5)], ["forwarded", "forwarded", "queued"]);
  assert.match(t.roomText(G5), new RegExp(ctxQueueText(1)), "G5 位次更新");
});

test("调度: 转发失败与超时都放出坑位", async () => {
  const t = setup();
  const id = await t.grant(ACCOUNT);
  for (const ch of [G1, G2, G3]) await t.say(ch, id, ch);
  const q = await t.say(G4, id, "四");
  assert.equal(t.state(id, q), "queued");
  await t.ctx.bridged("gw", "m2", [], false, "boom");
  await tick();
  assert.equal(t.state(id, q), "forwarded", "G2 回复出错落定后 G4 放行");
});

test("插话合并按群分开: 群 B 的回复不会把群 A 还在等的转发标成已回复", async () => {
  const t = setup();
  const id = await t.grant(ACCOUNT);
  const a = await t.say(G1, id, "甲");
  const b = await t.say(G2, id, "乙");
  await t.ctx.bridged("gw", "m2", md("乙好了"), true);
  assert.deepEqual([t.state(id, a), t.state(id, b)], ["forwarded", "watching"]);
});

test("共用一个对话的接法 (没选账号) 只有 1 个坑位", async () => {
  const t = setup();
  const id = await t.grant({ gateway: "gw", agentId: "a1" });
  await t.say(G1, id, "一");
  const q = await t.say(G2, id, "二");
  assert.equal(t.sent.length, 1);
  assert.equal(t.state(id, q), "queued");
});

// 主人 (2026-12-20, #854): "我希望不再每次都注入, 而是只在开头第一次初始化的时候才注入, 特别是桥接模式这一块。" 工作区与范围两段只在新开上游对话时带
const WS_HEAD = "- 工作区, 按任务自己挑:";
const SCOPE_MARK = "的范围 Agent";
const AIOA: WsContext = { name: "HX-AIOA", host: "本机", path: "/x", profile: "hx-aioa" };
const HOME: WsContext = { name: "HX-Home", host: "VPS", path: "/h", profile: "hx-home" };
function wsSetup() {
  const list = { cur: [AIOA] };
  const mints: boolean[] = [];
  const t = setup([], [{ plugin: "test", run: async (x?: { mint?: boolean }) => (mints.push(!!x?.mint), { list: list.cur }) } as unknown as WsAspect]);
  const has = (i: number) => [t.sent[i]!.text.includes(WS_HEAD), t.sent[i]!.text.includes(SCOPE_MARK)];
  return { ...t, list, mints, has };
}

test("工作区与范围两段: 新开对话 (群里第一次 @) 两段都带, 同一对话再 @ 只有一行; 加了工作区也不再带; 别的群新开对话两段都带", async () => {
  const t = wsSetup();
  const id = await t.grant(ACCOUNT);
  await t.say(G1, id, "一");
  await t.say(G1, id, "二");
  t.list.cur = [AIOA, HOME];
  await t.say(G1, id, "三");
  await t.say(G2, id, "四");
  await t.say(G1, id, "五");
  assert.deepEqual(
    [0, 1, 2, 3, 4].map(t.has),
    [
      [true, true],
      [false, false],
      [false, false],
      [true, true],
      [false, false],
    ],
  );
  assert.deepEqual([1, 2, 4].map((i) => t.sent[i]!.text.split("\n").length), [1, 1, 1], "同一对话只剩一行群消息");
  assert.ok(t.sent[3]!.text.includes("HX-Home"), "新开对话带的是当时的列表");
  assert.deepEqual([t.sent[1]!.projectId, t.sent[4]!.projectId], [t.sent[2]!.projectId, t.sent[2]!.projectId], "G1 一直是同一对话");
  assert.deepEqual(t.mints, [false, false], "只有两次新开对话读列表, 都不铸绑定");
});

test("新开对话那次发送失败: 没记下对话, 下次仍是新开, 照带两段", async () => {
  const t = wsSetup();
  const id = await t.grant(ACCOUNT);
  t.gw.fail = true;
  await t.say(G1, id, "一");
  t.gw.fail = false;
  await t.say(G1, id, "二");
  assert.deepEqual(t.has(t.sent.length - 1), [true, true]);
});

test("单群令牌: 进接入时的对话不带工作区, 没有范围一段; 改了目标 (还没对话) 要新开对话的不发 (#2107 新对话没收过接入说明)", async () => {
  const t = wsSetup();
  const id = await t.grant(ACCOUNT, { kind: "room", channel: G1 });
  await t.say(G1, id, "一");
  await t.say(G1, id, "二");
  const { projectId: _p, ...moved } = { ...ACCOUNT, accountId: "acc2" };
  t.ctx.store.update({ ...t.ctx.store.grant(id)!, target: moved });
  await t.say(G1, id, "三");
  assert.deepEqual([0, 1].map(t.has), [[false, false], [false, false]]);
  assert.equal(t.sent[0]!.projectId, "p_connect");
  assert.equal(t.sent.length, 2, "新开对话一个字不发");
  assert.match(t.ctx.store.grant(id)!.stale!.why, /接入说明送到的对话已不在/, "老令牌没记 anchor, 接入目标的对话被清掉就是失锚");
});

test("只给了 Agent 没有账号 (发到 Agent 当前对话): 接入时已初始化, 不带两段", async () => {
  const t = wsSetup();
  const id = await t.grant({ gateway: "gw", agentId: "a1" });
  await t.say(G1, id, "一");
  assert.deepEqual(t.has(0), [false, false]);
  assert.deepEqual(t.mints, [], "不读列表");
});

test("切点 agent.bridge.admit: 插件能改坑位, 别的令牌交给下一层", async () => {
  const seen: number[] = [];
  const t = setup([{ plugin: "wide", run: async (x, next) => (seen.push(x.slots), x.busy.length < 5 ? { admit: true } : next()) }]);
  const id = await t.grant(ACCOUNT);
  for (const ch of ROOMS) await t.say(ch, id, ch);
  assert.equal(t.sent.length, 5, "插件放宽到 5 个");
  assert.ok(seen.every((s) => s === CTX_BRIDGE_SLOTS), "core 给的坑位数是 3");
});
