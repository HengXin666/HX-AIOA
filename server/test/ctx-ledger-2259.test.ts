import assert from "node:assert/strict";
import { test } from "node:test";
import type { CtxLedger } from "@hx-aioa/protocol";
import { notifyBindings } from "../src/topic/binding-notify";
import type { BindingStep } from "../src/topic/binding-store";
import { ownerWho } from "./chat-core";
import { G, OTHER, setup, topicOf } from "./topic-core";

// #2259: 外接令牌读落实总账 GET /api/v1/ctx/ledger, 范围内的原话绑定带已发的落实提醒, Agent 自己核推进与通知幂等
const PR_URL = (n: number) => `https://github.com/o/r/pull/${n}`;

async function world() {
  const t = setup();
  Object.assign(t.core, { files: { track: async () => {} } });
  const b = t.chats.bindings;
  const tp = topicOf(await t.api(ownerWho, "POST", `/api/v1/chats/${G}/topics`, { title: "落实", tag: "修复" }));
  const s1 = (await t.post("把登录页白屏修了")).seq;
  const s2 = (await t.post("别的议题的活")).seq;
  const s3 = (await t.post("别的群的活", { channel: OTHER })).seq;
  b.apply(G, s1, { kind: "dispatch", agent: "Hark", topic: tp.id, issue: 11, at: 10 });
  b.apply(G, s2, { kind: "dispatch", agent: "Muse", issue: 12, at: 20 });
  b.apply(OTHER, s3, { kind: "dispatch", agent: "Hark", issue: 13, at: 30 });
  const merge = async () => {
    const steps: BindingStep[] = [];
    b.applyPr({ action: "opened", number: 21, url: PR_URL(21), body: "Closes #11", branch: "x", at: 11 }, steps);
    b.applyPr({ action: "merged", number: 21, url: PR_URL(21), body: "Closes #11", branch: "x", at: 12 }, steps);
    return notifyBindings(t.core, steps);
  };
  return { t, tp, merge, seqs: { s1, s2, s3 } };
}

const ledger = (r: { status: number; body: Record<string, unknown> }) => {
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body as unknown as CtxLedger;
};

test("群范围令牌: 只给本群原话, 合入后带一条提醒, 重放不多发", async () => {
  const { t, merge, seqs } = await world();
  const g = await t.grant({ kind: "room", channel: G }, ["read"]);
  const before = ledger(await g.req("GET", "/ledger"));
  assert.deepEqual(before.rows.map((r) => r.seq).sort(), [seqs.s1, seqs.s2].sort());
  assert.ok(before.rows.every((r) => r.notices.length === 0));
  assert.equal(await merge(), 1);
  const after = ledger(await g.req("GET", "/ledger"));
  const r1 = after.rows.find((r) => r.seq === seqs.s1)!;
  assert.equal(r1.stage, "merged");
  assert.equal(r1.said?.text, "把登录页白屏修了");
  assert.deepEqual(r1.notices.map((n) => n.step), ["merged"]);
  assert.equal(await merge(), 0);
  const again = ledger(await g.req("GET", "/ledger")).rows.find((r) => r.seq === seqs.s1)!;
  assert.deepEqual(again.notices, r1.notices);
  assert.equal(ledger(await g.req("GET", "/ledger?stage=merged")).rows.length, 1);
  assert.equal((await g.req("GET", `/ledger?room=${OTHER}`)).status, 403);
});

test("议题范围令牌只给它议题下的原话; 按议题读; 没 read 拒", async () => {
  const { t, tp, seqs } = await world();
  const g = await t.grant({ kind: "room", channel: G, topic: tp.id } as never, ["read"]);
  assert.deepEqual(ledger(await g.req("GET", "/ledger")).rows.map((r) => r.seq), [seqs.s1]);
  assert.deepEqual(ledger(await g.req("GET", `/ledger?topic=${tp.id}`)).rows.map((r) => r.seq), [seqs.s1]);
  assert.equal((await g.req("GET", "/ledger?topic=99999")).status, 404);
  const room = await t.grant({ kind: "room", channel: G }, ["read"]);
  assert.deepEqual(ledger(await room.req("GET", `/ledger?topic=${tp.id}`)).rows.map((r) => r.seq), [seqs.s1]);
  const nr = await t.grant({ kind: "room", channel: G }, ["listen"]);
  assert.equal((await nr.req("GET", "/ledger")).status, 403);
});
