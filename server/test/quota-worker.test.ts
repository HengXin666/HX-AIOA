import assert from "node:assert/strict";
import { test } from "node:test";
import { batchAccountQuota, cachedAccountQuota, resetAccountQuotaCache } from "../src/cloud-agent/account-ops";
import { gwReplay, withGwHits } from "../src/cloud-agent/gw-prefetch";
import { QuotaPlanCache, quotaHits, quotaNext, quotasViaWorker } from "../src/cloud-agent/quota-worker";
import { PREFIX, type CloudAgentService } from "../src/cloud-agent/service";
import { HEADER_GW_FILL, HEADER_GW_PLAN } from "../src/ctx/agents-route";
import { HEADER_GW_NEXT } from "../src/ctx/agents-next";

// #23241: 一批账号额度的网关等待在 Worker 里等, Hub 只按地址重放, 不在 DO 里出网
const BASE = "https://gw.example.com";
const URL_Q = "https://aioa.example.com/api/v1/cloud-agent/gateways/g1/account-quotas?ids=a1,a2,a3";

/** 出网经 gwReplay 的假接入 (地址与 CloudAgentService.callWith 一样拼), 记 DO 里真出网几次。 */
function hubSvc() {
  let out = 0;
  const net = gwReplay((async (i: RequestInfo | URL) => {
    out++;
    const acc = String(i).split("/accounts/")[1]!.split("/")[0]!;
    return Response.json({ ok: true, accountId: acc, quota: { dailyUsed: 30, dailyLimit: 100 } });
  }) as typeof fetch);
  const svc = {
    uid: "u1",
    direct: async () => ({ base: BASE, token: "tok" }),
    call: async (_gw: string, _m: string, path: string) => (await net(BASE + PREFIX + path, { headers: { Authorization: "Bearer tok" } })).json(),
  } as unknown as CloudAgentService;
  return { svc, out: () => out };
}

test("前缀样子取这批第一个账号的出网地址; Worker 交回的结果在作用域里重放, DO 不出网", async () => {
  resetAccountQuotaCache();
  const h = hubSvc();
  await cachedAccountQuota(h.svc, "g1", "a1");
  const before = h.out();
  assert.deepEqual((await quotaNext(h.svc, "g1", ["a2", "a3"])).map((f) => f.url), [`${BASE}/api/v1/accounts/a2/quota`]);
  const hits = ["a2", "a3"].map((a) => ({ url: `${BASE}/api/v1/accounts/${a}/quota`, status: 200, text: JSON.stringify({ ok: true, accountId: a, quota: { dailyUsed: 70, dailyLimit: 100 } }) }));
  const out = await withGwHits(quotaHits({ hits }), () => batchAccountQuota(h.svc, "g1", ["a1", "a2", "a3"], () => undefined));
  assert.equal(h.out(), before, "代取过的不在 DO 里再出网");
  assert.deepEqual(out.map((q) => q.meters[0]?.percent), [30, 70, 70]);
  const off = { ...h.svc, direct: async () => { throw new Error("离线"); } } as unknown as CloudAgentService;
  assert.deepEqual(await quotaNext(off, "g1", ["a1"]), [], "取不到前缀就不给");
});

test("Worker 连不上的结果不重放, Hub 照原路现取; 超时照样重放", () => {
  const hits = quotaHits({ hits: [{ url: "u1", error: "连不上" }, { url: "u2", error: "timeout", timeout: true }, { url: "u3", status: 200, text: "{}" }] });
  assert.deepEqual(hits.map((x) => x.url), ["u2", "u3"]);
});

test("没记着前缀一拍: 照原路 GET 进 Hub (不带 plan 头, 带 next 头), 回包剥掉 next 头; 按并发 2 代取; 别的路径不接", async () => {
  const seen: Request[] = [];
  let live = 0;
  let peak = 0;
  const net = (async (i: RequestInfo | URL) => {
    live++;
    peak = Math.max(peak, live);
    await new Promise((r) => setTimeout(r, 5));
    live--;
    return new Response(`{"u":"${String(i)}"}`, { status: 200 });
  }) as typeof fetch;
  const next = [{ url: `${BASE}/api/v1/accounts/a1/quota`, token: "tok", ms: 1000 }];
  const hub = {
    fetch: async (r: Request) => {
      seen.push(r);
      if (r.method === "GET") {
        const res = Response.json({ quotas: [1, 2, 3] });
        if (r.headers.get(HEADER_GW_NEXT) === "1") res.headers.set(HEADER_GW_NEXT, JSON.stringify(next));
        return res;
      }
      return Response.json(await r.json());
    },
  };
  const cache = new QuotaPlanCache();
  const req = new Request(URL_Q, { headers: { Authorization: "Bearer s" } });
  const res = await quotasViaWorker(hub, req, new URL(URL_Q), new Headers(req.headers), net, cache, 1_000_000);
  assert.equal(seen.length, 1, "一拍");
  assert.equal(seen[0]!.headers.get(HEADER_GW_PLAN), null, "不再先问清单");
  assert.equal(seen[0]!.headers.get(HEADER_GW_NEXT), "1");
  assert.equal(res!.headers.get(HEADER_GW_NEXT), null, "前缀不给调用方");
  assert.deepEqual(await res!.json(), { quotas: [1, 2, 3] });
  seen.length = 0;
  const u = "https://aioa.example.com/api/v1/cloud-agent/gateways/g1/account-quotas?ids=b1,b2,b3";
  const r2 = new Request(u, { headers: { Authorization: "Bearer s" } });
  const out = (await (await quotasViaWorker(hub, r2, new URL(u), new Headers(r2.headers), net, cache, 1_001_000))!.json()) as { hits: unknown[] };
  assert.equal(seen.length, 1);
  assert.equal(seen[0]!.method, "POST");
  assert.equal(seen[0]!.headers.get(HEADER_GW_FILL), "1");
  assert.equal(seen[0]!.headers.get("Authorization"), "Bearer s", "交回带原身份");
  assert.equal(out.hits.length, 3);
  assert.equal(peak, 2, "同 Hub 一样最多 2 个同时打网关");
  const anon = new Request(URL_Q);
  seen.length = 0;
  await quotasViaWorker(hub, anon, new URL(URL_Q), new Headers(), net, cache);
  assert.equal(seen[0]!.headers.get(HEADER_GW_NEXT), null, "没身份不要前缀");
  assert.equal(await quotasViaWorker(hub, new Request("https://aioa.example.com/api/v1/ctx/me"), new URL("https://aioa.example.com/api/v1/ctx/me"), new Headers(), net), null, "别的路径不接");
});

test("记着前缀就一拍代取: Hub 刚答过的 60 秒内跳过; 网关回 401 不交回并作废, 下次照原路一拍", async () => {
  const cache = new QuotaPlanCache();
  const seen: Request[] = [];
  let status = 200;
  const fetched: string[] = [];
  const net = (async (i: RequestInfo | URL) => (fetched.push(String(i)), new Response("{}", { status }))) as typeof fetch;
  const next = [{ url: `${BASE}/api/v1/accounts/a1/quota`, token: "tok", ms: 1000 }];
  const hub = {
    fetch: async (r: Request) => {
      seen.push(r);
      if (r.method === "GET") {
        const res = Response.json({ quotas: [] });
        if (r.headers.get(HEADER_GW_NEXT) === "1") res.headers.set(HEADER_GW_NEXT, JSON.stringify(next));
        return res;
      }
      return Response.json(await r.json());
    },
  };
  const call = async (u: string, now: number) => {
    const req = new Request(u, { headers: { Authorization: "Bearer s" } });
    return (await (await quotasViaWorker(hub, req, new URL(u), new Headers(req.headers), net, cache, now))!.json()) as { hits: { url: string }[] };
  };
  const t = 1_000_000;
  await call(URL_Q, t);
  assert.equal(seen.length, 1, "第一次一拍");
  seen.length = 0;
  const u2 = "https://aioa.example.com/api/v1/cloud-agent/gateways/g1/account-quotas?ids=a1,a4";
  const b = await call(u2, t + 5_000);
  assert.equal(seen.length, 1, "记着就一拍");
  assert.equal(seen[0]!.method, "POST");
  assert.deepEqual(fetched, [`${BASE}/api/v1/accounts/a4/quota`], "a1 Hub 刚答过跳过, a4 照前缀代取");
  assert.equal(b.hits.length, 1);
  status = 401;
  const c = await call("https://aioa.example.com/api/v1/cloud-agent/gateways/g1/account-quotas?ids=a5", t + 6_000);
  assert.equal(c.hits.length, 0, "令牌不认的不交回, Hub 照原路现取");
  seen.length = 0;
  await call("https://aioa.example.com/api/v1/cloud-agent/gateways/g1/account-quotas?ids=a6", t + 7_000);
  assert.equal(seen.length, 1, "作废后照原路一拍");
  assert.equal(seen[0]!.method, "GET");
});
