import assert from "node:assert/strict";
import { test } from "node:test";
import { batchAccountQuota, cachedAccountQuota, resetAccountQuotaCache } from "../src/cloud-agent/account-ops";
import { gwReplay, withGwHits } from "../src/cloud-agent/gw-prefetch";
import { QuotaPlanCache, quotaHits, quotaPlan, quotasViaWorker } from "../src/cloud-agent/quota-worker";
import { PREFIX, type CloudAgentService } from "../src/cloud-agent/service";
import { HEADER_GW_FILL, HEADER_GW_PLAN } from "../src/ctx/agents-route";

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

test("清单只列缓存不新鲜的账号, 地址与 Hub 出网的一样; Worker 交回的结果在作用域里重放, DO 不出网", async () => {
  resetAccountQuotaCache();
  const h = hubSvc();
  await cachedAccountQuota(h.svc, "g1", "a1");
  const before = h.out();
  const plan = await quotaPlan(h.svc, "g1", ["a1", "a2", "a3"]);
  assert.deepEqual(plan.map((f) => f.url), [`${BASE}/api/v1/accounts/a2/quota`, `${BASE}/api/v1/accounts/a3/quota`], "a1 在缓存里不列");
  const hits = plan.map((f) => ({ url: f.url, status: 200, text: JSON.stringify({ ok: true, accountId: f.url.split("/")[5], quota: { dailyUsed: 70, dailyLimit: 100 } }) }));
  const out = await withGwHits(quotaHits({ hits }), () => batchAccountQuota(h.svc, "g1", ["a1", "a2", "a3"], () => undefined));
  assert.equal(h.out(), before, "代取过的不在 DO 里再出网");
  assert.deepEqual(out.map((q) => q.meters[0]?.percent), [30, 70, 70]);
  assert.deepEqual(await quotaPlan(h.svc, "g1", ["a1", "a2", "a3"]), [], "都进了缓存, 下次全命中");
});

test("Worker 连不上的结果不重放, Hub 照原路现取; 超时照样重放", () => {
  const hits = quotaHits({ hits: [{ url: "u1", error: "连不上" }, { url: "u2", error: "timeout", timeout: true }, { url: "u3", status: 200, text: "{}" }] });
  assert.deepEqual(hits.map((x) => x.url), ["u2", "u3"]);
});

test("Worker 两拍: 先问清单, 按并发 2 等网关, 带 fill 头 POST 交回; 清单空时原样回 Hub 的答复", async () => {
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
  const list = ["q1", "q2", "q3"].map((u) => ({ url: `${BASE}/${u}`, token: "tok", ms: 1000 }));
  const hub = {
    fetch: async (r: Request) => {
      seen.push(r);
      if (r.method === "GET") {
        const res = Response.json({ fetch: list });
        res.headers.set(HEADER_GW_PLAN, "1");
        return res;
      }
      return Response.json(await r.json());
    },
  };
  const req = new Request(URL_Q, { headers: { Authorization: "Bearer s" } });
  const res = await quotasViaWorker(hub, req, new URL(URL_Q), new Headers(req.headers), net, new QuotaPlanCache());
  assert.equal(seen[0]!.headers.get(HEADER_GW_PLAN), "1");
  assert.equal(seen[1]!.method, "POST");
  assert.equal(seen[1]!.headers.get(HEADER_GW_FILL), "1");
  assert.equal(seen[1]!.headers.get("Authorization"), "Bearer s", "交回带原身份");
  assert.equal(((await res!.json()) as { hits: unknown[] }).hits.length, 3);
  assert.equal(peak, 2, "同 Hub 一样最多 2 个同时打网关");
  const empty = { fetch: async () => Response.json({ quotas: [] }) };
  const direct = await quotasViaWorker(empty, req, new URL(URL_Q), new Headers(), net, new QuotaPlanCache());
  assert.deepEqual(await direct!.json(), { quotas: [] });
  assert.equal(await quotasViaWorker(empty, new Request("https://aioa.example.com/api/v1/ctx/me"), new URL("https://aioa.example.com/api/v1/ctx/me"), new Headers(), net), null, "别的路径不接");
});

test("记着前缀就一拍: 不再问清单, 60 秒内取过的账号跳过; 网关回 401 不交回并作废记着的", async () => {
  const cache = new QuotaPlanCache();
  const seen: Request[] = [];
  let status = 200;
  const fetched: string[] = [];
  const net = (async (i: RequestInfo | URL) => (fetched.push(String(i)), new Response("{}", { status }))) as typeof fetch;
  const plan = ["a1", "a2", "a3"].map((a) => ({ url: `${BASE}/api/v1/accounts/${a}/quota`, token: "tok", ms: 1000 }));
  const hub = {
    fetch: async (r: Request) => {
      seen.push(r);
      if (r.method === "GET") {
        const res = Response.json({ fetch: plan });
        res.headers.set(HEADER_GW_PLAN, "1");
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
  assert.equal(seen.length, 2, "第一次两拍");
  seen.length = 0;
  fetched.length = 0;
  const u2 = "https://aioa.example.com/api/v1/cloud-agent/gateways/g1/account-quotas?ids=a1,a4";
  const b = await call(u2, t + 5_000);
  assert.equal(seen.length, 1, "记着就一拍");
  assert.equal(seen[0]!.method, "POST");
  assert.deepEqual(fetched, [`${BASE}/api/v1/accounts/a4/quota`], "a1 刚取过跳过, a4 照前缀代取");
  assert.equal(b.hits.length, 1);
  status = 401;
  const c = await call("https://aioa.example.com/api/v1/cloud-agent/gateways/g1/account-quotas?ids=a5", t + 6_000);
  assert.equal(c.hits.length, 0, "令牌不认的不交回, Hub 照原路现取");
  seen.length = 0;
  await call("https://aioa.example.com/api/v1/cloud-agent/gateways/g1/account-quotas?ids=a6", t + 7_000);
  assert.equal(seen.length, 2, "作废后回到两拍");
});
