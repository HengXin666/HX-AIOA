import assert from "node:assert/strict";
import { test } from "node:test";
import { applyBindingEvent, ledgerCells, ledgerRoomOf, REVIEW_PASS_REF, type Binding, type BindingEvent, type BindingLedger, type CtxLedger, type LedgerRow } from "@hx-aioa/protocol";
import { eventText } from "../src/event-text";
import { memberWho, OWNER_UID, ownerWho } from "./chat-core";
import { G, STRANGER, setup } from "./topic-core";

// #2622 全局盘面: 主人手工登记 (hxoa 派的活), 主人验收通过 / 打回, 补截图与入口; 只许主人, 登记的行只有主人看得到
const KEY = { room: "ledger:u", seq: 1 };
const SHOT = "https://example.com/a.png";
const REG: BindingEvent = { kind: "register", text: "全局盘面", name: "Heng_Xin", agents: ["cloud-V2"], issues: [2622], prs: [], entry: "#/overview/ledger", shots: [SHOT], at: 1 };

test("reducer: 登记设原话, 入口, 派给谁, 截图证据; 带 PR 号直接到 PR 格; 重放原样返回", () => {
  const b = applyBindingEvent(undefined, KEY, REG);
  assert.deepEqual(b.said, { text: "全局盘面", name: "Heng_Xin", ts: 1 });
  assert.equal(b.entry, "#/overview/ledger");
  assert.deepEqual([b.agents, b.issues, b.stage], [["cloud-V2"], [2622], "dispatched"]);
  assert.deepEqual(b.evidence, [{ kind: "shot", ref: SHOT, at: 1 }]);
  assert.equal(applyBindingEvent(b, KEY, REG), b);
  assert.equal(applyBindingEvent(undefined, KEY, { ...REG, prs: [2630] }).stage, "pr");
  const more = applyBindingEvent(b, KEY, { kind: "evidence", shots: [SHOT, "https://example.com/b.png"], at: 2 });
  assert.deepEqual(
    more.evidence.map((e) => e.ref),
    [SHOT, "https://example.com/b.png"],
  );
  assert.equal(applyBindingEvent(more, KEY, { kind: "evidence", shots: [SHOT], at: 3 }), more);
});

test("reducer: 通过不要求部署, 直接到验收格并记证据; 打回不退阶段, 留一句话", () => {
  const b = applyBindingEvent(undefined, KEY, REG);
  const pass = applyBindingEvent(b, KEY, { kind: "review", verdict: "pass", by: OWNER_UID, at: 5 });
  assert.equal(pass.stage, "verified");
  assert.deepEqual(ledgerCells(pass.stage), [1, 1, 1, 1, 1, 1]);
  assert.ok(pass.evidence.some((e) => e.kind === "verify" && e.ref === REVIEW_PASS_REF));
  assert.equal(applyBindingEvent(pass, KEY, { kind: "review", verdict: "pass", by: OWNER_UID, at: 9 }), pass, "再点一次通过不改行");
  const rej = applyBindingEvent(b, KEY, { kind: "review", verdict: "reject", note: "没截图", by: OWNER_UID, at: 6 });
  assert.equal(rej.stage, "dispatched");
  assert.deepEqual(rej.review, { verdict: "reject", note: "没截图", by: OWNER_UID, at: 6 });
});

test("reducer: 打回后来了真进展 (PR) 清掉打回; 重放旧事件不清; 通过的不清", () => {
  const key = { room: G, seq: 7 };
  let b: Binding = applyBindingEvent(undefined, key, { kind: "dispatch", agent: "Hark", issue: 11, at: 1 });
  b = applyBindingEvent(b, key, { kind: "start", at: 2 });
  const rej = applyBindingEvent(b, key, { kind: "review", verdict: "reject", note: "没部署", by: OWNER_UID, at: 3 });
  assert.equal(applyBindingEvent(rej, key, { kind: "start", at: 4 }), rej, "重放开工不算进展");
  const pr = applyBindingEvent(rej, key, { kind: "pr", action: "opened", pr: 21, url: "https://github.com/o/r/pull/21", at: 5 });
  assert.equal(pr.stage, "pr");
  assert.equal(pr.review, undefined);
  const pass = applyBindingEvent(pr, key, { kind: "review", verdict: "pass", by: OWNER_UID, at: 6 });
  const later = applyBindingEvent(pass, key, { kind: "deploy", ref: "https://github.com/o/r/actions/runs/1", at: 7 });
  assert.equal(later.review?.verdict, "pass");
});

test("老行 (没有新字段) 重放 JSON 不变", () => {
  const key = { room: G, seq: 8 };
  const b = applyBindingEvent(undefined, key, { kind: "dispatch", agent: "Hark", issue: 11, at: 1 });
  assert.deepEqual(Object.keys(b).sort(), ["agents", "evidence", "issues", "prs", "room", "seq", "stage", "updatedAt"]);
  assert.equal(applyBindingEvent(b, key, { kind: "dispatch", agent: "Hark", issue: 11, at: 2 }), b);
});

const row = (r: { status: number; body: Record<string, unknown> }) => {
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body as unknown as LedgerRow;
};

test("接口: 非主人登记 / 验收 / 补证据都 403; 主人登记后 GET 只给主人看到这一行", async () => {
  const t = setup();
  t.rooms.add(G, STRANGER, "member");
  const mem = memberWho(STRANGER);
  assert.equal((await t.api(mem, "POST", "/api/v1/bindings", { text: "x" })).status, 403);
  assert.equal((await t.api(mem, "POST", "/api/v1/bindings/review", { room: G, seq: 1, verdict: "pass" })).status, 403);
  assert.equal((await t.api(mem, "POST", "/api/v1/bindings/evidence", { room: G, seq: 1, shots: [SHOT] })).status, 403);
  assert.equal((await t.api(ownerWho, "POST", "/api/v1/bindings", { text: "" })).status, 400);
  assert.equal((await t.api(ownerWho, "POST", "/api/v1/bindings", { text: "x", shots: ["http://a/b.png"] })).status, 400);
  const r = row(await t.api(ownerWho, "POST", "/api/v1/bindings", { text: "全局盘面", agents: ["cloud-V2"], issues: [2622], entry: "#/overview/ledger", shots: [SHOT] }));
  assert.equal(r.room, ledgerRoomOf(OWNER_UID));
  assert.equal(r.said?.text, "全局盘面");
  assert.equal(r.roomTitle, "主人登记");
  const r2 = row(await t.api(ownerWho, "POST", "/api/v1/bindings", { text: "第二句" }));
  assert.notEqual(r2.seq, r.seq);
  const all = (await t.api(ownerWho, "GET", "/api/v1/bindings")).body as unknown as BindingLedger;
  assert.deepEqual(
    all.rows.map((x) => x.said?.text),
    ["第二句", "全局盘面"],
  );
  assert.equal(all.summary.waiting, 1, "交了截图的算待验收");
  const other = (await t.api(mem, "GET", "/api/v1/bindings")).body as unknown as BindingLedger;
  assert.equal(other.rows.length, 0);
});

test("接口: 通过让这一行到验收格, 已落实加一; 打回必须带话, 存下那句话并在群里原话下回一条 @ 执行者", async () => {
  const t = setup();
  const reg = row(await t.api(ownerWho, "POST", "/api/v1/bindings", { text: "登记的活", agents: ["cloud-pxy"] }));
  const pass = row(await t.api(ownerWho, "POST", "/api/v1/bindings/review", { room: reg.room, seq: reg.seq, verdict: "pass" }));
  assert.equal(pass.stage, "verified");
  assert.equal(((await t.api(ownerWho, "GET", "/api/v1/bindings")).body as unknown as BindingLedger).summary.done, 1);
  const said = await t.post("把登录页白屏修了");
  t.chats.bindings.apply(G, said.seq, { kind: "dispatch", agent: "Hark", issue: 11, at: 1 });
  assert.equal((await t.api(ownerWho, "POST", "/api/v1/bindings/review", { room: G, seq: said.seq, verdict: "reject" })).status, 400);
  assert.equal((await t.api(ownerWho, "POST", "/api/v1/bindings/review", { room: G, seq: 99999, verdict: "pass" })).status, 404);
  const rej = row(await t.api(ownerWho, "POST", "/api/v1/bindings/review", { room: G, seq: said.seq, verdict: "reject", note: "合入了但没部署" }));
  assert.equal(rej.review?.note, "合入了但没部署");
  assert.equal(rej.stage, "dispatched");
  const posted = t.store.groupBefore(G, Number.MAX_SAFE_INTEGER, 50).filter((e) => e.kind === "event" && e.reply?.seq === said.seq);
  assert.equal(posted.length, 1);
  assert.equal(eventText(posted[0]!), "@Hark 打回: 合入了但没部署");
  assert.equal(posted[0]!.by, OWNER_UID);
  row(await t.api(ownerWho, "POST", "/api/v1/bindings/review", { room: G, seq: said.seq, verdict: "reject", note: "合入了但没部署" }));
  assert.equal(t.store.groupBefore(G, Number.MAX_SAFE_INTEGER, 50).filter((e) => e.kind === "event" && e.reply?.seq === said.seq).length, 1, "同一句再点不再发");
  const ev = row(await t.api(ownerWho, "POST", "/api/v1/bindings/evidence", { room: G, seq: said.seq, shots: [SHOT], entry: "https://aioa.example/#/chat/1001" }));
  assert.equal(ev.review, undefined, "补了证据回到待验收");
  assert.equal(ev.entry, "https://aioa.example/#/chat/1001");
});

test("外接令牌读总账: 令牌主人登记的行也给, 执行者读得到打回的那句话", async () => {
  const t = setup();
  const reg = row(await t.api(ownerWho, "POST", "/api/v1/bindings", { text: "登记的活", agents: ["助手"] }));
  row(await t.api(ownerWho, "POST", "/api/v1/bindings/review", { room: reg.room, seq: reg.seq, verdict: "reject", note: "没有图" }));
  const g = await t.grant({ kind: "room", channel: G }, ["read"]);
  const r = await g.req("GET", "/ledger");
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const rows = (r.body as CtxLedger).rows;
  assert.equal(rows.find((x) => x.room === reg.room)?.review?.note, "没有图");
});
