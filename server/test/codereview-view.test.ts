import assert from "node:assert/strict";
import { test } from "node:test";
import { applyViewPatch, checkViewPatch, CODEREVIEW_PLUGIN, type CrRepo, type CrRound, type CrRun, type PluginView, type ViewNode, type ViewReply, type ViewRow } from "@hx-aioa/protocol";
import manifest from "../../plugins/hengxin666.codereview/plugin.json";
import { OWNER, hub, row } from "./sdk-fixture";
import { fakeD1 } from "./d1-fake";
import { expectView, overList, overText } from "./expect-view";

// 评审插件界面: 仓库卡是 cr_repo 唯一写入口, 总览 (指标, 收敛, 结论分布, PR 行) 与台账详情, 停止评审 / 再审一轮; 按钮只回局部补丁; 没绑 REVIEW_DB 只给提示
const { codeReviewPlugin, CodeReviewService } = await import("../src/codereview/plugin");
const { renderCodeReview, actCodeReview } = await import("../src/codereview/view");
const C = await import("../src/codereview/constants");

const CR = CODEREVIEW_PLUGIN;
const STUB = "t.stub";
const SLOT = { slot: "app.page" } as const;
const REPO = "o/r";
const T0 = 1_000_000;
const KEY = { uid: OWNER, repo: REPO, number: 7 };
const CALL = C.CR_VIEW_CALL;
const config = (over: Partial<CrRepo> = {}): CrRepo => ({ uid: OWNER, repo: REPO, enabled: true, context: "diff", rounds: 4, pool: "acc-pool", notes: "", ignore: [], updated: 1, ...over });
const runOf = (over: Partial<CrRun> = {}): CrRun => ({ ...KEY, state: "idle", head: "abcdef1234", base: "b0", reviewed: "", round: 1, replies: 0, misses: 0, due: 0, verdict: "", summary: "", updated: T0, ...over });
const roundOf = (over: Partial<CrRound> = {}): CrRound => ({ ...KEY, n: "2", kind: "follow", head: "abcdef1234", prev: "h0", base: "b0", mode: "diff", state: "dispatched", grant: "ctx_g1", gateway: "gw", account: "acc", project: "p", tries: 0, review: "", meta: { agent: "评审-1" }, at: T0, done: 0, ...over });

const POOLS = [{ value: "g_rev", label: "g / 评审" }, { value: "g_dev", label: "g / 开发" }];

function setup(opts: { store?: boolean } = {}) {
  const d1 = fakeD1();
  const svc = new CodeReviewService(opts.store === false ? undefined : d1.d1);
  const revoked: string[] = [];
  const poolAsks: string[] = [];
  const stub = {
    id: STUB,
    create: () => null,
    aspects: {
      "agent.grant.revoke": async (_x: unknown, jp: { input: { grant: { id: string } } }) => (revoked.push(jp.input.grant.id), { revoked: true }),
      "codereview.pool.options": async (_x: unknown, jp: { input: { uid: string } }) => (poolAsks.push(jp.input.uid), { options: POOLS }),
    },
  };
  const t = hub({ [CR]: { ...codeReviewPlugin, create: () => svc }, [STUB]: stub }, [row(CR, { name: manifest.name, contributes: manifest.contributes }), row(STUB)], { [OWNER]: [CR, STUB] });
  t.core.ctx = { store: { grant: (id: string) => (id ? { id, uid: OWNER } : null) } };
  const ctx = (t.host as unknown as { ctx: (id: string) => never }).ctx(CR);
  const act = (call: string, args: Record<string, string | number | boolean> = {}, patch = false) => actCodeReview(svc, OWNER, call, args, ctx, { net: false, patch });
  return { ...t, svc, store: svc.store!, ctx, act, revoked, poolAsks };
}

type Kids = { nodes?: ViewNode[] };
// 往下走进段, 分组, 多列; 行按列表取
const walk = (ns: readonly ViewNode[]): ViewNode[] => ns.flatMap((n) => [n, ...walk(["section", "group", "columns"].includes(n.t) ? ((n as Kids).nodes ?? []) : [])]);
const rows = (v: PluginView): ViewRow[] => walk(v.nodes).flatMap((n) => (n.t === "list" ? n.rows : []));
const titles = (v: PluginView) => walk(v.nodes).flatMap((n) => (n.t === "section" && n.title ? [n.title] : []));
const keys = (v: PluginView) => walk(v.nodes).flatMap((n) => (n.key ? [n.key] : []));
const topKeys = (v: PluginView) => v.nodes.map((n) => n.key);
const callsOf = (r: ViewRow) => (r.actions ?? []).map((a) => a.call);
const save = { repo: "HengXin666/HX-AIOA", context: "workspace", rounds: 3, enabled: true };
const patchOf = (got: ViewReply) => got.patch?.map((p) => p.key) ?? [];

/** 认得 patch 的端: 不回整页, patch 合法, 换的 key 都在 view 里, 换进去后整页仍过 expectView。 */
function patchOk(got: ViewReply, view: PluginView, want: string[]): void {
  assert.equal(got.view, undefined, "按钮只回局部补丁, 不回整页");
  assert.deepEqual(patchOf(got), want);
  assert.deepEqual(checkViewPatch(got.patch), []);
  for (const k of want) assert.ok(keys(view).includes(k), `补丁的 ${k} 要在界面里`);
  const next = applyViewPatch(view, got.patch!);
  assert.ok(next, "补丁要换得进去");
  expectView(next!, SLOT);
}

test("清单: 一个界面挂 app.page, 代码登记同名 view, 按钮全在 calls 里", () => {
  assert.deepEqual(manifest.contributes.mounts.map((m) => [m.slot, m.view]), [["app.page", C.CR_VIEW]]);
  assert.deepEqual(manifest.contributes.views.map((v) => v.id), [C.CR_VIEW]);
  assert.deepEqual(Object.keys(codeReviewPlugin.views ?? {}), [C.CR_VIEW]);
  assert.deepEqual([...(codeReviewPlugin.views![C.CR_VIEW]!.calls ?? [])].sort(), Object.values(CALL).sort());
});

test("没绑 REVIEW_DB: 界面只有一条提示, 按钮也只回这条, 不报错", async () => {
  const t = setup({ store: false });
  const v = await renderCodeReview(t.svc, OWNER, t.ctx);
  expectView(v, SLOT);
  assert.deepEqual(v.nodes, [{ t: "banner", tone: "warning", text: C.CR_UI_NO_STORE, title: "代码评审" }]);
  assert.deepEqual((await t.act(CALL.stop, { repo: REPO, number: 7 })).view, v);
});

test("仓库配置: 空态, 添加 (网址也认), 同名再存是修改且保留选人范围, 开关, 删除; 认得 patch 的端只换仓库卡与指标行", async () => {
  const t = setup();
  const empty = await renderCodeReview(t.svc, OWNER, t.ctx);
  expectView(empty, SLOT);
  assert.deepEqual(topKeys(empty), ["cr-kpi", "cr-trend", "cr-repos", "cr-runs"]);
  assert.deepEqual(titles(empty), ["逐轮收敛", "结论分布", "添加仓库", "PR 评审"]);
  await assert.rejects(t.act(CALL.save, { ...save, repo: "不是仓库" }), /owner\/name/);
  await assert.rejects(t.act(CALL.save, { ...save, rounds: C.CR_ROUNDS_MAX + 1 }), /轮次上限/);
  await t.act(CALL.save, { ...save, repo: "https://github.com/HengXin666/HX-AIOA.git" });
  await t.store.saveRepo({ ...(await t.store.repo(OWNER, save.repo))!, pool: "评审组" });
  const before = await renderCodeReview(t.svc, OWNER, t.ctx);
  const got = await t.act(CALL.save, { ...save, rounds: 5, context: "diff" }, true);
  patchOk(got, before, ["cr-repos", "cr-kpi"]);
  assert.equal(got.toast, "已保存");
  assert.deepEqual((({ rounds, context, pool, enabled }) => ({ rounds, context, pool, enabled }))((await t.store.repo(OWNER, save.repo))!), { rounds: 5, context: "diff", pool: "评审组", enabled: true });
  const off = await t.act(CALL.toggle, { repo: save.repo, on: false });
  expectView(off.view!, SLOT);
  assert.equal((await t.store.repo(OWNER, save.repo))!.enabled, false);
  assert.equal(await t.svc.repoOf(OWNER, save.repo), null, "关掉后排程读不到 (缓存作废)");
  const kpi = off.view!.nodes.find((n) => n.key === "cr-kpi")!;
  assert.deepEqual(kpi.t === "stats" && kpi.items[0], { label: "启用仓库", value: "0 / 1" });
  patchOk(await t.act(CALL.drop, { repo: save.repo }, true), off.view!, ["cr-repos", "cr-kpi"]);
  assert.equal(await t.store.repo(OWNER, save.repo), null);
  await assert.rejects(t.act(CALL.toggle, { repo: save.repo, on: true }), /不在评审配置/);
});

test("PR 列表按仓库分组: 号与标题, 状态, 轮次, 结论, 评审 Agent; 会自动开轮的给停止, 停了或到顶的给再审一轮, 关了的都不给", async () => {
  const t = setup();
  await t.store.saveRepo(config());
  await t.store.putRun(runOf({ state: "running", summary: "加局部补丁" }), null);
  await t.store.putRun(runOf({ number: 8, state: "stopped", misses: 2, verdict: "changes", updated: T0 + 1 }), null);
  await t.store.putRun(runOf({ number: 9, state: "closed", updated: T0 + 2 }), null);
  await t.store.putRun(runOf({ repo: "o/x", number: 1, state: "final", round: 4, verdict: "pass", summary: overText() }), null);
  await t.store.claimRound(roundOf({ n: "1", at: T0 - 5, meta: { agent: "评审-旧" } }));
  await t.store.claimRound(roundOf({ n: "2", at: T0, meta: { agent: "评审-小章" } }));
  const v = await renderCodeReview(t.svc, OWNER, t.ctx);
  expectView(v, SLOT);
  const groups = walk(v.nodes).flatMap((n) => (n.t === "group" ? [[n.title, n.count]] : []));
  assert.deepEqual(groups, [["o/r", "评审中 1 / 3"], ["o/x", "评审中 0 / 1"]], "组按最近更新的 PR 排");
  const by = new Map(rows(v).filter((r) => r.id.includes("#")).map((r) => [r.id, r]));
  const r7 = by.get("o/r#7")!;
  assert.equal(r7.title, "#7 加局部补丁");
  assert.deepEqual(r7.badges?.[0], { text: "评审中", tone: "primary", live: true });
  assert.deepEqual(r7.facts?.map((f) => [f.label, f.value ?? "time"]), [["轮次", "1/4"], ["结论", "还没有"], ["更新", "time"], ["评审", "评审-小章"]], "小事实顺序固定, 各行同列; 评审 Agent 取最近一轮");
  assert.equal(by.get("o/r#8")!.facts?.[1]?.tone, "danger");
  assert.equal(by.get("o/r#8")!.facts?.[3]?.value, "还没派");
  assert.deepEqual(callsOf(r7), [CALL.open, CALL.stop]);
  assert.deepEqual(callsOf(by.get("o/r#8")!), [CALL.open, CALL.rerun]);
  assert.deepEqual(callsOf(by.get("o/r#9")!), [CALL.open]);
  assert.deepEqual(callsOf(by.get("o/x#1")!), [CALL.open, CALL.rerun]);
  assert.equal(by.get("o/x#1")!.facts?.[0]?.value, "4/4", "没配的仓库按默认上限");
  const kpi = v.nodes[0]!;
  assert.deepEqual(kpi.t === "stats" && kpi.items.map((c) => [c.label, c.value]), [["启用仓库", "1 / 1"], ["评审中", "1"], ["结论需改", "1"], ["结论通过", "1"]]);
});

test("停止评审: 在跑的这一轮记 failed 并收回令牌, run 停下不再自动开轮; 总览只换 PR 行与指标行; 状态已变时提示刷新", async () => {
  const t = setup();
  await t.store.saveRepo(config());
  await t.store.putRun(runOf({ state: "running" }), null);
  await t.store.claimRound(roundOf());
  const before = await renderCodeReview(t.svc, OWNER, t.ctx);
  const got = await t.act(CALL.stop, { repo: REPO, number: 7 }, true);
  assert.equal(got.toast, "已停止评审");
  patchOk(got, before, ["cr-runs", "cr-kpi"]);
  assert.equal((await t.store.run(KEY))!.state, "stopped");
  const r = (await t.store.round(KEY, "2"))!;
  assert.deepEqual([r.state, r.meta?.why, r.meta?.agent], ["failed", C.CR_STOPPED_BY_OWNER, "评审-1"]);
  assert.deepEqual(t.revoked, ["ctx_g1"]);
  assert.equal((await t.act(CALL.stop, { repo: REPO, number: 7 })).toast, "状态刚变了, 已刷新, 看看现在的状态再点");
  await assert.rejects(t.act(CALL.stop, { repo: REPO, number: 99 }), /还没有评审记录/);
});

test("再审一轮: 停了的回到排队, 连续没审完清零, 马上到点并挂软闹钟; 台账详情里点的只换条目头与各轮, 旧端回整份详情", async () => {
  const t = setup();
  await t.store.saveRepo(config());
  await t.store.putRun(runOf({ state: "stopped", misses: 2 }), null);
  const detail = (await t.act(CALL.open, { repo: REPO, number: 7 })).view!;
  const got = await t.act(CALL.rerun, { repo: REPO, number: 7, from: CALL.open }, true);
  patchOk(got, detail, ["cr-pr-head", "cr-pr-rounds"]);
  assert.equal(got.toast, "已排队, 马上开一轮");
  const run = (await t.store.run(KEY))!;
  assert.deepEqual([run.state, run.misses], ["queued", 0]);
  assert.ok(run.due > 0 && t.alarms.get(C.CR_DUE_TIMER) === run.due);
  const head = got.patch![0]!.node!;
  assert.deepEqual(head.t === "hero" && head.actions?.map((a) => [a.call, a.args?.from]), [[CALL.stop, CALL.open], [CALL.home, undefined]], "排队后能停, 停从详情里点");
  const old = await t.act(CALL.stop, { repo: REPO, number: 7, from: CALL.open });
  expectView(old.view!, SLOT);
  assert.deepEqual(topKeys(old.view!), ["cr-pr-head", "cr-pr-rounds", "cr-pr-conv", "cr-pr-find"]);
  assert.equal(rows(old.view!).length, 0, "详情里还没有发现");
});

test("台账详情: 条目头 (状态, 结论, 待改), 各轮时间线 (原因写在次行), 逐轮收敛, 发现按档位分组 (待改在前, 已解决变淡, 跳到行评); 超长截断", async () => {
  const t = setup();
  await t.store.saveRepo(config());
  await t.store.putRun(runOf({ state: "running", round: 2, verdict: "changes", summary: "第 1 轮需改" }), null);
  await t.store.claimRound(roundOf({ n: "1", kind: "full", state: "expired", at: T0 - 9, meta: { why: C.CR_TIMED_OUT } }));
  await t.store.claimRound(roundOf());
  const finding = (fp: string, over: Record<string, unknown> = {}) => ({ ...KEY, fp, track: fp.slice(0, 4), path: "a.ts", line: 3, side: "RIGHT" as const, window: "x()", severity: "must" as const, title: "会丢数据", body: { why: "w", suggestion: "s", evidence: "e" }, status: "open" as const, first: 1, last: 1, thread: "", root: 0, url: "", seen: 0, ours: 0, hint: "" as const, reason: "", reopened: 0, ...over });
  await t.store.applyLedger(KEY, [
    { kind: "add", finding: finding("cccc11112222", { severity: "nit", status: "open", first: 2, last: 2 }) },
    { kind: "add", finding: finding("aaaa11112222") },
    { kind: "add", finding: finding("bbbb11112222", { status: "resolved", severity: "nit", last: 2, url: "https://github.com/o/r/pull/7#discussion_r1", title: overText() }) },
  ]);
  const got = await t.act(CALL.open, { repo: REPO, number: 7 }, true);
  const v = got.view!;
  expectView(v, SLOT);
  assert.deepEqual(topKeys(v), ["cr-pr-head", "cr-pr-rounds", "cr-pr-conv", "cr-pr-find"], "进详情是换页, 回整页");
  assert.deepEqual(titles(v), ["各轮 · 2", "逐轮收敛", "发现 · 3"]);
  const head = v.nodes[0]!;
  assert.ok(head.t === "hero");
  assert.deepEqual([head.title, head.badges?.map((b) => b.text), head.facts?.slice(0, 2).map((f) => f.value)], ["o/r#7", ["评审中", "结论 需改"], ["2/4 轮", "2"]]);
  assert.deepEqual(head.actions?.map((a) => [a.call, a.args?.from]), [[CALL.stop, CALL.open], [CALL.home, undefined]]);
  const steps = walk(v.nodes).flatMap((n) => (n.t === "steps" ? n.items : []));
  assert.deepEqual(steps.map((x) => [x.title, x.status]), [["第 1 轮", "error"], ["第 2 轮", "current"]]);
  assert.ok(steps[0]!.note?.includes(C.CR_TIMED_OUT) && steps[1]!.note?.includes("评审-1"));
  const bars = walk(v.nodes).find((n) => n.t === "bars");
  assert.deepEqual(bars?.t === "bars" && [bars.labels, bars.series.map((x) => [x.label, x.values])], [["第1轮", "第2轮"], [["新开", [2, 1]], ["解决", [0, 1]]]], "新开看 first, 解决看已解决且 last 落在这一轮");
  const groups = walk(v.nodes).flatMap((n) => (n.t === "group" ? [[n.title, n.badge?.text, n.badge?.tone, n.count]] : []));
  assert.deepEqual(groups, [["必须改", "待改 1", "danger", "共 1 条"], ["顺手", "待改 1", "muted", "共 2 条"]]);
  const nits = walk(v.nodes).filter((n) => n.t === "group")[1]!;
  const nitRows = nits.t === "group" && nits.nodes[0]!.t === "list" ? nits.nodes[0]!.rows : [];
  assert.deepEqual(nitRows.map((r) => [r.id, r.value, r.dim ?? false]), [["cccc11112222", "待改", false], ["bbbb11112222", "已解决", true]], "待改在前, 已解决变淡排后");
  assert.deepEqual(nitRows[1]!.links, [{ label: "跳到 GitHub 行评", url: "https://github.com/o/r/pull/7#discussion_r1" }]);
  expectView((await t.act(CALL.open, { repo: REPO, number: 99 })).view!, SLOT);
  expectView((await t.act(CALL.home)).view!, SLOT);
});

test("总览的逐轮收敛与结论分布: 最近几轮一次读出, 按轮次把新开与判已解决加起来; 每个仓库按结论分", async () => {
  const t = setup();
  await t.store.saveRepo(config());
  await t.store.putRun(runOf({ state: "final", round: 2, verdict: "pass" }), null);
  await t.store.putRun(runOf({ number: 8, verdict: "changes" }), null);
  const anchor = { path: "a.ts", side: "RIGHT", line: 3 } as const;
  const sub = (found: number, resolved: number) => ({ verdicts: Array.from({ length: resolved }, () => ({ track: "aaaa", verdict: "resolved" as const, note: "" })), findings: Array.from({ length: found }, () => ({ anchor, severity: "must" as const, title: "t", body: "b", evidence: "e" })), replies: [], summary: "" });
  await t.store.claimRound(roundOf({ n: "1", state: "published", at: T0, meta: { agent: "a", submission: sub(4, 0) } }));
  await t.store.claimRound(roundOf({ n: "2", state: "published", at: T0 + 1, meta: { agent: "a", submission: sub(1, 3) } }));
  await t.store.claimRound(roundOf({ number: 8, n: "1", state: "submitted", at: T0 + 2, meta: { agent: "b", submission: sub(2, 0) } }));
  await t.store.claimRound(roundOf({ number: 8, n: "2", state: "dispatched", at: T0 + 3, meta: { agent: "b", submission: sub(9, 9) } }));
  const v = await renderCodeReview(t.svc, OWNER, t.ctx);
  expectView(v, SLOT);
  const [trend, verdicts] = walk(v.nodes).filter((n) => n.t === "bars");
  assert.deepEqual(trend?.t === "bars" && [trend.labels, trend.series.map((x) => x.values)], [["第1轮", "第2轮"], [[6, 1], [0, 3]]], "只算交过结果的轮");
  assert.deepEqual(verdicts?.t === "bars" && [verdicts.labels, verdicts.series.map((x) => [x.label, x.values])], [["r"], [["通过", [1]], ["需改", [1]], ["还没有", [0]]]]);
});

test("PR 很多时列表不超协议上限", async () => {
  const t = setup();
  for (const r of overList((i) => runOf({ number: i + 1, updated: T0 + i }), C.CR_RUNS_SHOWN + 5)) await t.store.putRun(r, null);
  const v = await renderCodeReview(t.svc, OWNER, t.ctx);
  expectView(v, SLOT);
  assert.equal(rows(v).filter((r) => r.id.includes("#")).length, C.CR_RUNS_SHOWN);
});


test("仓库卡的分组与评审要点: 下拉列网关分组 (全部账号为空), 存进 pool / notes, 卡上写分组名; 编辑弹层带回现值; 要点超长拒收; 提示词入口打开全局提示词页", async () => {
  const t = setup();
  const v = await renderCodeReview(t.svc, OWNER, t.ctx);
  expectView(v, SLOT);
  const sheets = (x: PluginView) => walk(x.nodes).flatMap((n) => (n.t === "form" ? [n] : []));
  assert.deepEqual(sheets(v).map((f) => f.sheet), ["添加仓库"], "表单收进弹层按钮, 不常驻");
  const pool = sheets(v)[0]!.fields.find((f) => f.name === "pool")!;
  assert.deepEqual([pool.type, pool.value, pool.options], ["select", "", [{ value: "", label: C.CR_POOL_ALL }, ...POOLS]]);
  assert.equal(sheets(v)[0]!.fields.find((f) => f.name === "notes")!.type, "textarea");
  await assert.rejects(t.act(CALL.save, { ...save, pool: "g_rev", notes: "长".repeat(C.CR_NOTES_MAX + 1) }), /最多 2000 字/);
  await t.act(CALL.save, { ...save, pool: "g_rev", notes: " 重点看并发 " });
  assert.deepEqual((({ pool, notes }) => ({ pool, notes }))((await t.store.repo(OWNER, save.repo))!), { pool: "g_rev", notes: "重点看并发" });
  const home = await renderCodeReview(t.svc, OWNER, t.ctx);
  expectView(home, SLOT);
  const card = walk(home.nodes).find((n) => n.t === "section" && n.title === save.repo)!;
  assert.ok(card.t === "section");
  assert.deepEqual([card.badge?.text, card.actions?.map((a) => a.call), card.menu?.map((a) => a.call)], ["开", [CALL.toggle], [CALL.drop]]);
  const cells = walk(card.nodes).flatMap((n) => (n.t === "kv" ? n.items : []));
  assert.deepEqual(cells.map((c) => [c.label, c.value]), [["上下文", "工作区"], ["轮次上限", "3 轮"], ["派给", "g / 评审"], ["评审中", "0 / 0 个 PR"], ["评审要点", "5 字"]]);
  const form = Object.fromEntries(sheets({ ...home, nodes: [card] })[0]!.fields.map((f) => [f.name, f.value]));
  assert.deepEqual([form.repo, form.pool, form.notes, form.rounds], [save.repo, "g_rev", "重点看并发", 3]);
  assert.equal(sheets(home).find((f) => f.sheet !== "添加仓库")!.sheet, "编辑 HX-AIOA");
  patchOk(await t.act(CALL.edit, { repo: save.repo }, true), home, ["cr-repos"]);
  expectView((await t.act(CALL.edit, { repo: save.repo })).view!, SLOT);
  await assert.rejects(t.act(CALL.edit, { repo: "o/none" }), /不在评审配置/);
  await t.store.saveRepo({ ...(await t.store.repo(OWNER, save.repo))!, pool: "g_gone" });
  const gone = walk((await renderCodeReview(t.svc, OWNER, t.ctx)).nodes).flatMap((n) => (n.t === "kv" ? n.items : [])).find((c) => c.label === "派给");
  assert.equal(gone?.value, "分组 g_gone (现在读不到)");
  const links = walk(home.nodes).flatMap((n) => (n.t === "link" ? [n.url] : []));
  assert.deepEqual(links, [`#/me/prompts/${C.CR_SESSION_PROMPT}`, `#/me/prompts/${C.CR_ROLLBACK_PROMPT}`]);
  assert.equal(t.poolAsks.length, 1, "分组候选在内存里放一会儿, 不每次问网关");
});
