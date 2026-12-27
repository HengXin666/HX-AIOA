import assert from "node:assert/strict";
import { test } from "node:test";
import type { CfSqlReport, CtxPerm } from "@hx-aioa/protocol";
import { CtxService } from "../src/ctx/service";
import { handleCtx } from "../src/ctx/route";
import { HEADER_CF_LITE, cfViaWorker, type CfBase } from "../src/ctx/cf";
import type { Env } from "../src/env";
import { BASE, OWNER_UID, chatCore } from "./chat-core";

// ctx cf 账单与对账挪到 Worker (#23111): 主 Hub 只交回本地那几样, 网络等待不算主 DO 时长; 有切面照旧整份在 Hub
const G1 = "1001";
const report = (day: string): CfSqlReport => ({ day, since: 1, at: 2, wakes: 3, entries: { init: 3 }, rowsRead: 9, rowsWritten: 1, rows: [{ entry: "init", stmt: "SELECT 1", n: 3, r: 9, w: 1 }] });

function setup(aspects: Record<string, unknown[]> = {}) {
  const t = chatCore();
  const ctx = new CtxService(t.sql, null, () => t.core);
  const meter = { as: () => undefined, report: async (_now: number, prev = false) => report(prev ? "2026-12-22" : "2026-12-23") };
  Object.assign(t.core, { ctx, meter, env: {}, dbSize: () => 42, config: { settings: async () => ({}) }, l2a: { aspects: (p: string) => aspects[p] ?? [] } });
  const grant = (perms: CtxPerm[] = ["read"]) => ctx.store.issue(OWNER_UID, { kind: "local", name: "澈明", scope: { kind: "room", channel: G1 }, perms, ttlMs: 86_400_000 });
  // 假的主 Hub 存根: 记下每次带没带 lite 头, 交给真的 handleCtx
  const seen: (string | null)[] = [];
  const hub = { fetch: async (r: Request) => (seen.push(r.headers.get(HEADER_CF_LITE)), handleCtx(t.core, r, new URL(r.url))) };
  return { grant, hub, seen };
}

const get = (token: string, q = "") => {
  const url = new URL(`${BASE}/api/v1/ctx/cf${q}`);
  return { url, req: new Request(url, { headers: { Authorization: `Bearer ${token}` } }) };
};

test("ctx cf (#23111): 主 Hub 只交回 CfBase, Worker 拼出同一份报表", async () => {
  const t = setup();
  const g = await t.grant();
  const { url, req } = get(g.token);
  const res = await cfViaWorker(t.hub, req, url, new Headers(req.headers), {} as Env);
  assert.ok(res);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get(HEADER_CF_LITE), null, "lite 头不外露");
  const body = (await res.json()) as Record<string, any>;
  assert.equal(body.prev, false);
  assert.equal(body.sql.day, "2026-12-23");
  assert.equal(body.sql.rows[0].stmt, "SELECT 1");
  assert.deepEqual(body.usage, { configured: false });
  assert.deepEqual(t.seen, ["1"], "只进主 Hub 一次, 带 lite 头");
});

test("ctx cf (#23111): 主 Hub 认 lite 头时只回本地几样, 不跑对账", async () => {
  const t = setup();
  const g = await t.grant();
  const { url, req } = get(g.token, "?prev=1");
  const h = new Headers(req.headers);
  h.set(HEADER_CF_LITE, "1");
  const res = await t.hub.fetch(new Request(url, { headers: h }));
  assert.equal(res.headers.get(HEADER_CF_LITE), "1");
  const base = (await res.json()) as CfBase;
  assert.equal(base.own?.day, "2026-12-22");
  assert.equal(base.hubBytes, 42);
  assert.ok(Array.isArray(base.users));
  assert.equal("sql" in base, false);
});

test("ctx cf (#23111): 有切面时主 Hub 照旧整份答, Worker 原样转回", async () => {
  const deny = { plugin: "p", run: async () => ({ deny: "本部署不给 Agent 看计量" }) };
  const t = setup({ "agent.cf.read": [deny] });
  const g = await t.grant();
  const { url, req } = get(g.token);
  const res = await cfViaWorker(t.hub, req, url, new Headers(req.headers), {} as Env);
  assert.equal(res?.status, 403);
  assert.deepEqual(t.seen, ["1"]);
});

test("ctx cf (#23111): 没 read 照旧 403; 别的路径与没 env 不接", async () => {
  const t = setup();
  const g = await t.grant(["send"]);
  const { url, req } = get(g.token);
  const res = await cfViaWorker(t.hub, req, url, new Headers(req.headers), {} as Env);
  assert.equal(res?.status, 403);
  const other = new URL(`${BASE}/api/v1/ctx/me`);
  assert.equal(await cfViaWorker(t.hub, new Request(other), other, new Headers(), {} as Env), null);
  assert.equal(await cfViaWorker(t.hub, req, url, new Headers(), undefined), null);
});
