import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { test } from "node:test";
import { ledgerRoomOf, type BindingLedger, type CtxLedger, type LedgerRow } from "@hx-aioa/protocol";
import type { Core } from "../src/core";
import { handleHxoaPush } from "../src/hxoa/push";
import { PushWorkerCache, hxoaPushViaWorker } from "../src/hxoa/push-worker";
import { memberWho, OWNER_UID, ownerWho } from "./chat-core";
import { ORIGIN, T0, setup as pushSetup } from "./hxoa-push-harness";
import { G, STRANGER, setup } from "./topic-core";

// #2622 归档: 主人手动归档 / 取消, PR 合入且通过后自动归; 归档的行默认不在总账列表与计数里, ?stage=archived 只看它们
const SEQ = 2 ** 52 + 7;
const row = (r: { status: number; body: Record<string, unknown> }) => {
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body as unknown as LedgerRow;
};

test("接口: 非主人归档 403, 坏正文 400; 归档后默认列表与计数不含, ?stage=archived 只列它, summary.archived 计数; 取消归档回来", async () => {
  const t = setup();
  const room = ledgerRoomOf(OWNER_UID);
  t.chats.bindings.apply(room, SEQ, { kind: "dispatch-report", conn: "c1", id: "w8", name: "Heng_Xin", state: "replied", text: "登记主人规则", agent: "leader", at: 1 });
  const reg = row(await t.api(ownerWho, "POST", "/api/v1/bindings", { text: "另一件", agents: ["cloud-pxy"] }));
  t.rooms.add(G, STRANGER, "member");
  assert.equal((await t.api(memberWho(STRANGER), "POST", "/api/v1/bindings/archive", { room, seq: SEQ, archived: true })).status, 403);
  assert.equal((await t.api(ownerWho, "POST", "/api/v1/bindings/archive", { room, seq: SEQ, archived: "yes" })).status, 400);
  assert.equal((await t.api(ownerWho, "POST", "/api/v1/bindings/archive", { room, seq: 99, archived: true })).status, 404);
  const a = row(await t.api(ownerWho, "POST", "/api/v1/bindings/archive", { room, seq: SEQ, archived: true }));
  assert.deepEqual([a.archived?.auto, a.dispatch?.state, a.said?.text], [false, "replied", "登记主人规则"]);
  const list = (await t.api(ownerWho, "GET", "/api/v1/bindings")).body as unknown as BindingLedger;
  assert.deepEqual(
    list.rows.map((r) => r.seq),
    [reg.seq],
  );
  assert.deepEqual([list.summary.total, list.summary.archived], [1, 1]);
  const arch = (await t.api(ownerWho, "GET", "/api/v1/bindings?stage=archived")).body as unknown as BindingLedger;
  assert.deepEqual(
    arch.rows.map((r) => r.seq),
    [SEQ],
  );
  assert.equal(arch.summary.total, 1, "计数仍是没归档的");
  const g = await t.grant({ kind: "room", channel: G }, ["read"]);
  const ctx = (await g.req("GET", "/ledger")).body as unknown as CtxLedger;
  assert.ok(!ctx.rows.some((r) => r.seq === SEQ), "外接令牌读总账也默认不含归档");
  const back = row(await t.api(ownerWho, "POST", "/api/v1/bindings/archive", { room, seq: SEQ, archived: false }));
  assert.equal(back.archived, undefined);
  assert.equal(((await t.api(ownerWho, "GET", "/api/v1/bindings")).body as unknown as BindingLedger).summary.archived, 0);
});

test("接口: 合入后主人点通过, 回的行带自动归档, 默认列表里没有了", async () => {
  const t = setup();
  const room = ledgerRoomOf(OWNER_UID);
  t.chats.bindings.apply(room, SEQ, { kind: "dispatch-report", conn: "c1", id: "w9", name: "Heng_Xin", state: "merged", pr: 2251, repo: "HengXin666/HX-AIOA", text: "CF DO 时长压到 10% 以下", agent: "Mmai", at: 1 });
  const pass = row(await t.api(ownerWho, "POST", "/api/v1/bindings/review", { room, seq: SEQ, verdict: "pass" }));
  assert.equal(pass.archived?.auto, true);
  const list = (await t.api(ownerWho, "GET", "/api/v1/bindings")).body as unknown as BindingLedger;
  assert.deepEqual([list.rows.length, list.summary.archived], [0, 1]);
});

test("Worker: 带 dispatch 的推送一律进 Hub (要写盘面), 不在边缘吞", async () => {
  const t = await pushSetup();
  let into = 0;
  const hub = { fetch: async (req: Request) => (into++, handleHxoaPush(t.core as Core, req, t.conn, T0)) };
  const cache = new PushWorkerCache();
  const body = { type: "dispatch", at: T0, server: "hxoad-local", id: "w1", state: "sent", text: "插件界面局部更新" };
  const raw = JSON.stringify(body);
  const sig = "sha256=" + createHmac("sha256", t.f.push!.secret!).update(raw).digest("hex");
  const url = new URL(`${ORIGIN}/api/v1/hxoa/${t.conn}/push`);
  for (let i = 0; i < 2; i++) {
    const req = new Request(url, { method: "POST", body: raw, headers: { "X-Hxoa-Signature": sig, "X-Hxoa-Event": "dispatch" } });
    const res = (await hxoaPushViaWorker(hub, req, url, new Headers(req.headers), cache, T0 + i))!;
    assert.equal(res.status, 200);
  }
  assert.equal(into, 2);
});
