import assert from "node:assert/strict";
import { test } from "node:test";
import { CODEREVIEW_PLUGIN, gatewayRowsOf, type CrRepo, type CrRound, type CrRun } from "@hx-aioa/protocol";
import manifest from "../../plugins/hengxin666.codereview/plugin.json";
import { OWNER, hub, row } from "./sdk-fixture";
import { fakeD1 } from "./d1-fake";

// 排程与开轮 (#2273 S4): vcs.pr.event 防抖排程, 到点占一轮, 选人铸令牌, 先记令牌再发会话; 超时, 没人可派, 被新提交顶掉都收回令牌
const { codeReviewPlugin, CodeReviewService } = await import("../src/codereview/plugin");
const { scheduleCore, blankRun } = await import("../src/codereview/schedule");
const { tick, sweep } = await import("../src/codereview/dispatch");
const { pickCore } = await import("../src/codereview/pick");
const { aop } = await import("../src/aop/run");
const { DEFAULT_BOOK } = await import("../src/prompts/book");
const C = await import("../src/codereview/constants");

const CR = CODEREVIEW_PLUGIN;
const STUB = "t.stub";
const REPO = "o/r";
const T0 = 1_000_000;
const KEY = { uid: OWNER, repo: REPO, number: 7 };
const config = (over: Partial<CrRepo> = {}): CrRepo => ({ uid: OWNER, repo: REPO, enabled: true, context: "diff", rounds: 4, pool: "", notes: "", ignore: [], updated: 1, ...over });
const event = (over: Record<string, unknown> = {}) => ({ users: [OWNER], repo: REPO, action: "synced" as const, number: 7, url: "https://x/pull/7", title: "修重试", body: "", branch: "f", head: "h1", base: "b0", baseRef: "main", draft: false, author: "foo", at: T0, ...over });
const runOf = (over: Partial<CrRun> = {}): CrRun => ({ ...blankRun(OWNER, event(), T0), ...over });

type Stub = { prBody?: string; picks: Record<string, unknown>[]; sends: Record<string, unknown>[]; revoked: string[]; pickOut: (n: number) => Record<string, unknown>; sendFail?: boolean; seenAtSend: (CrRound | null)[] };

function setup(opts: { store?: boolean } = {}) {
  const d1 = fakeD1();
  const svc = new CodeReviewService(opts.store === false ? undefined : d1.d1);
  const grants = new Map<string, Record<string, unknown>>();
  const s: Stub = { picks: [], sends: [], revoked: [], seenAtSend: [], pickOut: (n) => ({ grant: { id: `ctx_g${n}`, uid: OWNER, target: { gateway: "gw", agentId: `ag${n}`, accountId: `acc${n}` } }, token: `hxc_t${n}`, name: `评审-${n}`, mode: "diff" }) };
  const stub = {
    id: STUB,
    create: () => null,
    aspects: {
      "codereview.reviewer.pick": async (_x: unknown, jp: { input: Record<string, unknown> }) => {
        s.picks.push(jp.input);
        const out = s.pickOut(s.picks.length);
        const g = out.grant as Record<string, unknown> | undefined;
        if (g) grants.set(g.id as string, g);
        return out;
      },
      "vcs.pr.read": async (_x: unknown, _jp: unknown, next: () => Promise<unknown>) => (s.prBody === undefined ? next() : { meta: { title: "t", body: s.prBody, author: "foo", head: "h1", base: "b0", draft: false, url: "u" }, files: [], truncated: false }),
      "agent.session.send": async (_x: unknown, jp: { input: Record<string, unknown> }) => {
        s.sends.push(jp.input);
        const g = [...grants.keys()].at(-1)!;
        s.seenAtSend.push(await svc.store!.roundByGrant(g));
        if (s.sendFail) throw new Error("网关 502");
        return { projectId: "p9" };
      },
      "agent.grant.revoke": async (_x: unknown, jp: { input: { grant: { id: string } } }) => (s.revoked.push(jp.input.grant.id), { revoked: true }),
    },
  };
  const t = hub({ [CR]: { ...codeReviewPlugin, create: () => svc }, [STUB]: stub }, [row(CR, { name: manifest.name, contributes: manifest.contributes }), row(STUB)], { [OWNER]: [CR, STUB] });
  const sql = { exec: () => ({ toArray: () => [{ v: "https://aioa.test" }] }) };
  t.core.ctx = { store: { grant: (id: string) => grants.get(id) ?? null, sql, update: (g: Record<string, unknown>) => grants.set(g.id as string, g), batchGrants: <T>(f: () => Promise<T>) => f() } };
  t.core.prompts = DEFAULT_BOOK;
  const ctx = (t.host as unknown as { ctx: (id: string) => never }).ctx(CR);
  const emit = (over: Record<string, unknown> = {}) => aop.run(t.core as never, "vcs.pr.event", event(over) as never, async () => ({ cards: 0 }));
  return { ...t, d1, svc, store: svc.store!, s, ctx, emit, grants };
}

test("scheduleCore: 关掉记 close, 重开拉回 idle 再排, 草稿, 已停, 到顶, head 没变的跳过, 其余防抖 2 分钟", () => {
  const x = (e: Record<string, unknown>, run: CrRun | null, c = config()) => scheduleCore({ event: event(e) as never, config: c, run, now: T0 });
  assert.deepEqual(x({}, null), { due: T0 + C.CR_DEBOUNCE_MS });
  assert.deepEqual(x({ action: "closed" }, runOf({ state: "queued" })), { close: true });
  assert.deepEqual(x({ action: "merged" }, null), { skip: C.CR_SKIP.noRun });
  assert.deepEqual(x({ draft: true }, null), { skip: C.CR_SKIP.draft });
  assert.deepEqual(x({ head: "h2" }, runOf({ state: "stopped" })), { skip: C.CR_HALT_TEXT.stopped });
  assert.deepEqual(x({ head: "h2" }, runOf({ state: "final" })), { skip: C.CR_HALT_TEXT.final });
  assert.deepEqual(x({ head: "h2" }, runOf({ state: "closed" })), { skip: C.CR_HALT_TEXT.closed }, "只有 reopened 能把 closed 拉回来");
  assert.deepEqual(x({ action: "reopened", head: "h2" }, runOf({ state: "closed", round: 2, reviewed: "h1" })), { reopen: true, due: T0 + C.CR_DEBOUNCE_MS });
  assert.deepEqual(x({ action: "reopened" }, runOf({ state: "closed", reviewed: "h1" })), { reopen: true, skip: C.CR_SKIP.same }, "重开后 head 审过了只回 idle");
  assert.deepEqual(x({}, runOf({ state: "queued", head: "h1" })), { skip: C.CR_SKIP.same });
  assert.deepEqual(x({ head: "h2" }, runOf({ state: "running", head: "h1" })), { due: T0 + C.CR_DEBOUNCE_MS });
  assert.deepEqual(x({ head: "h2" }, runOf({ round: 4, reviewed: "h1" })), { skip: C.CR_SKIP.top });
});

test("连推三次只排一轮: due 跟着最后一次往后挪, head 记最后一个; 到点只开一轮, 先记令牌再发会话", async () => {
  const t = setup();
  await t.store.saveRepo(config());
  await t.emit({ action: "opened", head: "h1", at: T0 });
  await t.emit({ head: "h2" });
  await t.emit({ head: "h3" });
  const run = (await t.store.run(KEY))!;
  assert.equal(run.state, "queued");
  assert.equal(run.head, "h3");
  assert.ok(t.alarms.get(C.CR_DUE_TIMER)! <= run.due, "软闹钟只提前不推后");
  assert.equal(await tick(t.svc, t.ctx, run.due - 1), 0, "没到点不开");
  assert.equal(await tick(t.svc, t.ctx, run.due), 1);
  assert.equal(await tick(t.svc, t.ctx, run.due + 1), 0, "已在跑, 不再开");
  assert.equal(t.s.sends.length, 1);
  assert.equal(t.s.sends[0]!.title, "评审 o/r#7 第 1 轮");
  assert.equal(t.s.sends[0]!.accountId, "acc1");
  assert.match(String(t.s.sends[0]!.text), /hxaioa ctx login https:\/\/aioa\.test hxc_t1/);
  assert.equal(t.s.seenAtSend[0]?.grant, "ctx_g1", "发会话时轮里已经记下令牌");
  const r = (await t.store.round(KEY, "1"))!;
  assert.deepEqual([r.state, r.kind, r.head, r.account, r.project, r.meta?.agent], ["dispatched", "full", "h3", "acc1", "p9", "评审-1"]);
  assert.equal((await t.store.run(KEY))!.state, "running");
});

test("无关仓库, 没启用插件, 没开的配置都不排; 没绑 REVIEW_DB 时安静放行, 不读不写", async () => {
  const t = setup();
  await t.store.saveRepo(config({ repo: "o/off", enabled: false }));
  await t.emit({ repo: "o/other" });
  t.d1.reset();
  await t.emit({ repo: "o/other", head: "h2" });
  await t.emit({ repo: "o/off" });
  assert.equal(t.d1.statements(), 0, "配置在内存里, 无关仓库 0 次读库");
  assert.equal(await t.store.run({ ...KEY, repo: "o/off" }), null);
  const bare = setup({ store: false });
  assert.deepEqual(await bare.emit(), { cards: 0 });
  assert.equal(await tick(bare.svc, bare.ctx), 0);
  assert.deepEqual(await sweep(bare.svc, bare.ctx), { expired: 0, opened: 0 });
});

test("PR 关掉进 closed; 重开回到 idle 且轮数不变, 新 head 照常排", async () => {
  const t = setup();
  await t.store.saveRepo(config());
  await t.store.putRun(runOf({ state: "idle", round: 2, reviewed: "h1" }), null);
  await t.emit({ action: "closed" });
  assert.equal((await t.store.run(KEY))!.state, "closed");
  await t.emit({ action: "reopened" });
  assert.deepEqual((({ state, round }) => ({ state, round }))((await t.store.run(KEY))!), { state: "idle", round: 2 });
  await t.emit({ head: "h2" });
  assert.equal((await t.store.run(KEY))!.state, "queued");
});

test("新提交顶掉在跑的轮: 旧轮 failed 收回令牌, 不算没审完, 同一轮号按新 head 重开", async () => {
  const t = setup();
  await t.store.saveRepo(config());
  await t.emit({ head: "h1" });
  const due1 = (await t.store.run(KEY))!.due;
  await tick(t.svc, t.ctx, due1);
  await t.emit({ head: "h2", at: due1 });
  const due2 = (await t.store.run(KEY))!.due;
  assert.equal(await tick(t.svc, t.ctx, due2), 1);
  assert.deepEqual(t.s.revoked, ["ctx_g1"]);
  const r = (await t.store.round(KEY, "1"))!;
  assert.deepEqual([r.head, r.grant, r.state], ["h2", "ctx_g2", "dispatched"], "同一轮号重开");
  assert.deepEqual(t.s.picks[1]!.exclude, [], "被顶掉的账号不排除");
  assert.equal((await t.store.run(KEY))!.misses, 0);
});

test("没人可派与会话发不出都记一次没审完, 隔 10 分钟再试; 连续 2 次进 stopped, 令牌都收回", async () => {
  const t = setup();
  await t.store.saveRepo(config());
  t.s.pickOut = () => ({ mode: "diff", why: C.CR_NO_AGENT });
  await t.emit();
  const due = (await t.store.run(KEY))!.due;
  await tick(t.svc, t.ctx, due);
  let run = (await t.store.run(KEY))!;
  assert.deepEqual([run.state, run.misses, run.due], ["queued", 1, due + C.CR_RETRY_MS]);
  assert.equal((await t.store.round(KEY, "1"))!.meta?.why, C.CR_NO_AGENT);
  t.s.pickOut = (n) => ({ grant: { id: `ctx_g${n}`, uid: OWNER, target: { gateway: "gw", agentId: "a", accountId: "acc9" } }, token: "hxc_x", mode: "diff" });
  t.s.sendFail = true;
  await tick(t.svc, t.ctx, run.due);
  run = (await t.store.run(KEY))!;
  assert.deepEqual([run.state, run.misses, run.due], ["stopped", 2, 0]);
  assert.deepEqual(t.s.revoked, ["ctx_g2"]);
  assert.match(String((await t.store.round(KEY, "1"))!.meta?.why), /网关 502/);
});

test("超时扫描: 派出 45 分钟没交记 expired 收回令牌, 换个账号马上重开; 没到点的不动, PR 已关的轮直接收掉", async () => {
  const t = setup();
  await t.store.saveRepo(config());
  await t.emit();
  const due = (await t.store.run(KEY))!.due;
  await tick(t.svc, t.ctx, due);
  assert.deepEqual(await sweep(t.svc, t.ctx, due + C.CR_ROUND_TIMEOUT_MS), { expired: 0, opened: 0 });
  const out = await sweep(t.svc, t.ctx, due + C.CR_ROUND_TIMEOUT_MS + 1);
  assert.deepEqual(out, { expired: 1, opened: 1 });
  assert.deepEqual(t.s.revoked, ["ctx_g1"]);
  assert.deepEqual(t.s.picks[1]!.exclude, ["acc1"], "不再选超时的账号");
  assert.equal((await t.store.run(KEY))!.misses, 1);
  await t.emit({ action: "closed" });
  assert.deepEqual(await sweep(t.svc, t.ctx, due + C.CR_ROUND_TIMEOUT_MS + 2), { expired: 1, opened: 0 });
  assert.equal((await t.store.round(KEY, "1"))!.meta?.why, C.CR_RUN_ENDED);
});

test("已交还没发布的轮不被新提交顶掉: run 记下新 head 等发布", async () => {
  const t = setup();
  await t.store.saveRepo(config());
  await t.emit();
  const due = (await t.store.run(KEY))!.due;
  await tick(t.svc, t.ctx, due);
  const r = (await t.store.round(KEY, "1"))!;
  await t.store.moveRound({ ...r, state: "submitted", tries: 1 }, r);
  await t.emit({ head: "h2", at: due });
  const d2 = (await t.store.run(KEY))!.due;
  assert.equal(await tick(t.svc, t.ctx, d2), 0);
  assert.equal((await t.store.round(KEY, "1"))!.state, "submitted");
  assert.deepEqual((({ state, head }) => ({ state, head }))((await t.store.run(KEY))!), { state: "running", head: "h2" });
});

test("工作区模式拿不到 hxoa 登录段: 本轮按只看 diff 发, 轮里记原因", async () => {
  const t = setup();
  await t.store.saveRepo(config({ context: "workspace" }));
  t.s.pickOut = (n) => ({ grant: { id: `ctx_g${n}`, uid: OWNER, target: { gateway: "gw", agentId: "a", accountId: "acc1" } }, token: "hxc_w", mode: "workspace" });
  await t.emit();
  await tick(t.svc, t.ctx, (await t.store.run(KEY))!.due);
  const r = (await t.store.round(KEY, "1"))!;
  assert.deepEqual([r.mode, r.meta?.wsBlock], ["diff", C.CR_WS_NO_LOGIN]);
  assert.match(String(t.s.sends[0]!.text), /模式: 只看 diff/);
  assert.doesNotMatch(String(t.s.sends[0]!.text), /selfcheck/);
});

test("工作区自检没过: 本轮令牌的派出中工作区轮降成只看 diff 并记原因; 别的令牌不读库", async () => {
  const t = setup();
  const r: CrRound = { ...KEY, n: "1", kind: "full", head: "h1", prev: "", base: "b0", mode: "workspace", state: "dispatched", grant: "ctx_w", gateway: "gw", account: "a", project: "", tries: 0, review: "", meta: null, at: T0, done: 0 };
  await t.store.claimRound(r);
  const check = (g: Record<string, unknown>) => aop.run(t.core as never, "agent.workspace.check", { grant: g, check: { ok: false, why: "hxoa 登不上", at: T0 } } as never, async (y: { grant: Record<string, unknown> }) => ({ grant: { ...y.grant, wsCheck: { ok: false, why: "hxoa 登不上", at: T0 } } }) as never);
  t.d1.reset();
  await check({ id: "ctx_other", uid: OWNER, workspace: true });
  assert.equal(t.d1.statements(), 0);
  await check({ id: "ctx_w", uid: OWNER, workspace: true, actions: [C.CR_SUBMIT_ACTION] });
  const got = (await t.store.round(KEY, "1"))!;
  assert.equal(got.mode, "diff");
  assert.match(String(got.meta?.wsBlock), /hxoa 登不上/);
});

test("pickCore: 铸只读令牌 (插件群范围, 只放行 submit), 跳过排除的账号, 绑上目标; 没人可派收回令牌; 要工作区没接上降为 diff", async () => {
  const t = setup();
  const issued: Record<string, unknown>[] = [];
  let workspace = false;
  const agents = [{ gateway: "gw", gatewayName: "g", agentId: "a1", accountId: "acc1", name: "甲", busy: false, quotaLeft: 9 }, { gateway: "gw", gatewayName: "g", agentId: "a2", accountId: "acc2", name: "乙", busy: false, quotaLeft: 5 }];
  const defs = {
    [CR]: { ...codeReviewPlugin, create: () => t.svc },
    [STUB]: {
      id: STUB,
      create: () => null,
      aspects: {
        "agent.grant.issue": async (_x: unknown, jp: { input: { req: Record<string, unknown> } }) => {
          issued.push(jp.input.req);
          const grant = { id: `ctx_p${issued.length}`, uid: OWNER, perms: jp.input.req.perms, actions: jp.input.req.actions };
          t.grants.set(grant.id, grant);
          return { grant, token: "hxc_p", ...(workspace ? { workspace: { tok: "w" } } : {}) };
        },
        "ctx.dispatch.agents": async (_x: unknown, jp: { input: { grant: { perms: string[] }; group?: string } }) => (assert.ok(jp.input.grant.perms.includes("dispatch")), { agents: jp.input.group === "空组" ? [] : agents }),
        // 分档由协议 dispatchPickCore 定 (它的单测管), 这里原样给出, 只看排除与绑定
        "ctx.dispatch.pick": async (_x: unknown, jp: { input: { agents: unknown[] } }) => ({ pick: jp.input.agents, stats: {} }),
        "agent.grant.revoke": async (_x: unknown, jp: { input: { grant: { id: string } } }) => (t.s.revoked.push(jp.input.grant.id), { revoked: true }),
      },
    },
  };
  const h = hub(defs, [row(CR, { name: manifest.name, contributes: manifest.contributes }), row(STUB)], { [OWNER]: [CR, STUB] });
  h.core.ctx = t.core.ctx;
  h.core.chats = { byKey: () => null, chat: () => ({}), patchChat: () => undefined };
  const base = { uid: OWNER, repo: REPO, number: 7, n: "1" as const, mode: "diff" as const, pool: "", exclude: ["acc1"] };
  const out = await pickCore(h.core as never)(base);
  assert.deepEqual([out.grant?.id, out.grant?.target?.accountId, out.name, out.mode], ["ctx_p1", "acc2", "乙", "diff"]);
  assert.deepEqual([issued[0]!.perms, issued[0]!.actions, (issued[0]!.scope as { kind: string }).kind], [["read"], [C.CR_SUBMIT_ACTION], "room"]);
  assert.equal(t.grants.get("ctx_p1")!.target !== undefined, true, "令牌绑上目标");
  const none = await pickCore(h.core as never)({ ...base, pool: "空组" });
  assert.deepEqual([none.grant, none.why], [undefined, C.CR_NO_AGENT]);
  assert.deepEqual(t.s.revoked, ["ctx_p2"]);
  const ws = await pickCore(h.core as never)({ ...base, mode: "workspace", exclude: [] });
  assert.deepEqual([ws.mode, ws.grant?.target?.accountId], ["diff", "acc1"]);
  assert.ok(ws.why);
  workspace = true;
  assert.equal((await pickCore(h.core as never)({ ...base, mode: "workspace" })).mode, "workspace");
});

test("选人排除写这个 PR 的 Agent: PR 正文 作者会话 那把令牌绑的账号进 exclude", async () => {
  const t = setup();
  t.s.prBody = "Closes #1\n作者会话: ctx_author";
  t.grants.set("ctx_author", { id: "ctx_author", uid: OWNER, target: { gateway: "gw", agentId: "dev", accountId: "acc_dev" } });
  await t.store.saveRepo(config());
  await t.emit({ action: "opened" });
  await tick(t.svc, t.ctx, (await t.store.run(KEY))!.due);
  assert.deepEqual(t.s.picks[0]!.exclude, ["acc_dev"]);
});

test("仓库配置的选人范围与评审要点: pool 作 ctx.dispatch.agents 的 group; 要点原样进评审会话提示词, 没写不带那一段", async () => {
  const t = setup();
  await t.store.saveRepo(config({ pool: "g_rev", notes: "重点看并发与错误处理\n生成的文件不用审" }));
  await t.emit({ action: "opened" });
  await tick(t.svc, t.ctx, (await t.store.run(KEY))!.due);
  assert.equal(t.s.picks[0]!.pool, "g_rev");
  assert.match(String(t.s.sends[0]!.text), /本仓评审要点[^\n]*\n重点看并发与错误处理\n生成的文件不用审/);
  const plain = setup();
  await plain.store.saveRepo(config());
  await plain.emit({ action: "opened" });
  await tick(plain.svc, plain.ctx, (await plain.store.run(KEY))!.due);
  assert.equal(plain.s.picks[0]!.pool, "");
  assert.doesNotMatch(String(plain.s.sends[0]!.text), /本仓评审要点/);
});

test("pickCore 按分组选人: 网关分组过滤 (协议 gatewayRowsOf, 连同子分组) 下, 选中分组外的账号不会被选; 空为全部账号", async () => {
  const t = setup();
  const ws = { groups: [{ id: "g_rev", name: "评审" }, { id: "g_sub", name: "子", parentId: "g_rev" }, { id: "g_dev", name: "开发" }], agents: [{ id: "a1", name: "甲", groupId: "g_dev", accountId: "acc1" }, { id: "a2", name: "乙", groupId: "g_sub", accountId: "acc2" }], accounts: [] };
  const groups: (string | undefined)[] = [];
  const defs = {
    [CR]: { ...codeReviewPlugin, create: () => t.svc },
    [STUB]: {
      id: STUB,
      create: () => null,
      aspects: {
        "agent.grant.issue": async (_x: unknown, jp: { input: { req: Record<string, unknown> } }) => {
          const grant = { id: `ctx_q${t.grants.size}`, uid: OWNER, perms: jp.input.req.perms };
          t.grants.set(grant.id, grant);
          return { grant, token: "hxc_q" };
        },
        "ctx.dispatch.agents": async (_x: unknown, jp: { input: { group?: string } }) => (groups.push(jp.input.group), { agents: gatewayRowsOf({ id: "gw", name: "g" }, ws as never, new Set(), jp.input.group).rows }),
        "ctx.dispatch.pick": async (_x: unknown, jp: { input: { agents: unknown[] } }) => ({ pick: jp.input.agents, stats: {} }),
        "agent.grant.revoke": async () => ({ revoked: true }),
      },
    },
  };
  const h = hub(defs, [row(CR, { name: manifest.name, contributes: manifest.contributes }), row(STUB)], { [OWNER]: [CR, STUB] });
  h.core.ctx = t.core.ctx;
  h.core.chats = { byKey: () => null, chat: () => ({}), patchChat: () => undefined };
  const base = { uid: OWNER, repo: REPO, number: 7, n: "1" as const, mode: "diff" as const, exclude: [] };
  const all = await pickCore(h.core as never)({ ...base, pool: "" });
  assert.equal(all.grant?.target?.accountId, "acc1", "全部账号时排在前面的开发组账号可选");
  const rev = await pickCore(h.core as never)({ ...base, pool: "g_rev" });
  assert.equal(rev.grant?.target?.accountId, "acc2", "只在评审组 (含子分组) 里选");
  const none = await pickCore(h.core as never)({ ...base, pool: "g_rev", exclude: ["acc2"] });
  assert.deepEqual([none.grant, none.why], [undefined, C.CR_NO_AGENT], "组里的人都排除了也不退回组外");
  assert.deepEqual(groups, [undefined, "g_rev", "g_rev"]);
});
