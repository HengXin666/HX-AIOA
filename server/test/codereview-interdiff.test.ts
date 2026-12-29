import assert from "node:assert/strict";
import { test } from "node:test";
import { CR_INTERDIFF_NONE, crAnchorKey, crChangedFiles, crDiffFiles, crPatchHashes, crReplyText, crRoundBudget, crTalks, crVerdictsFor, findingStep, gateSubmission, renderNumberedDiff, renderTransitionalDiff, type CrBudget, type CrFinding, type CrGateIn, type CrLedgerOp, type CrNewFinding, type VcsPrFile, type VcsPrThread } from "@hx-aioa/protocol";

// 过渡 diff 与逐轮收敛 (#2273 S6): 状态机一张表, 过渡 diff 不混进主线改动, 讨论串认新回复, 4 轮回放新发现不超预算
const KEY = { uid: "u1", repo: "o/r", number: 7 };
const file = (path: string, patch: string, status: VcsPrFile["status"] = "modified"): VcsPrFile => ({ path, status, patch, added: 0, removed: 0 });
const PREV = file("a.ts", "@@ -1,3 +1,4 @@\n const a = 1;\n+const b = a + 1;\n const c = 3;\n export { a };");
const HEAD = file("a.ts", "@@ -1,3 +1,5 @@\n const a = 1;\n+const b = a + 2;\n+const d = b * 2;\n const c = 3;\n export { a };");
// 作者把主线合进来: 上游把 c 改成 4, 上下文变了, 本 PR 的增删行没变
const MERGED = file("a.ts", "@@ -1,3 +1,4 @@\n const a = 1;\n+const b = a + 1;\n const c = 4;\n export { a };");

function finding(over: Partial<CrFinding> = {}): CrFinding {
  return { ...KEY, fp: "abcd1234abcd1234abcd1234", track: "abcd", path: "a.ts", line: 2, side: "RIGHT", window: "const a = 1;\n> const b = a + 1;\nconst c = 3;", severity: "must", title: "b 算错", body: { why: "w", suggestion: "", evidence: "e" }, status: "open", first: 1, last: 1, thread: "T1", root: 100, url: "", seen: 0, ours: 0, hint: "", reason: "", reopened: 0, ...over };
}

test("findingStep: 一张表; 锚丢 open / wontfix 进 lost, lost 只能重锚或关, PR 关掉记关前状态, 重开恢复", () => {
  const f = finding();
  assert.equal(findingStep(f, "lose")?.status, "lost");
  assert.equal(findingStep(finding({ status: "wontfix" }), "lose")?.status, "lost");
  assert.equal(findingStep(finding({ status: "resolved" }), "lose"), null, "已解决的锚丢了不管");
  assert.equal(findingStep(finding({ status: "lost" }), "still"), null);
  assert.deepEqual(crVerdictsFor("lost"), ["resolved", "reanchor"]);
  assert.deepEqual(crVerdictsFor("closed"), []);
  const closed = findingStep(finding({ status: "wontfix" }), "close")!;
  assert.equal(closed.status, "closed");
  assert.equal(findingStep(closed, "close"), null);
  const back = findingStep(closed, "restore")!;
  assert.equal(back.status, "wontfix");
  assert.equal(back.body.prior, undefined, "恢复后不留关前状态");
  assert.equal(findingStep(f, "restore"), null);
  assert.equal(findingStep(f, "owner")?.status, "resolved");
});

test("过渡 diff: 只给两份补丁之间变了的行, 被替换的上轮写法并排; scope 只含本轮新增与修改的行", () => {
  const d = renderTransitionalDiff([PREV], [HEAD], "def5678aaaa");
  assert.match(d.text, /本轮改动 \(相对上轮 def5678 的补丁\)/);
  assert.match(d.text, /2 \+ const b = a \+ 2;/);
  assert.match(d.text, /被替换的上轮写法[\s\S]*const b = a \+ 1;/);
  assert.deepEqual(d.scope, [crAnchorKey("a.ts", "RIGHT", 2), crAnchorKey("a.ts", "RIGHT", 3)]);
  assert.equal(renderTransitionalDiff([PREV], [PREV], "x").text, CR_INTERDIFF_NONE);
});

test("过渡 diff: 中途合进主线, 上游改的上下文不算本轮改动, 没混进 scope", () => {
  const d = renderTransitionalDiff([PREV], [MERGED, file("z.ts", "@@ -1 +1 @@\n-x\n+y")], "p");
  assert.equal(d.scope.filter((s) => s.endsWith(":a.ts")).length, 0, "a.ts 的增删行两份补丁一样");
  assert.ok(!d.text.includes("const c = 4"), "上下文不当本轮改动");
  assert.ok(d.files.includes("z.ts"), "本轮才进补丁的文件照常给");
});

test("讨论串插在锚着的块后面; 待重锚单列; 我们的回复显示为评审并去掉隐藏标记", () => {
  const threads: VcsPrThread[] = [{ id: "T1", root: 100, path: "a.ts", line: 2, outdated: false, resolved: false, comments: [{ id: 100, author: "me", body: "行评", at: 1 }, { id: 101, author: "foo", body: "已改成 +2", at: 2 }, { id: 102, author: "me", body: crReplyText("abcd", "看到了", 1), at: 3 }] }];
  const lost = finding({ fp: "eeee", track: "eeee", status: "lost", line: 9, thread: "", root: 0, title: "锚丢了" });
  const t = crTalks([finding(), lost], threads);
  assert.deepEqual(t.fresh, ["abcd"]);
  assert.deepEqual(t.seen, { abcd: 102 });
  const d = renderTransitionalDiff([PREV], [HEAD], "p", t.talks);
  assert.match(d.text, /2 \+ const b = a \+ 2;[\s\S]*讨论 abcd · 第 1 轮 · 未解决[\s\S]*@foo: 已改成 \+2[\s\S]*评审: 看到了/);
  assert.ok(!d.text.includes("cr-reply"), "隐藏标记不给 Agent");
  assert.match(d.text, /待重锚 \(必须给新锚或关掉\)\n  eeee · a.ts 9 行 · 锚丢了/);
  assert.deepEqual(crTalks([finding({ seen: 102 })], threads).fresh, [], "看过的回复不再算新");
  const onlyOurs = [{ ...threads[0]!, comments: [threads[0]!.comments[0]!, threads[0]!.comments[2]!] }];
  assert.deepEqual(crTalks([finding()], onlyOurs).fresh, [], "只有我们自己的回复不开答复轮");
});

test("基线丢失: 按补丁哈希挑出变了的文件", () => {
  const before = crPatchHashes([PREV, file("z.ts", "@@ -1 +1 @@\n-x\n+y")]);
  assert.deepEqual(crChangedFiles([HEAD, file("z.ts", "@@ -1 +1 @@\n-x\n+y")], before).map((f) => f.path), ["a.ts"]);
  assert.equal(crChangedFiles([HEAD], undefined).length, 1);
});

// 回放: 每轮新加一个文件, 贪心的评审 Agent 每轮交两倍预算的新发现, 被拒就按理由删, 最多交 3 次
const lines = (k: number, n: number) => Array.from({ length: n }, (_, i) => `const r${k}_${i} = compute${k}(${i});`);
const added = (k: number, n: number) => file(`r${k}.ts`, `@@ -0,0 +1,${n} @@\n${lines(k, n).map((l) => `+${l}`).join("\n")}`, "added");

function replayRound(k: number, rounds: number, ledger: CrFinding[], prev: VcsPrFile[], head: VcsPrFile[]) {
  const kind = k === 1 ? "full" : "follow";
  const budget: CrBudget = crRoundBudget(kind, k, rounds);
  const index = renderNumberedDiff(crDiffFiles(head)).anchors;
  const scope = k === 1 ? undefined : renderTransitionalDiff(prev, head, "p").scope;
  const want = budget.major + budget.nit;
  const candidate = (path: string, i: number, sev: CrNewFinding["severity"], text: string): CrNewFinding => ({ anchor: { path, side: "RIGHT", line: i + 1 }, severity: sev, title: `问题 ${path}:${i + 1}`, body: `第 ${i + 1} 行在 x 为空时会抛`, evidence: text });
  const mine = lines(k, 12).map((t, i) => candidate(`r${k}.ts`, i, k === 1 && i % 3 === 2 ? "nit" : "must", t)).slice(0, Math.max(2, want * 2));
  // 还试一条落在老文件上的 (不在本轮改动里)
  const stale = k > 1 ? [candidate("r1.ts", 11, "must", lines(1, 12)[11]!)] : [];
  let findings = [...stale, ...mine];
  const verdicts = ledger.filter((f) => f.status === "open").map((f) => ({ track: f.track, verdict: "still" as const, note: "还在" }));
  for (let tries = 0; tries < 3; tries++) {
    const x: CrGateIn = { key: KEY, seq: k, submission: { verdicts, findings, replies: [], summary: "s" }, index, ledger, budget, ignore: [], ...(scope ? { scope } : {}) };
    const out = gateSubmission(x);
    if (!out.rejected.length) return { budget, ops: out.ops, stale };
    const bad = new Set(out.rejected.map((r) => r.item));
    findings = findings.filter((_, i) => !bad.has(`findings[${i}]`));
    if (bad.has("findings")) findings = [...findings.filter((f) => f.severity !== "nit").slice(0, budget.major), ...findings.filter((f) => f.severity === "nit").slice(0, budget.nit)];
  }
  throw new Error(`第 ${k} 轮 3 次都没过闸门`);
}

test("回放 4 轮: 每轮新发现不超过预算表, 跟进轮只落在本轮改的行上, 总数不超过 6 + 3 + 2 + 1 + 1", () => {
  const rounds = 4;
  let ledger: CrFinding[] = [];
  let prev: VcsPrFile[] = [];
  let total = 0;
  for (let k = 1; k <= rounds; k++) {
    const head = Array.from({ length: k }, (_, i) => added(i + 1, 12));
    const { budget, ops } = replayRound(k, rounds, ledger, prev, head);
    const fresh = ops.filter((o): o is Extract<CrLedgerOp, { kind: "add" }> => o.kind === "add").map((o) => o.finding);
    assert.ok(fresh.filter((f) => f.severity !== "nit").length <= budget.major, `第 ${k} 轮必须改加建议改超预算`);
    assert.ok(fresh.filter((f) => f.severity === "nit").length <= budget.nit, `第 ${k} 轮顺手超预算`);
    if (k > 1) assert.ok(fresh.every((f) => f.path === `r${k}.ts` && f.severity === "must"), `第 ${k} 轮新发现只能是本轮改的行上的必须改`);
    assert.equal(budget.final, k === rounds);
    total += fresh.length;
    const sets = new Map(ops.filter((o) => o.kind === "set").map((o) => [o.finding.fp, o.finding]));
    ledger = [...ledger.map((f) => sets.get(f.fp) ?? f), ...fresh];
    prev = head;
  }
  assert.equal(total, 6 + 3 + 2 + 1 + 1);
  assert.ok(total <= 13);
});
