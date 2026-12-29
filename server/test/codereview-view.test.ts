import assert from "node:assert/strict";
import { test } from "node:test";
import { CODEREVIEW_PLUGIN, type CrRepo, type CrRound, type CrRun, type PluginView, type ViewNode, type ViewRow } from "@hx-aioa/protocol";
import manifest from "../../plugins/hengxin666.codereview/plugin.json";
import { OWNER, hub, row } from "./sdk-fixture";
import { fakeD1 } from "./d1-fake";
import { expectView, overList, overText } from "./expect-view";

// 评审插件界面 (#2273 S7): 仓库配置是 cr_repo 唯一写入口, PR 列表与台账详情, 停止评审 / 再审一轮; 没绑 REVIEW_DB 只给提示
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

const walk = (ns: readonly ViewNode[]): ViewNode[] => ns.flatMap((n) => [n, ...(n.t === "section" ? walk(n.nodes) : [])]);
const rows = (v: PluginView): ViewRow[] => walk(v.nodes).flatMap((n) => (n.t === "list" ? n.rows : n.t === "tree" ? n.nodes.flatMap((g) => g.rows ?? []) : []));
const titles = (v: PluginView) => walk(v.nodes).flatMap((n) => (n.t === "section" && n.title ? [n.title] : []));
const callsOf = (r: ViewRow) => (r.actions ?? []).map((a) => a.call);
const save = { repo: "HengXin666/HX-AIOA", context: "workspace", rounds: 3, enabled: true };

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

test("仓库配置: 空态, 添加 (网址也认), 同名再存是修改且保留选人范围, 开关, 删除; 认得 patch 的端只换仓库那一块", async () => {
  const t = setup();
  const empty = await renderCodeReview(t.svc, OWNER, t.ctx);
  expectView(empty, SLOT);
  assert.deepEqual(titles(empty), ["评审仓库", "评审提示词", "PR 评审"]);
  await assert.rejects(t.act(CALL.save, { ...save, repo: "不是仓库" }), /owner\/name/);
  await assert.rejects(t.act(CALL.save, { ...save, rounds: C.CR_ROUNDS_MAX + 1 }), /轮次上限/);
  await t.act(CALL.save, { ...save, repo: "https://github.com/HengXin666/HX-AIOA.git" });
  await t.store.saveRepo({ ...(await t.store.repo(OWNER, save.repo))!, pool: "评审组" });
  const got = await t.act(CALL.save, { ...save, rounds: 5, context: "diff" }, true);
  assert.equal(got.view, undefined);
  assert.equal(got.patch?.[0]?.key, "cr-repos");
  assert.deepEqual((({ rounds, context, pool, enabled }) => ({ rounds, context, pool, enabled }))((await t.store.repo(OWNER, save.repo))!), { rounds: 5, context: "diff", pool: "评审组", enabled: true });
  const off = await t.act(CALL.toggle, { repo: save.repo, on: false });
  expectView(off.view!, SLOT);
  assert.equal((await t.store.repo(OWNER, save.repo))!.enabled, false);
  assert.equal(await t.svc.repoOf(OWNER, save.repo), null, "关掉后排程读不到 (缓存作废)");
  await t.act(CALL.drop, { repo: save.repo });
  assert.equal(await t.store.repo(OWNER, save.repo), null);
  await assert.rejects(t.act(CALL.toggle, { repo: save.repo, on: true }), /不在评审配置/);
});

test("PR 列表按仓库分组: 号, 状态, 已审轮数, 最近提交; 会自动开轮的给停止, 停了或到顶的给再审一轮, 关了的都不给", async () => {
  const t = setup();
  await t.store.saveRepo(config());
  await t.store.putRun(runOf({ state: "running" }), null);
  await t.store.putRun(runOf({ number: 8, state: "stopped", misses: 2, updated: T0 + 1 }), null);
  await t.store.putRun(runOf({ number: 9, state: "closed", updated: T0 + 2 }), null);
  await t.store.putRun(runOf({ repo: "o/x", number: 1, state: "final", round: 4, verdict: "pass", summary: overText() }), null);
  const v = await renderCodeReview(t.svc, OWNER, t.ctx);
  expectView(v, SLOT);
  const prs = rows(v).filter((r) => r.id.includes("#"));
  const by = new Map(prs.map((r) => [r.id, r]));
  assert.deepEqual(by.get("o/r#7")!.badges?.[0], { text: "评审中", tone: "primary", live: true });
  assert.deepEqual(by.get("o/r#7")!.facts?.slice(0, 2), [{ label: "已审", value: "1/4 轮" }, { label: "最近提交", value: "abcdef1" }]);
  assert.deepEqual(callsOf(by.get("o/r#7")!), [CALL.open, CALL.stop]);
  assert.deepEqual(callsOf(by.get("o/r#8")!), [CALL.open, CALL.rerun]);
  assert.deepEqual(callsOf(by.get("o/r#9")!), [CALL.open]);
  assert.deepEqual(callsOf(by.get("o/x#1")!), [CALL.open, CALL.rerun]);
  assert.equal(by.get("o/x#1")!.facts?.[0]?.value, "4/4 轮", "没配的仓库按默认上限");
});

test("停止评审: 在跑的这一轮记 failed 并收回令牌, run 停下不再自动开轮; 状态已变时提示刷新", async () => {
  const t = setup();
  await t.store.saveRepo(config());
  await t.store.putRun(runOf({ state: "running" }), null);
  await t.store.claimRound(roundOf());
  const got = await t.act(CALL.stop, { repo: REPO, number: 7 }, true);
  assert.equal(got.toast, "已停止评审");
  assert.equal(got.patch?.[0]?.key, "cr-runs");
  assert.equal((await t.store.run(KEY))!.state, "stopped");
  const r = (await t.store.round(KEY, "2"))!;
  assert.deepEqual([r.state, r.meta?.why, r.meta?.agent], ["failed", C.CR_STOPPED_BY_OWNER, "评审-1"]);
  assert.deepEqual(t.revoked, ["ctx_g1"]);
  assert.equal((await t.act(CALL.stop, { repo: REPO, number: 7 })).toast, "状态刚变了, 已刷新, 看看现在的状态再点");
  await assert.rejects(t.act(CALL.stop, { repo: REPO, number: 99 }), /还没有评审记录/);
});

test("再审一轮: 停了的回到排队, 连续没审完清零, 马上到点并挂软闹钟; 台账详情里点的回整份详情", async () => {
  const t = setup();
  await t.store.saveRepo(config());
  await t.store.putRun(runOf({ state: "stopped", misses: 2 }), null);
  const got = await t.act(CALL.rerun, { repo: REPO, number: 7, from: CALL.open });
  expectView(got.view!, SLOT);
  const run = (await t.store.run(KEY))!;
  assert.deepEqual([run.state, run.misses], ["queued", 0]);
  assert.ok(run.due > 0 && t.alarms.get(C.CR_DUE_TIMER) === run.due);
  assert.equal(rows(got.view!).length, 0, "详情里还没有轮与发现");
});

test("台账详情: 状态与结论, 各轮 (原因写在次行), 发现 (档位, 状态, 线程链接); 停 / 返回; 超长截断", async () => {
  const t = setup();
  await t.store.saveRepo(config());
  await t.store.putRun(runOf({ state: "running", summary: "第 1 轮需改" }), null);
  await t.store.claimRound(roundOf({ n: "1", kind: "full", state: "expired", at: T0 - 9, meta: { why: C.CR_TIMED_OUT } }));
  await t.store.claimRound(roundOf());
  const finding = (fp: string, over: Record<string, unknown> = {}) => ({ ...KEY, fp, track: fp.slice(0, 4), path: "a.ts", line: 3, side: "RIGHT" as const, window: "x()", severity: "must" as const, title: "会丢数据", body: { why: "w", suggestion: "s", evidence: "e" }, status: "open" as const, first: 1, last: 1, thread: "", root: 0, url: "", seen: 0, ours: 0, hint: "" as const, reason: "", reopened: 0, ...over });
  await t.store.applyLedger(KEY, [{ kind: "add", finding: finding("aaaa11112222") }, { kind: "add", finding: finding("bbbb11112222", { status: "resolved", severity: "nit", url: "https://github.com/o/r/pull/7#discussion_r1", title: overText() }) }]);
  const got = await t.act(CALL.open, { repo: REPO, number: 7 });
  const v = got.view!;
  expectView(v, SLOT);
  assert.deepEqual(titles(v), ["o/r#7", "各轮 · 2", "发现 · 2"]);
  const rs = rows(v);
  assert.deepEqual(rs.slice(0, 2).map((r) => [r.title, r.badges?.[0]?.text, r.note]), [["第 1 轮 · 首轮全量", "超时", C.CR_TIMED_OUT], ["第 2 轮 · 跟进", "进行中", undefined]]);
  const done = rs.find((r) => r.id === "bbbb11112222")!;
  assert.deepEqual([done.value, done.dim, done.badges?.[0]?.text, done.links?.[0]?.label], ["已解决", true, "顺手", "GitHub 线程"]);
  const acts = walk(v.nodes).flatMap((n) => (n.t === "actions" ? n.items.map((a) => [a.call, a.args?.from]) : []));
  assert.deepEqual(acts, [[CALL.stop, CALL.open], [CALL.home, undefined]]);
  expectView((await t.act(CALL.open, { repo: REPO, number: 99 })).view!, SLOT);
  expectView((await t.act(CALL.home)).view!, SLOT);
});

test("PR 很多时列表不超协议上限", async () => {
  const t = setup();
  for (const r of overList((i) => runOf({ number: i + 1, updated: T0 + i }), C.CR_RUNS_SHOWN + 5)) await t.store.putRun(r, null);
  const v = await renderCodeReview(t.svc, OWNER, t.ctx);
  expectView(v, SLOT);
  assert.equal(rows(v).filter((r) => r.id.includes("#")).length, C.CR_RUNS_SHOWN);
});

const fieldsOf = (v: PluginView | ViewNode) => walk("nodes" in v && v.t !== "section" ? (v as PluginView).nodes : [v as ViewNode]).flatMap((n) => (n.t === "form" ? n.fields : []));

test("仓库配置的分组与评审要点: 下拉列网关分组 (全部账号为空), 存进 pool / notes, 行上写分组名; 编辑带回现值; 要点超长拒收; 提示词入口打开全局提示词页", async () => {
  const t = setup();
  const v = await renderCodeReview(t.svc, OWNER, t.ctx);
  expectView(v, SLOT);
  const pool = fieldsOf(v).find((f) => f.name === "pool")!;
  assert.deepEqual([pool.type, pool.value, pool.options], ["select", "", [{ value: "", label: C.CR_POOL_ALL }, ...POOLS]]);
  assert.equal(fieldsOf(v).find((f) => f.name === "notes")!.type, "textarea");
  await assert.rejects(t.act(CALL.save, { ...save, pool: "g_rev", notes: "长".repeat(C.CR_NOTES_MAX + 1) }), /最多 2000 字/);
  await t.act(CALL.save, { ...save, pool: "g_rev", notes: " 重点看并发 " });
  assert.deepEqual((({ pool, notes }) => ({ pool, notes }))((await t.store.repo(OWNER, save.repo))!), { pool: "g_rev", notes: "重点看并发" });
  const home = await renderCodeReview(t.svc, OWNER, t.ctx);
  expectView(home, SLOT);
  const r = rows(home).find((x) => x.id === save.repo)!;
  assert.deepEqual(r.facts, [{ label: "派给", value: "g / 评审" }, { label: "评审要点", value: "5 字" }]);
  assert.deepEqual(callsOf(r), [CALL.edit, CALL.toggle, CALL.drop]);
  const edit = await t.act(CALL.edit, { repo: save.repo }, true);
  assert.equal(edit.patch?.[0]?.key, "cr-repos");
  const form = Object.fromEntries(fieldsOf(edit.patch![0]!.node).map((f) => [f.name, f.value]));
  assert.deepEqual([form.repo, form.pool, form.notes, form.rounds], [save.repo, "g_rev", "重点看并发", 3]);
  expectView((await t.act(CALL.edit, { repo: save.repo })).view!, SLOT);
  await assert.rejects(t.act(CALL.edit, { repo: "o/none" }), /不在评审配置/);
  await t.store.saveRepo({ ...(await t.store.repo(OWNER, save.repo))!, pool: "g_gone" });
  assert.equal(rows(await renderCodeReview(t.svc, OWNER, t.ctx)).find((x) => x.id === save.repo)!.facts?.[0]?.value, "分组 g_gone (现在读不到)");
  const links = rows(home).flatMap((x) => x.links ?? []).map((l) => l.url);
  assert.deepEqual(links, [`#/me/prompts/${C.CR_SESSION_PROMPT}`, `#/me/prompts/${C.CR_ROLLBACK_PROMPT}`]);
  assert.equal(t.poolAsks.length, 1, "分组候选在内存里放一会儿, 不每次问网关");
});
