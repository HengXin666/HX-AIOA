import assert from "node:assert/strict";
import { test } from "node:test";
import { GH_PLUGIN_ID, PATH_WORKFLOW_REVIEW, WF_SIG_HEADER, WF_TS_HEADER, type CtxGrant, type EventInput, type WfRun } from "@hx-aioa/protocol";
import { hmac } from "../src/auth";
import type { Core } from "../src/core";
import { replyArchive } from "../src/ctx/grant-points";
import { GH_ASPECTS } from "../src/gh/pr-comment";
import { DEFAULT_BOOK } from "../src/prompts/book";
import { PUBLIC_TABLE } from "../src/api";
import { handleWorkflowHook } from "../src/workflow/hook";
import { WorkflowD1 } from "../src/workflow/d1";
import { WfStore } from "../src/workflow/store";
import { fakeD1 } from "./d1-fake";

// Workers 才有 timingSafeEqual, 测试里补一个
const subtle = crypto.subtle as SubtleCrypto & { timingSafeEqual?: (a: ArrayBufferView, b: ArrayBufferView) => boolean };
subtle.timingSafeEqual ??= (a, b) => Buffer.compare(Buffer.from(a.buffer, a.byteOffset, a.byteLength), Buffer.from(b.buffer, b.byteOffset, b.byteLength)) === 0;

// 独立评审节点 (#769) 的验收: 没配密钥 503, 签名错 401, 同一 sha 再来 duplicate 不再开会话, 需改回滚且累计 +1, 第 3 次进告警群, 通过结束, 评论条数
const SECRET = "wf_secret";
const NOW = 1_800_000_000_000;
const GW = "gw1";
const ACC = "acc1";
const ALERT = "100011";
const REVIEWER = "ctx_rev";
const AUTHOR = "ctx_author";
const sha = (n: number) => `${n}`.repeat(40).slice(0, 40);
type Sent = { uid: string; gateway: string; agentId: string; accountId?: string; projectId?: string; title: string; text: string };
type Comment = { uid: string; repo: string; number: number; body: string };

const grant = (id: string, uid: string, target: CtxGrant["target"]): CtxGrant => ({ id, name: id === REVIEWER ? "评审员" : "作者", uid, kind: "cloud-user", scope: { kind: "room", channel: "1001" }, perms: ["read"], triggers: [], prefix: "hxc", created: 1, expires: NOW * 2, target }) as CtxGrant;

function setup(opts: { secret?: string; failSend?: boolean } = {}) {
  const sent: Sent[] = [];
  const comments: Comment[] = [];
  const alerts: EventInput[] = [];
  let project = 0;
  const grants: Record<string, CtxGrant> = { [REVIEWER]: grant(REVIEWER, "u_rev", { gateway: GW, agentId: "bot", accountId: ACC }), [AUTHOR]: grant(AUTHOR, "u_dev", { gateway: "gw2", agentId: "dev", accountId: "acc2", projectId: "p_dev" }) };
  const send = { plugin: "cloud", run: async (x: Sent) => (opts.failSend ? Promise.reject(new Error("网关挂了")) : (sent.push(x), { accountId: x.accountId, projectId: x.projectId ?? `p${++project}` })) };
  const comment = { plugin: GH_PLUGIN_ID, run: async (x: Comment) => (comments.push(x), { posted: true }) };
  const core = {
    env: opts.secret === undefined ? { WORKFLOW_HOOK_SECRET: SECRET } : opts.secret ? { WORKFLOW_HOOK_SECRET: opts.secret } : {},
    workflow: new WfStore(new WorkflowD1(fakeD1().d1)),
    prompts: DEFAULT_BOOK,
    pipeline: { fromInput: async (x: EventInput) => void alerts.push(x) },
    ctx: { store: { grant: (id: string) => grants[id] ?? null } },
    l2a: { aspects: (p: string) => (p === "agent.session.send" ? [send] : p === "vcs.pr.comment" ? [comment] : []) },
  } as unknown as Core;
  const handoff = (n = 1) => ({
    pr: { repo: "HengXin666/HX-AIOA", number: 770, sha: sha(n), url: "https://github.com/HengXin666/HX-AIOA/pull/770", title: "feat(agent): 评审节点", body: `Closes #769\n作者会话: ${AUTHOR}`, author: "hx" },
    diff: "diff --git a/x b/x\n+独一无二的改动",
    diffTruncated: false,
    files: ["server/src/x.ts"],
    issues: [{ number: 769, title: "独立评审节点", body: "需求原话" }],
    shots: [],
    gates: { ui: true, billing: false, newFiles: [] },
    reviewer: REVIEWER,
    alert: ALERT,
    authorSession: AUTHOR,
  });
  const post = async (body: unknown, o: { ts?: number; key?: string } = {}) => {
    const raw = JSON.stringify(body);
    const ts = String(Math.floor((o.ts ?? NOW) / 1000));
    const sig = `sha256=${await hmac(o.key ?? SECRET, `${ts}.${raw}`)}`;
    const req = new Request(`https://aioa.test${PATH_WORKFLOW_REVIEW}`, { method: "POST", body: raw, headers: { [WF_TS_HEADER]: ts, [WF_SIG_HEADER]: sig } });
    const res = await handleWorkflowHook(core, req, NOW);
    return { status: res.status, body: (await res.json()) as { ok?: boolean; duplicate?: boolean; run?: WfRun; error?: string } };
  };
  const reply = (run: WfRun, text: string, uid = "u_rev") => replyArchive(core, { uid, gateway: GW, accountId: ACC, projectId: run.session.projectId, text, status: "done" });
  return { core, sent, comments, alerts, handoff, post, reply, store: core.workflow! };
}

const CHANGES = "## 交互评审\n截图对得上\n结论: 通过\n## 代码评审\n[主要] 少了单测\n结论: 需改";
const PASS = "## 代码评审\n没问题\n结论: 通过";

test("入口: 只认 POST 评审路径; 没配密钥 503, 签名错与时间戳过期 401, 正文不对 400", async () => {
  assert.equal(PUBLIC_TABLE.find("POST", PATH_WORKFLOW_REVIEW)?.route.path, PATH_WORKFLOW_REVIEW);
  assert.equal(PUBLIC_TABLE.find("GET", PATH_WORKFLOW_REVIEW), null);
  const off = setup({ secret: "" });
  assert.equal((await off.post(off.handoff())).status, 503);
  const t = setup();
  assert.equal((await t.post(t.handoff(), { key: "别的密钥" })).status, 401);
  assert.equal((await t.post(t.handoff(), { ts: NOW - 301_000 })).status, 401);
  assert.equal((await t.post({ pr: 1 })).status, 400);
  assert.equal(t.sent.length, 0, "都没开会话");
});

test("开评审: 新开标题为 评审 PR #N @sha 的对话, 第一条只有交接物; 同一 sha 再来 duplicate 不再发", async () => {
  const t = setup();
  const a = await t.post(t.handoff());
  assert.equal(a.status, 200);
  assert.equal(a.body.duplicate, undefined);
  assert.equal(t.sent.length, 1);
  const s = t.sent[0]!;
  assert.deepEqual([s.uid, s.gateway, s.accountId, s.projectId, s.title], ["u_rev", GW, ACC, undefined, "评审 PR #770 @1111111"]);
  assert.ok(s.text.includes("独一无二的改动") && s.text.includes("需求原话") && s.text.includes("## 交互评审"), "交接物与输出格式都在");
  assert.ok(!s.text.includes("## CF 额度评审`:"), "没碰计费面不要 CF 段");
  assert.deepEqual(a.body.run?.session, { gateway: GW, accountId: ACC, projectId: "p1" });
  const b = await t.post(t.handoff());
  assert.deepEqual([b.status, b.body.duplicate, t.sent.length], [200, true, 1]);
});

test("网关没送到: 运行记成 failed 并报错, 重跑同一 sha 可以重来", async () => {
  const t = setup({ failSend: true });
  await assert.rejects(t.post(t.handoff()), /网关挂了/);
  const key = "HengXin666/HX-AIOA#770@" + sha(1);
  assert.equal((await t.store.get(key))?.state, "failed");
  assert.ok(await t.store.claim({ ...(await t.store.get(key))!, state: "started" }), "失败的键能重新占位");
});

test("评审回复: 没有代码评审段不落定; 需改切段发评论, 回滚作者会话, 累计需改 +1; 重复回调不再发", async () => {
  const t = setup();
  const run = (await t.post(t.handoff())).body.run!;
  await t.reply(run, "我先看看");
  assert.equal(t.comments.length, 0);
  assert.equal((await t.store.get(run.key))?.state, "started", "中间回复不落定");
  await t.reply(run, CHANGES, "u_别人");
  assert.equal(t.comments.length, 0, "别人的网关不认");
  await t.reply(run, CHANGES);
  assert.equal(t.comments.length, 2, "交互评审与代码评审各一条");
  assert.ok(t.comments.every((c) => c.uid === "u_rev" && c.repo === "HengXin666/HX-AIOA" && c.number === 770));
  assert.match(t.comments[1]!.body, /^## 代码评审\n独立评审节点 · 评审员 · 1111111\n\n\[主要\] 少了单测\n结论: 需改$/);
  const done = (await t.store.get(run.key))!;
  assert.deepEqual([done.state, done.verdict, done.rollbacks, done.route], ["settled", "需改", 1, "rollback"]);
  const back = t.sent[1]!;
  assert.deepEqual([back.uid, back.gateway, back.projectId], ["u_dev", "gw2", "p_dev"], "发回作者会话的对话");
  assert.ok(back.text.includes("第 1 次需改") && back.text.includes("[主要] 少了单测"));
  await t.reply(run, CHANGES);
  assert.deepEqual([t.comments.length, t.sent.length], [2, 2], "落定只一次");
});

test("同一 PR 之前已 2 次需改: 第 3 次不回滚, 告警群发一条", async () => {
  const t = setup();
  for (const n of [1, 2, 3]) await t.reply((await t.post(t.handoff(n))).body.run!, CHANGES);
  const third = (await t.store.get(`HengXin666/HX-AIOA#770@${sha(3)}`))!;
  assert.deepEqual([third.rollbacks, third.route, third.attempt], [3, "alert", 3]);
  assert.equal(t.sent.filter((s) => s.uid === "u_dev").length, 2, "只回滚了前两次");
  assert.equal(t.alerts.length, 1);
  assert.equal(t.alerts[0]!.channel, ALERT);
  assert.match(JSON.stringify(t.alerts[0]!.data), /PR #770 评审第 3 次需改, 已停止自动回滚/);
});

test("通过: 结束, 只有代码评审一条评论, 不回滚不告警; 认不出结论走告警", async () => {
  const t = setup();
  const run = (await t.post(t.handoff())).body.run!;
  await t.reply(run, PASS);
  const done = (await t.store.get(run.key))!;
  assert.deepEqual([done.verdict, done.rollbacks, done.route, t.comments.length, t.sent.length, t.alerts.length], ["通过", 0, "done", 1, 1, 0]);
  const odd = (await t.post(t.handoff(2))).body.run!;
  await t.reply(odd, "## 代码评审\n看不出");
  assert.equal((await t.store.get(odd.key))!.route, "alert");
  assert.equal(t.alerts.length, 1);
});

test("GitHub 授权插件一层: 授权了, 启用了且仓库放行了以它发 issue 评论, 否则 next()", async () => {
  const calls: { path: string; init: unknown }[] = [];
  const authed = new Set(["u_rev"]);
  const hub = { of: (uid: string) => ({ auth: () => (authed.has(uid) ? { login: "hx" } : undefined), ensureRepo: async (repo: string) => (repo === "o/r" ? undefined : Promise.reject(new Error("不在允许的仓库里"))), call: async (path: string, init: unknown) => (calls.push({ path, init }), { body: { html_url: "https://github.com/c/1" } }) }) };
  const ctx = { core: () => ({ l2a: { on: () => true } }) };
  const advice = GH_ASPECTS["vcs.pr.comment"]!;
  const next = async () => ({ posted: false });
  const x = { uid: "u_rev", repo: "o/r", number: 7, body: "## 代码评审" };
  assert.deepEqual(await advice(hub as never, { point: "vcs.pr.comment", input: x }, next, ctx as never), { posted: true, url: "https://github.com/c/1" });
  assert.deepEqual(calls, [{ path: "/repos/o/r/issues/7/comments", init: { method: "POST", body: { body: "## 代码评审" } } }]);
  assert.deepEqual(await advice(hub as never, { point: "vcs.pr.comment", input: { ...x, uid: "u_x" } }, next, ctx as never), { posted: false }, "没授权交给下一层");
  assert.deepEqual(await advice(hub as never, { point: "vcs.pr.comment", input: { ...x, repo: "o/别的" } }, next, ctx as never), { posted: false }, "仓库没放行交给下一层");
  assert.equal(calls.length, 1);
});
