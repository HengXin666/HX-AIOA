import assert from "node:assert/strict";
import { test } from "node:test";
import type { CrFinding, CrRepo, CrRound, CrRun, CrRunKey } from "@hx-aioa/protocol";
import type { ReviewStore } from "../src/codereview/store";

// ReviewStore 的契约 (#2273): 每个实现各跑一遍, 过了才算能用; 只经接口读写, 不看表
const A = "u-a";
const B = "u-b";
const REPO = "o/r";
const T0 = 1_000;

const repoOf = (uid: string, over: Partial<CrRepo> = {}): CrRepo => ({ uid, repo: REPO, enabled: true, context: "diff", rounds: 4, pool: "", notes: "", ignore: ["pnpm-lock.yaml"], updated: T0, ...over });
const RUN: CrRunKey = { uid: A, repo: REPO, number: 7 };
const runOf = (over: Partial<CrRun> = {}): CrRun => ({ ...RUN, state: "idle", head: "h1", base: "b0", reviewed: "", round: 0, replies: 0, misses: 0, due: 0, verdict: "", summary: "", updated: T0, ...over });
const roundOf = (over: Partial<CrRound> = {}): CrRound => ({
  ...RUN,
  n: "1",
  kind: "full",
  head: "h1",
  prev: "",
  base: "b0",
  mode: "diff",
  state: "dispatched",
  grant: "g1",
  gateway: "gw",
  account: "acc",
  project: "p1",
  tries: 0,
  review: "",
  meta: { files: { "a.ts": "x1" }, ms: 1 },
  at: T0,
  done: 0,
  ...over,
});
const findingOf = (fp: string, over: Partial<CrFinding> = {}): CrFinding => ({
  ...RUN,
  fp,
  track: fp.slice(0, 4),
  path: "a.ts",
  line: 3,
  side: "RIGHT",
  window: "x()",
  severity: "must",
  title: "问题",
  body: { why: "会错", suggestion: "改", evidence: "x()" },
  status: "open",
  first: 1,
  last: 1,
  thread: "",
  root: 0,
  url: "",
  seen: 0,
  ours: 0,
  hint: "",
  reason: "",
  reopened: 0,
  ...over,
});

export function reviewStoreContract(name: string, make: () => Promise<ReviewStore>): void {
  test(`${name}: 仓库配置按 (uid, repo) 存, 两个账号配同一仓库互不覆盖`, async () => {
    const s = await make();
    await s.saveRepo(repoOf(A, { rounds: 3 }));
    await s.saveRepo(repoOf(B, { rounds: 6, enabled: false }));
    await s.saveRepo(repoOf(A, { rounds: 5 }));
    assert.deepEqual(await s.repo(A, REPO), repoOf(A, { rounds: 5 }));
    assert.deepEqual(await s.repo(B, REPO), repoOf(B, { rounds: 6, enabled: false }));
    assert.deepEqual(await s.repos(A), [repoOf(A, { rounds: 5 })]);
    assert.equal(await s.repo(A, "o/none"), null);
  });

  test(`${name}: putRun 新建只成一次, 改写要状态相符`, async () => {
    const s = await make();
    assert.equal(await s.putRun(runOf(), null), true);
    assert.equal(await s.putRun(runOf({ head: "other" }), null), false);
    assert.equal(await s.putRun(runOf({ state: "queued", due: 50 }), "running"), false);
    assert.deepEqual(await s.run(RUN), runOf());
    assert.equal(await s.putRun(runOf({ state: "queued", due: 50 }), "idle"), true);
    assert.equal((await s.run(RUN))?.state, "queued");
    assert.equal(await s.run({ ...RUN, uid: B }), null);
  });

  test(`${name}: due 只给到点的 queued`, async () => {
    const s = await make();
    await s.putRun(runOf({ number: 1, state: "queued", due: 100 }), null);
    await s.putRun(runOf({ number: 2, state: "queued", due: 300 }), null);
    await s.putRun(runOf({ number: 3, state: "running", due: 50 }), null);
    assert.deepEqual((await s.due(200)).map((r) => r.number), [1]);
  });

  test(`${name}: 并发占同一轮只有一个成`, async () => {
    const s = await make();
    const bids = Array.from({ length: 8 }, (_, i) => roundOf({ grant: `g${i}`, account: `acc${i}` }));
    const won = await Promise.all(bids.map((r) => s.claimRound(r)));
    assert.equal(won.filter(Boolean).length, 1);
    const winner = bids[won.indexOf(true)]!;
    for (const b of bids) assert.deepEqual(await s.roundByGrant(b.grant), b === winner ? winner : null);
    assert.equal(await s.claimRound(roundOf({ n: "r1", kind: "reply", grant: "gr" })), true);
    assert.equal(await s.claimRound(roundOf({ uid: B, grant: "gb" })), true);
  });

  test(`${name}: moveRound 按期望状态走, openRounds 只列没发布完的`, async () => {
    const s = await make();
    await s.claimRound(roundOf());
    await s.claimRound(roundOf({ n: "2", grant: "g2", meta: null }));
    assert.equal(await s.moveRound(roundOf({ state: "published" }), { state: "submitted", tries: 0 }), false);
    assert.equal(await s.moveRound(roundOf({ state: "submitted", tries: 1 }), { state: "dispatched", tries: 0 }), true);
    assert.equal(await s.moveRound(roundOf({ state: "published", done: 9 }), { state: "submitted", tries: 1 }), true);
    // 两个并发退回都读到 tries 0: 只有一个能把次数记上, 另一个拿 false
    const r2 = roundOf({ n: "2", grant: "g2", meta: null, tries: 1 });
    assert.equal(await s.moveRound(r2, { state: "dispatched", tries: 0 }), true);
    assert.equal(await s.moveRound(r2, { state: "dispatched", tries: 0 }), false);
    assert.deepEqual(await s.roundByGrant("g1"), roundOf({ state: "published", done: 9 }));
    assert.deepEqual((await s.openRounds()).map((r) => r.n), ["2"]);
  });

  test(`${name}: round 按 (run, n) 取一轮, 别的 run 与轮号不串`, async () => {
    const s = await make();
    await s.claimRound(roundOf());
    await s.claimRound(roundOf({ uid: B, grant: "gb" }));
    assert.deepEqual(await s.round(RUN, "1"), roundOf());
    assert.equal((await s.round({ ...RUN, uid: B }, "1"))?.grant, "gb");
    assert.equal(await s.round(RUN, "2"), null);
    assert.equal(await s.round({ ...RUN, number: RUN.number + 1 }, "1"), null);
  });

  test(`${name}: rounds 列一个 PR 的全部轮按开始时刻, dropRepo 只删这个账号这个仓库`, async () => {
    const s = await make();
    await s.claimRound(roundOf({ n: "2", at: T0 + 2, grant: "g2" }));
    await s.claimRound(roundOf({ at: T0 + 1 }));
    await s.claimRound(roundOf({ uid: B, grant: "gb" }));
    assert.deepEqual((await s.rounds(RUN)).map((r) => r.n), ["1", "2"]);
    assert.deepEqual(await s.rounds({ ...RUN, number: RUN.number + 1 }), []);
    await s.saveRepo(repoOf(A));
    await s.saveRepo(repoOf(B));
    await s.dropRepo(A, REPO);
    assert.equal(await s.repo(A, REPO), null);
    assert.equal((await s.repo(B, REPO))?.uid, B);
    await s.dropRepo(A, REPO);
  });

  test(`${name}: 台账一个事务, 中途坏一步整批不留痕`, async () => {
    const s = await make();
    await s.applyLedger(RUN, [{ kind: "add", finding: findingOf("f1") }]);
    const before = await s.ledger(RUN);
    const bad = findingOf("f3", { severity: "bogus" as CrFinding["severity"] });
    await assert.rejects(
      s.applyLedger(RUN, [
        { kind: "add", finding: findingOf("f2") },
        { kind: "set", from: "open", finding: findingOf("f1", { status: "resolved", last: 2, thread: "T1", root: 11 }) },
        { kind: "add", finding: bad },
      ]),
    );
    assert.deepEqual(await s.ledger(RUN), before);
  });

  test(`${name}: 同一批台账重跑收敛, lost 能回到 open, 别的账号看不到`, async () => {
    const s = await make();
    const ops = [
      { kind: "add", finding: findingOf("f1", { thread: "T1", root: 11, url: "u#discussion_r11" }) },
      { kind: "add", finding: findingOf("f2", { severity: "nit" }) },
    ] as const;
    await s.applyLedger(RUN, [...ops]);
    await s.applyLedger(RUN, [...ops]);
    const lost = findingOf("f1", { status: "lost", last: 2, thread: "T1", root: 11, url: "u#discussion_r11" });
    await s.applyLedger(RUN, [{ kind: "set", from: "open", finding: lost }]);
    await s.applyLedger(RUN, [{ kind: "set", from: "open", finding: findingOf("f1", { status: "resolved" }) }]);
    assert.deepEqual(await s.ledger(RUN), [lost, findingOf("f2", { severity: "nit" })]);
    const back = { ...lost, status: "open", line: 9, window: "y()", last: 3 } as const;
    await s.applyLedger(RUN, [{ kind: "set", from: "lost", finding: back }]);
    assert.deepEqual((await s.ledger(RUN))[0], back);
    assert.deepEqual(await s.ledger({ ...RUN, uid: B }), []);
  });

  test(`${name}: runs 按账号, 新的在前, before 翻页`, async () => {
    const s = await make();
    for (const n of [1, 2, 3]) await s.putRun(runOf({ number: n, updated: T0 + n }), null);
    await s.putRun(runOf({ uid: B, number: 9, updated: T0 + 9 }), null);
    assert.deepEqual((await s.runs(A, 2)).map((r) => r.number), [3, 2]);
    assert.deepEqual((await s.runs(A, 2, T0 + 2)).map((r) => r.number), [1]);
  });

  test(`${name}: recentRounds 按账号新的在前, 只带评审 Agent 与新开 / 判已解决条数`, async () => {
    const s = await make();
    const anchor = { path: "a.ts", side: "RIGHT", line: 3 } as const;
    const found = { anchor, severity: "must", title: "t", body: "b", evidence: "e" } as const;
    const submission = { verdicts: [{ track: "aaaa", verdict: "resolved", note: "" }, { track: "bbbb", verdict: "still", note: "" }], findings: [found, found], replies: [], summary: "" } as const;
    await s.claimRound(roundOf({ n: "1", state: "published", at: T0, meta: { agent: "评审-1", submission } }));
    await s.claimRound(roundOf({ n: "2", at: T0 + 1, meta: null }));
    await s.claimRound(roundOf({ uid: B, n: "1", at: T0 + 2 }));
    const got = await s.recentRounds(A, 5);
    assert.deepEqual(got.map((r) => [r.n, r.state, r.agent, r.found, r.resolved]), [["2", "dispatched", "", 0, 0], ["1", "published", "评审-1", 2, 1]]);
    assert.equal((await s.recentRounds(A, 1)).length, 1);
  });
}
