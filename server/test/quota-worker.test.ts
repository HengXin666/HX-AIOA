import assert from "node:assert/strict";
import { test } from "node:test";
import { batchAccountQuota, cachedAccountQuota, resetAccountQuotaCache } from "../src/cloud-agent/account-ops";
import { gwReplay, withGwHits } from "../src/cloud-agent/gw-prefetch";
import { quotaHits, quotaPlan, quotasViaWorker } from "../src/cloud-agent/quota-worker";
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
  const res = await quotasViaWorker(hub, req, new URL(URL_Q), new Headers(req.headers), net);
  assert.equal(seen[0]!.headers.get(HEADER_GW_PLAN), "1");
  assert.equal(seen[1]!.method, "POST");
  assert.equal(seen[1]!.headers.get(HEADER_GW_FILL), "1");
  assert.equal(seen[1]!.headers.get("Authorization"), "Bearer s", "交回带原身份");
  assert.equal(((await res!.json()) as { hits: unknown[] }).hits.length, 3);
  assert.equal(peak, 2, "同 Hub 一样最多 2 个同时打网关");
  const empty = { fetch: async () => Response.json({ quotas: [] }) };
  const direct = await quotasViaWorker(empty, req, new URL(URL_Q), new Headers(), net);
  assert.deepEqual(await direct!.json(), { quotas: [] });
  assert.equal(await quotasViaWorker(empty, new Request("https://aioa.example.com/api/v1/ctx/me"), new URL("https://aioa.example.com/api/v1/ctx/me"), new Headers(), net), null, "别的路径不接");
});
