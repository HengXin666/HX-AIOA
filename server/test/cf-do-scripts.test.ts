import assert from "node:assert/strict";
import { test } from "node:test";
import { cfUsage } from "../src/api-cf";
import type { Env } from "../src/env";

// #1423 Q0: 账号级 DO 请求按脚本拆, warden-worker 单列且不计入 hx-aioa 小计; 不多发 GraphQL 请求
const env = { CF_API_TOKEN: "t", CF_ACCOUNT_ID: "acc" } as unknown as Env;
const HUB_NS = "ns-hub";
const WATCH_NS = "ns-watch";
const WARDEN_NS = "ns-warden";
const NAMESPACES = [
  { id: HUB_NS, script: "hx-aioa", class: "Hub" },
  { id: WATCH_NS, script: "hx-aioa", class: "HxoaWatcher" },
  { id: WARDEN_NS, script: "warden-worker", class: "Vault" },
];
const DO_GROUPS = [
  { sum: { requests: 3_000 }, dimensions: { scriptName: "hx-aioa", namespaceId: HUB_NS } },
  { sum: { requests: 900 }, dimensions: { scriptName: "hx-aioa", namespaceId: WATCH_NS } },
  { sum: { requests: 1_200 }, dimensions: { scriptName: "warden-worker", namespaceId: WARDEN_NS } },
  { sum: { requests: 132 }, dimensions: { scriptName: "temp-email", namespaceId: "ns-x" } },
];
const TOTAL = 5_232;

function fakeFetch(asked: string[]): typeof fetch {
  return (async (url: string | URL, init?: RequestInit) => {
    const u = String(url);
    const ok = (data: unknown) => new Response(JSON.stringify(data), { status: 200 });
    if (u.endsWith("/graphql")) {
      const q = String(JSON.parse(String(init?.body)).query);
      asked.push(q);
      if (q.includes("durableObjectsStorageGroups")) return ok({ data: { viewer: { accounts: [{ durableObjectsStorageGroups: [] }] } } });
      if (q.includes("d1AnalyticsAdaptiveGroups")) return ok({ data: { viewer: { accounts: [{ d1AnalyticsAdaptiveGroups: [] }] } } });
      const split = q.includes("scriptName");
      return ok({ data: { viewer: { accounts: [{
        workersInvocationsAdaptive: [{ sum: { requests: 10 }, dimensions: { scriptName: "hx-aioa" } }],
        durableObjectsInvocationsAdaptiveGroups: split ? DO_GROUPS : [{ sum: { requests: TOTAL } }],
        durableObjectsPeriodicGroups: [{ sum: { duration: 1, rowsRead: 1, rowsWritten: 1 }, dimensions: { namespaceId: HUB_NS } }],
      }] } } });
    }
    if (u.includes("durable_objects/namespaces")) return ok({ success: true, result: NAMESPACES });
    return ok({ success: true, result: [] });
  }) as typeof fetch;
}

test("DO 请求按脚本: warden 单列, 不计入 hx-aioa 小计; Hub 与 HxoaWatcher 按命名空间类分开", async () => {
  const asked: string[] = [];
  globalThis.fetch = fakeFetch(asked);
  const u = await cfUsage(env, Date.UTC(2026, 11, 25, 15));
  const d = u.doScripts!;
  assert.equal(d.script, "hx-aioa");
  assert.equal(d.hub, 3_000);
  assert.equal(d.watcher, 900);
  assert.equal(d.self, 3_900);
  assert.equal(d.warden, 1_200);
  assert.equal(d.other, 132);
  assert.deepEqual(d.others, [{ name: "temp-email", used: 132 }]);
  assert.equal(d.total, TOTAL);
  assert.equal(d.self + d.warden + d.other, u.items!.find((i) => i.key === "doRequests")!.used);
  // 复用已有拆分查询: 只多要一个维度, GraphQL 次数不变 (总量, 存储, 拆分, D1 各一次)
  assert.equal(asked.length, 4);
  assert.ok(asked.some((q) => q.includes("dimensions { scriptName namespaceId }")));
});
