import assert from "node:assert/strict";
import { test } from "node:test";
import { ledgerCells, type BindingLedger, type VcsOpen } from "@hx-aioa/protocol";
import { memberWho, ownerWho } from "./chat-core";
import { G, OTHER, STRANGER, setup } from "./topic-core";

// #2259 落实总账: GET /api/v1/bindings 跨群汇总原话绑定; 读不到的群整群不出现, 新动静在前翻页, 计数看全部, 假完成看 issue 开没开
const PR_URL = (n: number) => `https://github.com/o/r/pull/${n}`;

async function seed(open: VcsOpen | null) {
  const t = setup();
  t.rooms.add(G, STRANGER, "member");
  const b = t.chats.bindings;
  const s1 = (await t.post("把登录页白屏修了")).seq;
  const s2 = (await t.post("构建慢的问题查一下")).seq;
  const s3 = (await t.post("别的群的活", { channel: OTHER })).seq;
  const s4 = (await t.post("部署脚本加重试")).seq;
  b.apply(G, s1, { kind: "dispatch", agent: "Hark", issue: 11, at: 10 });
  b.applyPr({ action: "opened", number: 21, url: PR_URL(21), body: "Closes #11", branch: "x", at: 11 });
  b.applyPr({ action: "merged", number: 21, url: PR_URL(21), body: "Closes #11", branch: "x", at: 12 });
  b.apply(G, s2, { kind: "dispatch", agent: "Muse", issue: 12, at: 20 });
  b.apply(OTHER, s3, { kind: "dispatch", agent: "Hark", issue: 13, at: 30 });
  b.apply(G, s4, { kind: "dispatch", agent: "Hark", issue: 14, at: 5 });
  b.applyPr({ action: "merged", number: 24, url: PR_URL(24), body: "Closes #14", branch: "y", at: 6 });
  b.applyDeploy({ title: "feat: 重试 (#24)", url: "https://github.com/o/r/actions/runs/1", at: 7 });
  if (open) {
    const aspect = { plugin: "test", run: async () => open };
    Object.assign(t.core, { l2a: { aspects: (p: string) => (p === "vcs.items.open" ? [aspect] : []) } });
  }
  const get = async (who = ownerWho, q = "") => {
    const r = await t.api(who, "GET", `/api/v1/bindings${q}`);
    assert.equal(r.status, 200);
    return r.body as unknown as BindingLedger;
  };
  return { t, get, seqs: { s1, s2, s3, s4 } };
}

test("主人看全部群, 新动静在前; 成员读不到的群整群不出现, 计数也不算", async () => {
  const { get, seqs } = await seed(null);
  const all = await get();
  assert.deepEqual(all.rows.map((r) => r.seq), [seqs.s3, seqs.s2, seqs.s1, seqs.s4]);
  assert.equal(all.summary.total, 4);
  assert.equal(all.known, false);
  const r1 = all.rows.find((r) => r.seq === seqs.s1)!;
  assert.equal(r1.roomTitle, `群${G}`);
  assert.equal(r1.said?.text, "把登录页白屏修了");
  assert.equal(r1.said?.name, "主人");
  assert.deepEqual(r1.prItems, [{ n: 21, url: PR_URL(21) }]);
  assert.deepEqual(r1.issueItems, [{ n: 11, url: "https://github.com/o/r/issues/11" }]);
  const mem = await get(memberWho(STRANGER));
  assert.ok(mem.rows.every((r) => r.room === G));
  assert.equal(mem.summary.total, 3);
  const out = await get(memberWho("u_none"));
  assert.deepEqual([out.rows.length, out.summary.total], [0, 0]);
});

test("翻页: limit 截断给 next, before 接着翻不重不漏; stage 只筛行不改计数", async () => {
  const { get, seqs } = await seed(null);
  const p1 = await get(ownerWho, "?limit=2");
  assert.deepEqual(p1.rows.map((r) => r.seq), [seqs.s3, seqs.s2]);
  assert.ok(p1.next);
  const p2 = await get(ownerWho, `?limit=2&before=${encodeURIComponent(p1.next!)}`);
  assert.deepEqual(p2.rows.map((r) => r.seq), [seqs.s1, seqs.s4]);
  assert.equal(p2.next, undefined);
  const merged = await get(ownerWho, "?stage=merged");
  assert.deepEqual(merged.rows.map((r) => r.seq), [seqs.s1]);
  assert.equal(merged.summary.total, 4);
});

test("计数: 每个阶段几句; 不知道 issue 开没开时不判假完成; 已落实 = 部署过的", async () => {
  const { get } = await seed(null);
  const s = (await get()).summary;
  assert.deepEqual(s.byStage, { dispatched: 2, started: 0, pr: 0, merged: 1, deployed: 1, verified: 0 });
  assert.deepEqual([s.total, s.going, s.fake, s.done], [4, 3, 0, 1]);
});

test("假完成: issue 全关了却没部署 (合入停在黄) 算; 还开着的不算; ?stage=fake 只给这些", async () => {
  const { get, seqs } = await seed({ known: true, issues: [12, 13], prs: [] });
  const all = await get();
  assert.deepEqual([all.summary.fake, all.summary.going, all.summary.done], [1, 2, 1]);
  const r1 = all.rows.find((r) => r.seq === seqs.s1)!;
  assert.equal(r1.fakeDone, true);
  assert.deepEqual(r1.issueItems.map((i) => i.state), ["closed"]);
  assert.deepEqual(r1.prItems.map((i) => i.state), ["merged"]);
  assert.equal(all.rows.find((r) => r.seq === seqs.s2)!.issueItems[0]!.state, "open");
  assert.deepEqual((await get(ownerWho, "?stage=fake")).rows.map((r) => r.seq), [seqs.s1]);
  assert.deepEqual(ledgerCells("merged"), [1, 1, 1, 2, 0, 0], "合入没部署那格是黄");
});

test("部署了但 PR 还开着也算假完成", async () => {
  const { get, seqs } = await seed({ known: true, issues: [12, 13], prs: [24] });
  const all = await get();
  assert.equal(all.rows.find((r) => r.seq === seqs.s4)!.fakeDone, true);
  assert.deepEqual([all.summary.fake, all.summary.done], [2, 0]);
});

test("同一次唤醒再开总账不再读整表; 绑定有写后才重读", async () => {
  const { t, get, seqs } = await seed(null);
  const exec = t.sql.exec.bind(t.sql);
  let scans = 0;
  t.sql.exec = ((q: string, ...a: unknown[]) => ((scans += Number(q === "SELECT body FROM topic_bind")), exec(q, ...(a as never[])))) as typeof t.sql.exec;
  await get();
  await get(ownerWho, "?limit=1");
  assert.equal(scans, 1);
  t.chats.bindings.apply(G, seqs.s2, { kind: "start", at: 40 });
  assert.equal((await get()).rows[0]!.seq, seqs.s2);
  assert.equal(scans, 2);
});
