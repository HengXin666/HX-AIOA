import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { CTX_GRANT_ROUTES } from "../src/ctx/grants-api";
import type { CtxGrantIssued } from "@hx-aioa/protocol";
import { topping } from "../src/hxoa/grant-link";
import { listLog, timing } from "../src/hxoa/logical";
import { Serial } from "../src/hxoa/session";
import { BINDS, SPACES, VPS, setup } from "./hxoa-logical-setup";

// #1660 续: 线上 c202b7f 部署后新接入的人查清单仍 ~121 秒 exit 6; 清单与 topUp 排同一条 topping 队, 前面那次
// (topUp 逐个绑定串着签发, 或上一次挂住的清单) 不完, 清单就一直等。这里断言清单排队有上限, 到点先回并写明正在签发。
const real = { ...timing };
before(() => Object.assign(timing, { stateMs: 500, issueMs: 60, sideMs: 30, queueMs: 80, listMs: 150 }));
after(() => Object.assign(timing, real));

async function harness() {
  const t = await setup(structuredClone(SPACES), BINDS);
  const resp = await t.req("u_pa", CTX_GRANT_ROUTES, "POST", "/ctx-grants", { kind: "cloud-user", product: "muse", name: "PM", scope: { kind: "project", id: "j:a" }, perms: ["read", "dispatch"], workspace: true });
  const issued = resp.body as unknown as CtxGrantIssued;
  t.directAll(issued.grant.id);
  t.f.down.add(VPS);
  // 接入时建的关联清掉, 模拟接入时签发没成 (#1661 保留了标记, 等清单补签)
  for (const l of t.hub.mappings.linksByGrant(issued.grant.id)) t.hub.mappings.dropLink(l.grant, l.conn, l.tok);
  return { t, issued };
}

test("队被前面的签发占着: 清单按 queueMs 回来, 缺登录的项 note 写明正在签发, 不陪着挂满 (#1660 续)", async () => {
  const h = await harness();
  let release!: () => void;
  const held = topping.run(h.issued.grant.id, () => new Promise<void>((ok) => (release = ok)));
  const t0 = Date.now();
  const list = await h.t.list(h.issued.token);
  const ms = Date.now() - t0;
  const aioa = list.body.workspaces.find((w) => w.profile === "hx-aioa")!;
  assert.equal(aioa.login, undefined);
  assert.match(aioa.note ?? "", /先回清单不排队/, JSON.stringify(aioa));
  assert.match(aioa.note ?? "", /没做完/, "带原因");
  assert.ok(ms < timing.queueMs + timing.stateMs + 300, `清单用了 ${ms} ms`);
  assert.equal(listLog.last?.mint, false);
  release();
  await held;
  // 前面那次做完后再查: 照常签发给登录
  const again = await h.t.list(h.issued.token);
  assert.match(again.body.workspaces.find((w) => w.profile === "hx-aioa")!.login ?? "", /--login hx_conn_/);
  assert.equal(listLog.last?.mint, true);
});

test("Serial.within: 队空直接进; 前面在 wait 内做完就接着进; 做不完回 null 且不进队", async () => {
  const q = new Serial();
  assert.deepEqual(await q.within("k", 50, async () => 1), { ok: 1 });
  let release!: () => void;
  const held = q.run("k", () => new Promise<void>((ok) => (release = ok)));
  setTimeout(() => release(), 20);
  assert.deepEqual(await q.within("k", 200, async () => 2), { ok: 2 });
  await held;
  let ran = false;
  const stuck = q.run("k", () => new Promise<void>(() => undefined));
  void stuck;
  assert.equal(await q.within("k", 30, async () => ((ran = true), 3)), null);
  assert.equal(ran, false);
});

test("排上队但签发迟迟不回: 读完状态起 listMs 先回不签发的清单, 那次签发接着做完, 下次查直接给 (#1660 续)", async () => {
  const h = await harness();
  // 签发卡在服务端这边 (hxoad 回了但还在落库前): 不受 issueMs 掐断, 只有总上限兜得住
  let release!: () => void;
  const gate = new Promise<void>((ok) => (release = ok));
  h.t.f.onMint = () => gate;
  const t0 = Date.now();
  const list = await h.t.list(h.issued.token);
  const ms = Date.now() - t0;
  const aioa = list.body.workspaces.find((w) => w.profile === "hx-aioa")!;
  assert.equal(aioa.login, undefined);
  assert.match(aioa.note ?? "", /还没做完/, JSON.stringify(aioa));
  assert.ok(ms < timing.stateMs + timing.listMs + 300, `清单用了 ${ms} ms`);
  h.t.f.onMint = null;
  release();
  // 等队里那次落下关联
  await topping.run(h.issued.grant.id, async () => undefined);
  const again = await h.t.list(h.issued.token);
  assert.match(again.body.workspaces.find((w) => w.profile === "hx-aioa")!.login ?? "", /--login hx_conn_/);
});
