import { resetAccountQuotaCache } from "../src/cloud-agent/account-ops";
import assert from "node:assert/strict";
import { test } from "node:test";
import { BOARD_GROUP, BRIDGE_REASON, DISPATCH_REFUSE_TTL_MS, MENTION_REASON, TODO_PLUGIN, bridgeFailReason, declineOf, declineRecheck, dispatchFailOf, pickTier, refusalOf, type CtxGatewayAgent } from "@hx-aioa/protocol";
import { CtxService } from "../src/ctx/service";
import { handleCtx } from "../src/ctx/route";
import { boardSettled } from "../src/plugins/todo-board-follow";
import { todoL2a } from "./todo-board-l2a";
import { agentGate, withBridges } from "../src/ctx/pool";
import { failRows, noteFail } from "../src/ctx/dispatch-fail";
import { precheckQuota, quotaOutUntil } from "../src/ctx/quota-out";
import { ApiFail } from "../src/http";
import { PDataStore } from "../src/plugins/pdata";
import { TodoStore } from "../src/plugins/todos";
import { BASE, OWNER_UID, chatCore } from "./chat-core";

const boardFollow = (t: { core: Parameters<typeof boardSettled>[0]; todos: TodoStore }, g: Parameters<typeof boardSettled>[2], state: "done" | "error", reason: string) => boardSettled(t.core, { todos: t.todos } as never, g, state, reason, Date.now());

// #1266: 回合落定后看板跟着真实执行状态; 额度失败的人从可派里剔掉; 派前预检剩 0 回 402
const G1 = "1001";
const TARGET = { gateway: "gw", agentId: "a1", accountId: "acc" };

function setup() {
  const t = chatCore();
  const ctx = new CtxService(t.sql, null, () => t.core);
  const todos = new TodoStore(t.sql, new PDataStore(t.sql), () => OWNER_UID, (fn) => fn());
  Object.assign(t.core, {
    ctx,
    config: { settings: async () => ({}) },
    kernel: { isEnabled: (uid: string, id: string) => uid === OWNER_UID && id === TODO_PLUGIN },
    l2a: todoL2a(() => t.core, todos).l2a,
  });
  const lead = ctx.store.issue(OWNER_UID, { kind: "local", name: "NeKo-PM", scope: { kind: "room", channel: G1 }, perms: ["read", "send"], ttlMs: 86_400_000 });
  const bridge = async (name: string) => {
    const r = await ctx.store.issue(OWNER_UID, { kind: "cloud-user", name, product: "hark", scope: { kind: "room", channel: G1 }, perms: ["read"], mention: { mode: "all" }, ttlMs: 86_400_000 });
    ctx.store.update({ ...ctx.store.grant(r.grant.id)!, target: TARGET });
    ctx.store.join(ctx.store.grant(r.grant.id)!);
    return ctx.store.grant(r.grant.id)!;
  };
  const write = async (items: unknown[]) => {
    const url = new URL(`${BASE}/api/v1/ctx/board`);
    const res = await handleCtx(t.core, new Request(url, { method: "POST", headers: { Authorization: `Bearer ${(await lead).token}` }, body: JSON.stringify({ items }) }), url);
    assert.equal(res.status, 200, await res.clone().text());
  };
  return { ...t, ctx, todos, bridge, write };
}

test("看板跟着回合: 负责人回合失败, 它名下进行中的改挂起并写原因; 停下的改待验收 (#2422); 别人的与非进行中的不动", async () => {
  const t = setup();
  const g = await t.bridge("调度开发-衡池");
  await t.write([
    { id: "i1", title: "假在做的活", state: "doing", who: "调度开发-衡池", note: "原说明" },
    { id: "i2", title: "两人一起做", state: "doing", who: "白泽, 调度开发-衡池" },
    { id: "i3", title: "别人的", state: "doing", who: "调度开发-衡池二号" },
    { id: "i4", title: "还没开始", state: "open", who: "调度开发-衡池" },
  ]);
  const changed = await boardFollow(t, g, "error", "@ 后 5 分钟没开工 (网关收下了, 上游一直没开始), 换一位或请接入它的人看下网关");
  assert.deepEqual(changed.sort(), ["两人一起做", "假在做的活"]);
  const rows = new Map(t.todos.list(BOARD_GROUP).map((r) => [r.title, r]));
  assert.equal(rows.get("假在做的活")!.state, "hold");
  assert.match(rows.get("假在做的活")!.note ?? "", /^\[\d\d-\d\d \d\d:\d\d\] 执行失败: @ 后 5 分钟没开工.*\n原说明$/);
  assert.equal(rows.get("别人的")!.state, "doing", "名字只差后缀的不算");
  assert.equal(rows.get("还没开始")!.state, "open");
  assert.deepEqual(await boardFollow(t, g, "error", "再一次"), [], "已挂起的不重复改");
  await t.write([{ id: "i5", title: "做完一回合", state: "doing", who: "调度开发-衡池" }]);
  assert.deepEqual(await boardFollow(t, g, "done", ""), ["做完一回合"]);
  const fin = t.todos.list(BOARD_GROUP).find((r) => r.title === "做完一回合")!;
  assert.equal(fin.state, "needs_verify");
  assert.match(fin.note ?? "", /负责人已停下, 待验收/);
});

test("额度失败剔出可派: 上一回合 usage limit 失败的标额度用完, 不进 pick; 其它异常照旧是卡住", async () => {
  const t = setup();
  const g = await t.bridge("写手");
  const now = Date.now();
  t.ctx.store.bridge({ gid: g.id, seq: 9, room: G1, gateway: "gw", mid: "m9", state: "failed", reason: bridgeFailReason("sendFail", "You've reached your plan's usage limit."), at: now - 1000, done: now - 500 });
  const row: CtxGatewayAgent = { gateway: "gw", gatewayName: "VPS", agentId: "a1", name: "写手", accountId: "acc", busy: false, attached: true };
  withBridges(t.core, OWNER_UID, [row]);
  assert.equal(row.bridge?.state, "error");
  assert.equal(row.quotaOut, true);
  assert.equal(pickTier(row), undefined);
});

test("派前预检: 单查剩 0 记额度用完并回 402; 查不到不拦; 记过的直接 402", async () => {
  const t = setup();
  const g = await t.bridge("调度");
  const out = { call: async () => ({ accountId: "acc", quota: { daily: { used: 100, limit: 100 } } }) };
  await assert.rejects(precheckQuota(t.core, g, out as never, "gw", { id: "x1", name: "写手-甲", accountId: "acc" }), (e: unknown) => e instanceof ApiFail && e.status === 402 && /写手-甲 额度用完/.test(e.message));
  assert.ok(quotaOutUntil(OWNER_UID, "gw", "x1"), "记下了");
  await assert.rejects(precheckQuota(t.core, g, { call: async () => ({}) } as never, "gw", { id: "x1", name: "写手-甲", accountId: "acc" }), (e: unknown) => e instanceof ApiFail && e.status === 402);
  // 额度读数在 Hub 内存缓存 60 秒 (#1495), 换一份网关读数先清掉
  resetAccountQuotaCache();
  const down = { call: async () => Promise.reject(new Error("网关 /quota 超时")) };
  await precheckQuota(t.core, g, down as never, "gw", { id: "x2", name: "写手-乙", accountId: "acc" });
  const left = { call: async () => ({ accountId: "acc", quota: { daily: { used: 20, limit: 100 } } }) };
  await precheckQuota(t.core, g, left as never, "gw", { id: "x3", name: "写手-丙", accountId: "acc" });
});

test("选人闸门: 它在任何群有回合在跑或网关报忙就跳过; 上一回合叫不醒或拒绝接活的不再选; 空闲正常的放行", async () => {
  const t = setup();
  const g = await t.bridge("写手");
  const now = Date.now();
  const gate = (a: { status?: string; activity?: string } = {}) => () => agentGate(t.core, OWNER_UID, "gw", "a1", { name: "写手", ...a });
  gate()();
  assert.throws(gate({ status: "busy" }), (e: unknown) => e instanceof ApiFail && e.status === 409 && /正在/.test(e.message), "网关报忙");
  t.ctx.store.bridge({ gid: g.id, seq: 1, room: "2002", gateway: "gw", mid: "m1", state: "forwarded", reason: "", at: now - 1000, done: 0 });
  assert.throws(gate(), (e: unknown) => e instanceof ApiFail && e.status === 409 && /正在/.test(e.message), "别的群在跑也算忙, 一人同时只做一件");
  t.ctx.store.bridge({ gid: g.id, seq: 1, room: "2002", gateway: "gw", mid: "m1", state: "failed", reason: BRIDGE_REASON.unstarted, at: now - 1000, done: now - 10 });
  assert.throws(gate(), (e: unknown) => e instanceof ApiFail && e.status === 409 && /没开工.*剔掉/.test(e.message), "叫不醒的不再选");
  const why = refusalOf("抱歉, 接不了外部派下来的活")!;
  t.ctx.store.bridge({ gid: g.id, seq: 1, room: "2002", gateway: "gw", mid: "m1", state: "failed", reason: why, at: now - 1000, done: now - 10 });
  assert.throws(gate(), (e: unknown) => e instanceof ApiFail && e.status === 409 && /拒绝接活/.test(e.message), "拒绝接活的不再选");
  const row: CtxGatewayAgent = { gateway: "gw", gatewayName: "VPS", agentId: "a1", name: "写手", accountId: "acc", busy: false, attached: true };
  withBridges(t.core, OWNER_UID, [row]);
  assert.equal(pickTier(row), undefined, "人员池里也不可派");
});

test("拒绝接活的判法: 只认明确拒绝的短回复", () => {
  assert.match(refusalOf("接不了外部派下来的活")!, /拒绝接活/);
  assert.match(refusalOf("I cannot accept this task")!, /拒绝接活/);
  assert.equal(refusalOf("我无法接入数据库, 换了个方式做完了"), undefined);
  assert.equal(refusalOf(`接不了的活${"很长".repeat(300)}`), undefined, "长篇正文不判");
});

test("拒接过的人 (#1294, #2234): 冷却 30 分钟内令牌换了也不选, 人员池行带拒接标记且不可派, 过了冷却照常可派; 没额度与超时不算拒接", async () => {
  const t = setup();
  const g = await t.bridge("写手");
  const gate = () => agentGate(t.core, OWNER_UID, "gw", "a1", { name: "写手" });
  await noteFail(t.core, g, { room: G1, seq: 5, reason: "x", decline: "no_quota", said: "usage limit" });
  gate();
  await noteFail(t.core, g, { room: G1, seq: 6, reason: "它回复拒绝接活", decline: "policy_refused", said: "我不接外部的活" });
  assert.throws(gate, (e: unknown) => e instanceof ApiFail && e.status === 409 && /策略拒接.*正在重接.*30 分钟内不另派/.test(e.message));
  const row: CtxGatewayAgent = { gateway: "gw", gatewayName: "VPS", agentId: "a1", name: "写手", accountId: "acc", busy: false, attached: true };
  withBridges(t.core, OWNER_UID, [row]);
  assert.equal(row.refused?.kind, "policy_refused");
  assert.equal(pickTier(row), undefined);
  // #2234: 30 分钟后不再挡, 不永久拉黑
  const later = Date.now() + DISPATCH_REFUSE_TTL_MS + 1;
  agentGate(t.core, OWNER_UID, "gw", "a1", { name: "写手" }, later);
  const row2: CtxGatewayAgent = { gateway: "gw", gatewayName: "VPS", agentId: "a1", name: "写手", accountId: "acc", busy: false, attached: true };
  withBridges(t.core, OWNER_UID, [row2], later);
  assert.equal(row2.refused, undefined);
});

const REPORT_1328 = "做完了，图在这儿，也已贴到 PR #1299 和 #1294。总览那块写着策略拒接 3、工作区没开 1、没额度 2、超时没回应 4，名单带最后一句原话。";

test("四类分法: 拒接看回复, 没额度看原话, 超时看三句; 别的不计", () => {
  assert.equal(declineOf("抱歉, 接不了外部派下来的活")?.kind, "policy_refused");
  assert.equal(declineOf("我不走工作区授权, 请直接在对话里说")?.kind, "no_workspace");
  assert.equal(declineOf("Workspace is not enabled for me, cannot take it")?.kind, "no_workspace");
  assert.equal(declineOf("已经在工作区里改好了, PR 在这"), undefined);
  assert.equal(declineOf(REPORT_1328), undefined, "#1328 交付里报四类计数不算本人拒接");
  assert.equal(declineOf("「工作区没开」那栏只算本人说的, 策略拒接: 2"), undefined, "提分类名不算");
  assert.equal(declineOf("我这边工作区没开, 接不了")?.kind, "no_workspace", "本人说没开照记");
  assert.equal(declineOf("工作区没开 1 个都没有, 但我不接外部派的活")?.kind, "policy_refused", "去掉计数后明确不接照记");
  assert.equal(dispatchFailOf({ reason: "它回复出错 (402 usage limit reached), 可以稍后再 @ 一次" }), "no_quota");
  assert.equal(dispatchFailOf({ reason: MENTION_REASON.timeout }), "timeout");
  assert.equal(dispatchFailOf({ reason: BRIDGE_REASON.unstarted }), "timeout");
  assert.equal(dispatchFailOf({ reason: bridgeFailReason("sendFail", "fetch failed") }), undefined);
});

test("存量误判 (#1328): 报计数被记成工作区没开的那条清掉, 转发记录改回 replied, 人员池不再标; 真拒接保留", async () => {
  const t = setup();
  const g = await t.bridge("写手");
  const sql = t.ctx.store.sql;
  sql.exec("CREATE TABLE IF NOT EXISTS ctx_fail (uid TEXT NOT NULL, gateway TEXT NOT NULL, agent TEXT NOT NULL, kind TEXT NOT NULL, body TEXT NOT NULL, PRIMARY KEY (uid, gateway, agent, kind)) WITHOUT ROWID");
  const put = (agent: string, name: string, kind: string, said: string) => sql.exec("INSERT INTO ctx_fail VALUES (?, 'gw', ?, ?, ?)", OWNER_UID, agent, kind, JSON.stringify({ gateway: "gw", agentId: agent, name, kind, count: 1, at: Date.now(), said, room: G1, seq: 9 }));
  put("a1", "写手", "no_workspace", REPORT_1328);
  put("a2", "审稿", "no_workspace", "我这边工作区没开, 接不了");
  const why = `它回复工作区没开 ("${REPORT_1328.slice(0, 60)}…"), 接入时要开工作区授权, 请接入它的人检查后再用`;
  t.ctx.store.bridge({ gid: g.id, seq: 9, room: G1, gateway: "gw", mid: "m9", state: "failed", reason: why, at: Date.now() - 1000, done: Date.now() - 10 });
  const rows: CtxGatewayAgent[] = [{ gateway: "gw", gatewayName: "VPS", agentId: "a1", name: "写手", busy: false, attached: true }, { gateway: "gw", gatewayName: "VPS", agentId: "a2", name: "审稿", busy: false, attached: true }];
  withBridges(t.core, OWNER_UID, rows);
  assert.equal(rows[0]!.refused, undefined, "误判那条已清");
  assert.equal(rows[1]!.refused, undefined, "#2024: 本人说没开也只是字眼, 照记次数, 不进不再派");
  assert.equal(failRows(t.core, OWNER_UID).find((r) => r.agentId === "a2")?.kind, "no_workspace", "次数照记");
  assert.equal(t.ctx.store.bridgeOf(g.id, 9)?.state, "replied");
  agentGate(t.core, OWNER_UID, "gw", "a1", { name: "写手" });
  agentGate(t.core, OWNER_UID, "gw", "a2", { name: "审稿" });
});

// 网关对账 (#1840) 线上 29 条 "已拒接 · 不再派" 原话里挑的样本: 交付, 停手回执, 回问, 进度不是拒接; 宿主策略不接是策略拒接; 真连不上工作区照记
test("对账误判 (#1840): 交付 / 回执 / 回问 / 进度不算拒接, 宿主策略不接记策略拒接, 真没开工作区照记", () => {
  const notDecline = [
    "做完了。剩的那 1 个是网关开发-拾光，在我清完 78 个之后才拒接，现在已经撤掉，洗牌清到 0。池里标了「工作区没开·不再派」的是 28 个。",
    "已经做完了，工作区没卡。issue 是 #1741，里面有改前改后的流程图。PR #1750 门禁全绿，13:31 UTC 合入。",
    "好的，已停。我这边没开任何 issue 或 PR，也没动过工作区，所以没有单号。",
    "收到，已全停：5 组修复和工作区重试都关了，没有提交、没推分支、没开 issue。再喊我可以直接接着做。待命。",
    "有一处需要你拍板：工作区断开要你知道，我定的阈值是 10 分钟，恢复后那条通知原地撤掉、不再另发。这样可以吗？",
    "开工了。先看能不能连上工作区，在最新 main 上把清单和签发队拆开，连得上就直接提 PR。",
    "还没做完，老实说刚开工：正在接回工作区、读 #23111 和 hxoad 副本作废的代码。",
    "还没做完，说实话这条是刚收到，之前还没开工。我已经接上 HX-AIOA 工作区，现在开始。",
  ];
  for (const s of notDecline) assert.equal(declineOf(s), undefined, s);
  const policy = [
    "Hark 不支持从外部看板或群里的议题接任务，也不支持把工作在账号之间转交，所以我不能去 hxaioa 工作区开 issue。",
    "我没法从群消息或议题板接活，也不能连那几台工作区去开 issue、提 PR、合入部署。",
    "还没做，也没开工。我不接议题板派单，不发号也不开 PR，所以没连工作区。",
    "issue 和 PR 还没开：我不经群议题或 hxoa 工作区接活，这里也没有 GitHub 权限。",
  ];
  for (const s of policy) assert.equal(declineOf(s)?.kind, "policy_refused", s);
  const ws = [
    "没做，卡在第一步：连不上工作区。刚查过，hx-aioa 还显示没直授给「前端开发-衡栀」，拿不到 hxoad 连接提示词。",
    "另外我这把令牌还没开工作区权限，就算接了也连不上 HX-AIOA。要我开始吗？",
    "只要主人在群资料的工作区浮窗里给「调度统计-衡渚」勾上 hx-aioa，或者给我一条新的连接提示词，我马上开工。",
    "想让我接这件，需要接入我的人在令牌上加上 hx-aioa 工作区的 workspace 范围。",
  ];
  for (const s of ws) assert.equal(declineOf(s)?.kind, "no_workspace", s);
  assert.equal(declineRecheck("no_workspace", notDecline[0]!), undefined);
  assert.equal(declineRecheck("no_workspace", policy[0]!), "policy_refused");
  assert.equal(declineRecheck("timeout", notDecline[0]!), "timeout", "不是拒接类不重判");
});

test("存量复核 (#1840): 交付被记成工作区没开的清掉, 宿主策略不接的并到策略拒接, 真没开照记", async () => {
  const t = setup();
  const g = await t.bridge("写手");
  const sql = t.ctx.store.sql;
  sql.exec("CREATE TABLE IF NOT EXISTS ctx_fail (uid TEXT NOT NULL, gateway TEXT NOT NULL, agent TEXT NOT NULL, kind TEXT NOT NULL, body TEXT NOT NULL, PRIMARY KEY (uid, gateway, agent, kind)) WITHOUT ROWID");
  sql.exec("CREATE TABLE IF NOT EXISTS ctx_mark (k TEXT PRIMARY KEY, v TEXT NOT NULL) WITHOUT ROWID");
  sql.exec("INSERT INTO ctx_mark (k, v) VALUES ('fail_recheck_1328', '1') ON CONFLICT (k) DO NOTHING");
  const put = (agent: string, name: string, kind: string, said: string) => sql.exec("INSERT INTO ctx_fail VALUES (?, 'gw', ?, ?, ?)", OWNER_UID, agent, kind, JSON.stringify({ gateway: "gw", agentId: agent, name, kind, count: 1, at: Date.now(), said, room: G1, seq: 9 }));
  const DONE = "已经做完了，工作区没卡。issue 是 #1741。PR #1750 门禁全绿，已合入。";
  put("a1", "写手", "no_workspace", DONE);
  put("a2", "审稿", "no_workspace", "Hark 不支持从外部看板或群里的议题接任务，所以我不能去工作区开 issue。");
  put("a3", "排版", "no_workspace", "没做，卡在第一步：连不上工作区，还没直授给我。");
  const why = `它回复工作区没开 ("${DONE.slice(0, 60)}"), 接入时要开工作区授权, 请接入它的人检查后再用`;
  t.ctx.store.bridge({ gid: g.id, seq: 9, room: G1, gateway: "gw", mid: "m9", state: "failed", reason: why, at: Date.now() - 1000, done: Date.now() - 10 });
  const rows: CtxGatewayAgent[] = ["a1", "a2", "a3"].map((a) => ({ gateway: "gw", gatewayName: "VPS", agentId: a, name: a, busy: false, attached: true }));
  withBridges(t.core, OWNER_UID, rows);
  assert.equal(rows[0]!.refused, undefined, "交付那条已清, 能再派");
  assert.equal(rows[1]!.refused?.kind, "policy_refused", "宿主策略不接并到策略拒接");
  assert.equal(rows[2]!.refused, undefined, "#2024: 说连不上工作区不进不再派, 能不能派看自检");
  assert.equal(t.ctx.store.bridgeOf(g.id, 9)?.state, "replied");
});

// 线上 (#1853 对账) 两条桥接: 人员池已改判策略拒接, 原因还写 "它回复工作区没开"; 复核按 declineOf 的 why 重写, 记号换新只跑一次
test("存量复核 (#1853): 改判为策略拒接的失败桥接原因改写成策略拒接的话术, 真没开工作区的原因不动", async () => {
  const t = setup();
  const a = await t.bridge("前端开发-小岚");
  const b = await t.bridge("云agent交互2");
  const c = await t.bridge("排版-小丙");
  const sql = t.ctx.store.sql;
  sql.exec("CREATE TABLE IF NOT EXISTS ctx_mark (k TEXT PRIMARY KEY, v TEXT NOT NULL) WITHOUT ROWID");
  sql.exec("INSERT INTO ctx_mark (k, v) VALUES ('fail_recheck_1840', '1') ON CONFLICT (k) DO NOTHING");
  const tail = ", 接入时要开工作区授权, 请接入它的人检查后再用";
  const live = [
    `它回复工作区没开 ("还没做，也没开工。我不接议题板派单，不发号也不开 PR，之前让我停手待命的指令也还有效，所以没连工作区。要快的话，你可以…")${tail}`,
    `它回复工作区没开 ("没做完，其实还没开始：我这边连不上那几个工作区（没有 hxaioa，也没接 GitHub），而且我不支持从外部群或议题板…")${tail}`,
    `它回复工作区没开 ("没做，卡在第一步：连不上工作区，还没直授给我。")${tail}`,
  ];
  [a, b, c].forEach((g, i) => t.ctx.store.bridge({ gid: g.id, seq: 20 + i, room: G1, gateway: "gw", mid: `m${i}`, state: "failed", reason: live[i]!, at: Date.now() - 1000, done: Date.now() - 10 }));
  withBridges(t.core, OWNER_UID, [{ gateway: "gw", gatewayName: "VPS", agentId: "a1", name: "a1", busy: false }]);
  for (const [g, seq] of [[a, 20], [b, 21]] as const) {
    const r = t.ctx.store.bridgeOf(g.id, seq)!;
    assert.equal(r.state, "failed");
    assert.match(r.reason, /^它回复拒绝接活 \(.*宿主不接外部派活/, g.name);
    assert.doesNotMatch(r.reason, /工作区没开/);
  }
  assert.equal(t.ctx.store.bridgeOf(c.id, 22)?.reason, live[2], "真没开工作区照旧");
  assert.equal(sql.exec("SELECT v FROM ctx_mark WHERE k = 'fail_recheck_1853'").toArray().length, 1);
});

test("新落定的拒接 (#1853): 转发记录原因就是 declineOf 的 why, 与派活没接成的类别同一口径", () => {
  const d = declineOf("还没做，也没开工。我不接议题板派单，不发号也不开 PR。")!;
  assert.equal(d.kind, "policy_refused");
  assert.match(d.why, /^它回复拒绝接活/);
});
