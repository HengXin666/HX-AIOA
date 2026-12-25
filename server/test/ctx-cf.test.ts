import assert from "node:assert/strict";
import { test } from "node:test";
import { AOP_POINTS, type CfSqlReport, type CtxPerm } from "@hx-aioa/protocol";
import { CtxService } from "../src/ctx/service";
import { handleCtx } from "../src/ctx/route";
import { BASE, OWNER_UID, chatCore } from "./chat-core";

// 外接令牌读 CF 计量 (#1106): 要 read, 当天与 prev=1 前一天各一份, 切面能拦下; 没配 CF 令牌时只缺用量
const G1 = "1001";
const report = (day: string): CfSqlReport => ({ day, since: 1, at: 2, wakes: 3, entries: { init: 3 }, rowsRead: 9, rowsWritten: 1, rows: [{ entry: "init", stmt: "SELECT 1", n: 3, r: 9, w: 1 }] });

function setup(aspects: Record<string, unknown[]> = {}) {
  const t = chatCore();
  const ctx = new CtxService(t.sql, null, () => t.core);
  const asked: boolean[] = [];
  const meter = { as: () => undefined, report: async (_now: number, prev = false) => (asked.push(prev), report(prev ? "2026-12-22" : "2026-12-23")) };
  Object.assign(t.core, { ctx, meter, env: {}, dbSize: () => 0, config: { settings: async () => ({}) }, l2a: { aspects: (p: string) => aspects[p] ?? [] } });
  const grant = (perms: CtxPerm[] = ["read", "send"]) => ctx.store.issue(OWNER_UID, { kind: "local", name: "澈明", scope: { kind: "room", channel: G1 }, perms, ttlMs: 86_400_000 });
  const req = async (token: string, q = "") => {
    const url = new URL(`${BASE}/api/v1/ctx/cf${q}`);
    const res = await handleCtx(t.core, new Request(url, { headers: { Authorization: `Bearer ${token}` } }), url);
    return { status: res.status, body: JSON.parse(await res.text()) as Record<string, any> };
  };
  return { grant, req, asked };
}

test("CF 计量: 有 read 的令牌拿到当天的 SQL 计量, 没配 CF 令牌时用量标 configured: false", async () => {
  const t = setup();
  const g = await t.grant();
  const r = await t.req(g.token);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.prev, false);
  assert.equal(r.body.sql.day, "2026-12-23");
  assert.equal(r.body.sql.rows[0].stmt, "SELECT 1");
  assert.deepEqual(r.body.usage, { configured: false });
});

test("CF 计量: prev=1 换成前一天", async () => {
  const t = setup();
  const g = await t.grant();
  const r = await t.req(g.token, "?prev=1");
  assert.equal(r.status, 200);
  assert.equal(r.body.prev, true);
  assert.equal(r.body.sql.day, "2026-12-22");
  assert.deepEqual(t.asked, [true]);
});

test("CF 计量: 没有 read 权限 403, 不去取数", async () => {
  const t = setup();
  const g = await t.grant(["send"]);
  const r = await t.req(g.token);
  assert.equal(r.status, 403);
  assert.match(r.body.error ?? r.body.message ?? JSON.stringify(r.body), /read/);
  assert.deepEqual(t.asked, []);
});

test("CF 计量: 切面 deny 拦下, 不跑 core:", async () => {
  const deny = { plugin: "p", run: async () => ({ deny: "本部署不给 Agent 看计量" }) };
  const t = setup({ "agent.cf.read": [deny] });
  const g = await t.grant();
  const r = await t.req(g.token);
  assert.equal(r.status, 403);
  assert.match(JSON.stringify(r.body), /不给 Agent 看计量/);
  assert.deepEqual(t.asked, []);
});

test("切点登记: agent.cf.read 在 AOP_POINTS, 服务端运行", () => {
  assert.equal(AOP_POINTS["agent.cf.read"].run, "server");
});
