import assert from "node:assert/strict";
import { test } from "node:test";
import type { CfSqlReport, CtxPerm } from "@hx-aioa/protocol";
import { HUB_NAME } from "../src/constants";
import { CtxService } from "../src/ctx/service";
import { handleCtx } from "../src/ctx/route";
import { HEADER_CF_FILL, PATH_CTX_CF_FILL, cfViaWorker } from "../src/ctx/cf";
import type { Env } from "../src/env";
import { BASE, OWNER_UID, chatCore } from "./chat-core";

// ctx cf 的网络等待挪到 Worker (#23111): 用量, 曲线, 账单, Watcher 计量在 Worker 先取, 主 Hub 只鉴权, 取本地计量并对账, 不再等网络
const G1 = "1001";
const report = (day: string): CfSqlReport => ({ day, since: 1, at: 2, wakes: 3, entries: { init: 3 }, rowsRead: 9, rowsWritten: 1, rows: [{ entry: "init", stmt: "SELECT 1", n: 3, r: 9, w: 1 }] });
const today = () => new Date().toISOString().slice(0, 10);

function setup(aspects: Record<string, unknown[]> = {}) {
  const t = chatCore();
  const ctx = new CtxService(t.sql, null, () => t.core);
  const id = (name: string) => ({ toString: () => name, name, equals: (o: { name?: string }) => o?.name === name }) as unknown as DurableObjectId;
  let watchCalls = 0;
  const watchStub = { meterReport: async () => (watchCalls++, report(today())) };
  const env = { HUB: { idFromName: id, get: () => ({}) }, HXOA_WATCH: { idFromName: id, get: () => watchStub }, CF_API_TOKEN: "t", CF_ACCOUNT_ID: `a-${Math.random()}` } as unknown as Env;
  const meter = { as: () => undefined, report: async () => report(today()) };
  Object.assign(t.core, { ctx, meter, env, dbSize: () => 42, config: { settings: async () => ({}) }, l2a: { aspects: (p: string) => aspects[p] ?? [] } });
  const grant = (perms: CtxPerm[] = ["read"]) => ctx.store.issue(OWNER_UID, { kind: "local", name: "澈明", scope: { kind: "room", channel: G1 }, perms, ttlMs: 86_400_000 });
  // 假的主 Hub 存根: 记下每次的方法, 路径与内部头, 并记它处理期间有没有发网络请求
  const seen: string[] = [];
  let hubNet = 0;
  let inHub = false;
  const hub = { fetch: async (r: Request) => { seen.push(`${r.method} ${new URL(r.url).pathname} ${r.headers.get(HEADER_CF_FILL) ?? "-"}`); inHub = true; try { return await handleCtx(t.core, r, new URL(r.url)); } finally { inHub = false; } } };
  const real = globalThis.fetch;
  let net = 0;
  globalThis.fetch = (async (url: string) => {
    net++;
    if (inHub) hubNet++;
    const groups = [{ sum: { duration: 1, rowsRead: 5, rowsWritten: 5 }, dimensions: { namespaceId: "ns", objectId: HUB_NAME, datetimeFifteenMinutes: new Date().toISOString() } }];
    if (String(url).includes("graphql")) return new Response(JSON.stringify({ data: { viewer: { accounts: [{ durableObjectsPeriodicGroups: groups }] } } }));
    return new Response(JSON.stringify({ success: true, result: [] }));
  }) as typeof fetch;
  const restore = () => void (globalThis.fetch = real);
  return { grant, hub, seen, env, restore, counts: () => ({ net, hubNet, watchCalls }) };
}

const get = (token: string, q = "") => {
  const url = new URL(`${BASE}/api/v1/ctx/cf${q}`);
  return { url, req: new Request(url, { headers: { Authorization: `Bearer ${token}` } }) };
};

test("ctx cf (#23111): 网络在 Worker 取完, 主 Hub 一拍 fill 出整份报表, 处理期间不发网络请求", async () => {
  const t = setup();
  try {
    const g = await t.grant();
    const { url, req } = get(g.token);
    const res = await cfViaWorker(t.hub, req, url, new Headers(req.headers), t.env);
    assert.ok(res);
    assert.equal(res.status, 200);
    const body = (await res.json()) as Record<string, any>;
    assert.equal(body.prev, false);
    assert.equal(body.sql.rows[0].stmt, "SELECT 1");
    assert.ok(body.sql.parts.some((p: { name: string }) => p.name === "HxoaWatcher"), "Worker 取的 Watcher 计量并进来了");
    assert.equal(body.coverError, undefined);
    assert.deepEqual(t.seen, [`POST ${PATH_CTX_CF_FILL} 1`], "只进主 Hub 一次, 走 fill");
    const c = t.counts();
    assert.ok(c.net >= 1, "账单在 Worker 查了");
    assert.equal(c.hubNet, 0, "主 Hub 里不再等网络");
    assert.equal(c.watchCalls, 1, "Watcher 只问一次");
  } finally {
    t.restore();
  }
});

test("ctx cf (#23111): 外部直接 POST fill (没有内部头) 404; 没 read 照旧 403", async () => {
  const t = setup();
  try {
    const g = await t.grant();
    const url = new URL(`${BASE}${PATH_CTX_CF_FILL}`);
    const res = await t.hub.fetch(new Request(url, { method: "POST", headers: { Authorization: `Bearer ${g.token}`, "Content-Type": "application/json" }, body: "{}" }));
    assert.equal(res.status, 404);
    const g2 = await t.grant(["send"]);
    const { url: u2, req } = get(g2.token);
    const r2 = await cfViaWorker(t.hub, req, u2, new Headers(req.headers), t.env);
    assert.equal(r2?.status, 403);
  } finally {
    t.restore();
  }
});

test("ctx cf (#23111): 有切面时 Worker 代取的不用, 切面 deny 照旧 403", async () => {
  const deny = { plugin: "p", run: async () => ({ deny: "本部署不给 Agent 看计量" }) };
  const t = setup({ "agent.cf.read": [deny] });
  try {
    const g = await t.grant();
    const { url, req } = get(g.token);
    const res = await cfViaWorker(t.hub, req, url, new Headers(req.headers), t.env);
    assert.equal(res?.status, 403);
  } finally {
    t.restore();
  }
});

test("ctx cf (#23111): 没带令牌, 没配 CF 令牌, 别的路径都不接, 照原路", async () => {
  const t = setup();
  try {
    const { url } = get("x");
    assert.equal(await cfViaWorker(t.hub, new Request(url), url, new Headers(), t.env), null);
    const { req } = get("x");
    assert.equal(await cfViaWorker(t.hub, req, url, new Headers(), {} as Env), null);
    const other = new URL(`${BASE}/api/v1/ctx/me`);
    assert.equal(await cfViaWorker(t.hub, new Request(other, { headers: { Authorization: "Bearer x" } }), other, new Headers(), t.env), null);
    assert.equal(t.counts().net, 0);
  } finally {
    t.restore();
  }
});
