import assert from "node:assert/strict";
import { test } from "node:test";
import { CODEREVIEW_PLUGIN, type CrRound } from "@hx-aioa/protocol";
import manifest from "../../plugins/hengxin666.codereview/plugin.json";
import { OWNER, hub, row } from "./sdk-fixture";
import { fakeD1 } from "./d1-fake";

// 评审 Agent 的四个动作 (#2273 S3): 只经通用动作口, 写动作 submit 只有颁发时放进 grant.actions 的令牌能执行; 按令牌认轮, 中文报错
const { codeReviewPlugin, CodeReviewService } = await import("../src/codereview/plugin");
const { ctxActions, ctxActionRun } = await import("../src/ctx/plugin-actions");
const { pluginGrantActions } = await import("../src/ctx/grant-actions");

const CR = CODEREVIEW_PLUGIN;
const SUBMIT = `${CR}.submit`;
const OTHER = "t.other";
const VCS = "t.vcs";
const GATE = "t.gate";
const PATCH = "@@ -1,2 +1,3 @@ export function a() {\n   const x = 1;\n+  const y = 2;\n   return x;";
const META = { title: "修重试", body: "Closes #1", author: "foo", head: "h1", base: "b0", draft: false, url: "https://x/pull/7" };
const reads: string[] = [];
let rejectAll = false;

const otherActions = [{ id: `${OTHER}.add`, title: "加", write: true }];
const defs = (svc: InstanceType<typeof CodeReviewService>) => ({
  [CR]: { ...codeReviewPlugin, create: () => svc },
  [OTHER]: { id: OTHER, create: () => null, actions: { add: () => ({ ok: true }) } },
  [VCS]: {
    id: VCS,
    create: () => null,
    aspects: {
      "vcs.pr.read": async (_s: unknown, jp: { input: { base?: string; head: string } }) => (reads.push(`${jp.input.base}...${jp.input.head}`), { meta: META, files: [{ path: "a.ts", status: "modified", patch: PATCH, added: 1, removed: 0 }], truncated: false }),
      "vcs.pr.file.read": async (_s: unknown, jp: { input: { path: string; ref: string } }) => (jp.input.path === "a.ts" ? { text: `第一行 ${jp.input.ref}\n第二行\n第三行` } : {}),
    },
  },
  [GATE]: { id: GATE, create: () => null, aspects: { "codereview.finding.gate": async (_s: unknown, _jp: unknown, next: () => Promise<unknown>) => (rejectAll ? { rejected: [{ item: "findings[0]", why: "锚点不在本轮行号表里" }], ops: [] } : next()) } },
});

function setup(enabled: string[] = [CR, OTHER, VCS, GATE]) {
  const svc = new CodeReviewService(fakeD1().d1);
  const t = hub(defs(svc), [row(CR, { name: manifest.name, contributes: manifest.contributes }), row(OTHER, { contributes: { actions: otherActions } }), row(VCS), row(GATE)], { [OWNER]: enabled });
  const grants = new Map<string, object>();
  t.core.ctx = { store: { grant: (id: string) => grants.get(id) ?? null } };
  const grantOf = (id: string, actions?: readonly string[]) => {
    const g = { id, name: "评审", uid: OWNER, kind: "cloud-user", scope: { kind: "room", channel: "c1" }, perms: ["read"], ...(actions ? { actions: [...actions] } : {}) };
    grants.set(id, g);
    return g;
  };
  const roundOf = (over: Partial<CrRound> = {}): CrRound => ({ uid: OWNER, repo: "o/r", number: 7, n: "1", kind: "full", head: "h1", prev: "", base: "b0", mode: "diff", state: "dispatched", grant: "ctx_r1", gateway: "gw", account: "acc", project: "p", tries: 0, review: "", meta: null, at: 1, done: 0, ...over });
  return { ...t, svc, store: svc.storeForRound(), grantOf, roundOf };
}

const creq = (core: unknown, grant: object, action?: string, body?: unknown) => {
  const path = action ? `/api/v1/ctx/plugin-actions/${encodeURIComponent(action.split("/")[0]!)}/${action.split("/")[1]}` : "/api/v1/ctx/plugin-actions";
  const url = new URL(`http://x${path}`);
  return { core, url, params: action ? action.split("/") : [], grant, req: new Request(url, { method: action ? "POST" : "GET", ...(body === undefined ? {} : { body: JSON.stringify(body) }) }) } as never;
};
const run = async (core: unknown, grant: object, action: string, body: unknown = {}) => (await (await ctxActionRun(creq(core, grant, action, body))).json()) as Record<string, any>;
const fails = (status: number, re: RegExp) => (e: { status?: number; message?: string }) => e.status === status && re.test(String(e.message));

const SUB = { round: "1", verdicts: [], findings: [{ anchor: { path: "a.ts", line: 2 }, severity: "must", title: "y 没用上", body: "新加的 y 没人读", evidence: "const y = 2;" }], replies: [], summary: "一处必须改" };

test("颁令牌时放写动作: 只收发起插件自己清单里标了 write 的, 别的插件的写动作, 只读动作都填不进", () => {
  const t = setup();
  assert.deepEqual([...pluginGrantActions(t.core as never, CR, [SUBMIT, SUBMIT])], [SUBMIT]);
  assert.throws(() => pluginGrantActions(t.core as never, CR, [`${CR}.show`]), /不是插件/);
  assert.throws(() => pluginGrantActions(t.core as never, CR, [`${OTHER}.add`]), /不是插件/, "别的插件的写动作");
  assert.throws(() => pluginGrantActions(t.core as never, OTHER, [SUBMIT]), /不是插件/, "冒用别的插件的名义");
});

test("列表与执行同一判定: 带 actions 的令牌看得到也能交 submit [写], 普通外接令牌看不到且 403; 别的插件的写动作两种令牌都不行", async () => {
  const t = setup();
  const plain = t.grantOf("ctx_plain");
  const round = t.grantOf("ctx_r1", pluginGrantActions(t.core as never, CR, [SUBMIT]));
  const list = async (g: object) => ((await (await ctxActions(creq(t.core, g))).json()) as { actions: { name: string; write: boolean }[] }).actions.filter((a) => a.write).map((a) => a.name);
  assert.deepEqual(await list(plain), []);
  assert.deepEqual(await list(round), [SUBMIT]);
  await t.store.claimRound(t.roundOf());
  await assert.rejects(ctxActionRun(creq(t.core, plain, `${CR}/submit`, SUB)), fails(403, /写动作/));
  assert.equal((await run(t.core, round, `${CR}/submit`, SUB)).ok, true);
  for (const g of [plain, round]) await assert.rejects(ctxActionRun(creq(t.core, g, `${OTHER}/add`, {})), fails(403, /写动作/));
});

test("show / diff / file: 按令牌认轮, 按轮的 base...head 读 PR 并在内存缓存, 行号 diff 与带行号的文件", async () => {
  const t = setup();
  const g = t.grantOf("ctx_r1", pluginGrantActions(t.core as never, CR, [SUBMIT]));
  await t.store.claimRound(t.roundOf());
  reads.length = 0;
  const card = await run(t.core, g, `${CR}/show`);
  assert.match(card.text, /o\/r#7 第 1 轮/);
  assert.match(card.text, /修重试/);
  assert.deepEqual(card.budget, { severities: ["must", "should", "nit"], major: 6, nit: 3, final: false });
  const d = await run(t.core, g, `${CR}/diff`);
  assert.match(d.text, /^ {3}2 \+   const y = 2;$/m);
  assert.deepEqual(reads, ["b0...h1"], "同一轮只读一次 PR");
  await assert.rejects(ctxActionRun(creq(t.core, g, `${CR}/diff`, { file: "b.ts" })), fails(404, /没有文件 b\.ts/));
  const f = await run(t.core, g, `${CR}/file`, { path: "a.ts", from: 2 });
  assert.equal(f.text, "文件 a.ts @ h1 第 2-3 行 (共 3 行)\n2 | 第二行\n3 | 第三行");
  await assert.rejects(ctxActionRun(creq(t.core, g, `${CR}/file`, { path: "nope.ts" })), fails(404, /读不到 nope\.ts/));
});

test("submit: 存进 REVIEW_DB 并记已交; 不是本轮令牌, 错轮, 已交, 超时作废, 超 3 次各回中文报错", async () => {
  const t = setup();
  const g = t.grantOf("ctx_r1", pluginGrantActions(t.core as never, CR, [SUBMIT]));
  const stray = t.grantOf("ctx_stray", pluginGrantActions(t.core as never, CR, [SUBMIT]));
  await t.store.claimRound(t.roundOf());
  await assert.rejects(ctxActionRun(creq(t.core, stray, `${CR}/submit`, SUB)), fails(404, /没有对应的评审轮/));
  await assert.rejects(ctxActionRun(creq(t.core, g, `${CR}/submit`, { ...SUB, round: "2" })), fails(409, /属于第 1 轮, 不能交第 2 轮/));
  await assert.rejects(ctxActionRun(creq(t.core, g, `${CR}/submit`, { verdicts: [] })), fails(400, /summary/));
  assert.equal((await run(t.core, g, `${CR}/submit`, SUB)).ok, true);
  const saved = await t.store.roundByGrant("ctx_r1");
  assert.equal(saved?.state, "submitted");
  assert.equal(saved?.tries, 1);
  assert.equal(saved?.meta?.submission?.findings[0]?.evidence, "const y = 2;");
  await assert.rejects(ctxActionRun(creq(t.core, g, `${CR}/submit`, SUB)), fails(409, /已交并过了闸门/));
  await t.store.moveRound({ ...saved!, state: "expired" }, "submitted");
  await assert.rejects(ctxActionRun(creq(t.core, g, `${CR}/submit`, SUB)), fails(409, /超时作废/));
});

test("闸门退回整份: 占重交次数, 第 4 次直接拒收; 闸门由切点 codereview.finding.gate 换", async () => {
  const t = setup();
  const g = t.grantOf("ctx_r1", pluginGrantActions(t.core as never, CR, [SUBMIT]));
  await t.store.claimRound(t.roundOf());
  rejectAll = true;
  try {
    for (const left of [2, 1, 0]) {
      const r = await run(t.core, g, `${CR}/submit`, SUB);
      assert.equal(r.ok, false);
      assert.equal(r.left, left);
      assert.match(r.text, /锚点不在本轮行号表里/);
    }
    await assert.rejects(ctxActionRun(creq(t.core, g, `${CR}/submit`, SUB)), fails(409, /已交 3 次/));
    const r = await t.store.roundByGrant("ctx_r1");
    assert.deepEqual([r?.state, r?.tries, r?.meta?.rejected], ["dispatched", 3, 3]);
  } finally {
    rejectAll = false;
  }
});

test("插件没启用说 代码评审没启用; 没有代码托管授权时说读不到 PR", async () => {
  const off = setup([OTHER, VCS]);
  const g = off.grantOf("ctx_r1", [SUBMIT]);
  await assert.rejects(ctxActionRun(creq(off.core, g, `${CR}/show`)), fails(404, /^代码评审没启用$/));
  const noVcs = setup([CR]);
  const g2 = noVcs.grantOf("ctx_r1");
  await noVcs.store.claimRound(noVcs.roundOf());
  await assert.rejects(ctxActionRun(creq(noVcs.core, g2, `${CR}/show`)), fails(502, /读不到 o\/r 的这个 PR/));
});
