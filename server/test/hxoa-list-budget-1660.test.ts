import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { CTX_GRANT_ROUTES } from "../src/ctx/grants-api";
import type { CtxGrantIssued } from "@hx-aioa/protocol";
import { timing } from "../src/hxoa/logical";
import { BINDS, LOCAL, SPACES, VPS, setup } from "./hxoa-logical-setup";

// #1660: 推送心跳在 (按在线) 但 hxoad 除读状态外都不回话; 以前 补标 → 签发 → 收旧 → 提示词 → 收回 各等满 20 秒串着叠, 整单过 120 秒。
// 这里把超时缩成几十毫秒, 断言清单在几次超时之内回来, 且带写明原因的 note。
const real = { ...timing };
before(() => Object.assign(timing, { stateMs: 20, issueMs: 60, sideMs: 30 }));
after(() => Object.assign(timing, real));

async function harness() {
  const spaces = structuredClone(SPACES);
  const t = await setup(spaces, BINDS);
  const resp = await t.req("u_pa", CTX_GRANT_ROUTES, "POST", "/ctx-grants", { kind: "cloud-user", product: "muse", name: "PM", scope: { kind: "project", id: "j:a" }, perms: ["read", "dispatch"], workspace: true });
  const issued = resp.body as unknown as CtxGrantIssued;
  t.directAll(issued.grant.id);
  return { t, issued };
}

test("签发挂住: 清单按签发超时回来, note 说连不上并带原话, 不整单超时 (#1660)", async () => {
  const h = await harness();
  h.t.f.down.add(VPS);
  // 先给一把, 再让本机挂住: 下次查清单时补标 / 签发 / 收回全挂
  await h.t.list(h.issued.token);
  for (const l of h.t.hub.mappings.linksByGrant(h.issued.grant.id)) h.t.hub.mappings.dropLink(l.grant, l.conn, l.tok);
  h.t.f.hang.add(LOCAL);
  const t0 = Date.now();
  const list = await h.t.list(h.issued.token);
  const ms = Date.now() - t0;
  const aioa = list.body.workspaces.find((w) => w.profile === "hx-aioa")!;
  assert.equal(aioa.login, undefined);
  assert.match(aioa.note ?? "", /连不上/, JSON.stringify(aioa));
  assert.match(aioa.note ?? "", /abort|timeout|超时/i, "带原话");
  // 本机在两个工作区上各签发一次 (并行): 一次签发超时 + 读状态, 留余量
  assert.ok(ms < timing.stateMs + timing.issueMs + 3 * timing.sideMs + 200, `清单用了 ${ms} ms`);
});

test("hxoad 正常: 照常给登录, 可见行为不变 (#1660)", async () => {
  const h = await harness();
  h.t.f.down.add(VPS);
  const list = await h.t.list(h.issued.token);
  const aioa = list.body.workspaces.find((w) => w.profile === "hx-aioa")!;
  assert.match(aioa.login ?? "", /--login hx_conn_/, JSON.stringify(aioa));
});
