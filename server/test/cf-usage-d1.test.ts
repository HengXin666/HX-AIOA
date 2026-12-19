import assert from "node:assert/strict";
import { test } from "node:test";
import { cfUsage } from "../src/api-cf";
import { cfAlertText } from "../src/cron";
import type { Env } from "../src/env";

const env = { CF_API_TOKEN: "t", CF_ACCOUNT_ID: "acc" } as unknown as Env;
const TEMP = "eeda9a60-a925-400e-8020-ad76c731aab1";
const DRIVE = "b2d9863e-8852-4d25-a82f-476a4d78975a";
const HOUR = 3_600_000;

// 2026-12-18 (UTC) 线上量到的数: D1 写 93,385, 其中 temp-email-db 85,127 (#762)
const D1_ROWS = [
  { sum: { rowsWritten: 85_127, rowsRead: 31_550 }, dimensions: { databaseId: TEMP } },
  { sum: { rowsWritten: 8_258, rowsRead: 42_676 }, dimensions: { databaseId: DRIVE } },
];
const DO = {
  workersInvocationsAdaptive: [{ sum: { requests: 22_966 } }],
  durableObjectsInvocationsAdaptiveGroups: [{ sum: { requests: 14_293 } }],
  durableObjectsPeriodicGroups: [{ sum: { duration: 2_261, rowsRead: 2_132_384, rowsWritten: 14_593 } }],
};

function fakeFetch(d1: "ok" | "fail"): typeof fetch {
  return (async (url: string | URL, init?: RequestInit) => {
    const u = String(url);
    const ok = (data: unknown) => new Response(JSON.stringify(data), { status: 200 });
    if (u.endsWith("/graphql")) {
      const q = String(JSON.parse(String(init?.body)).query);
      if (q.includes("d1AnalyticsAdaptiveGroups")) return d1 === "ok" ? ok({ data: { viewer: { accounts: [{ d1AnalyticsAdaptiveGroups: D1_ROWS }] } } }) : ok({ errors: [{ message: "没有 D1 权限" }] });
      if (q.includes("durableObjectsStorageGroups")) return ok({ data: { viewer: { accounts: [{ durableObjectsStorageGroups: [] }] } } });
      return ok({ data: { viewer: { accounts: [DO] } } });
    }
    if (u.includes("/d1/database")) return ok({ success: true, result: [{ uuid: TEMP, name: "temp-email-db" }] });
    return ok({ success: true, result: [] });
  }) as typeof fetch;
}

test("额度: D1 两项按全账号计, 按库拆分, 库名取不到写 库 前缀", async () => {
  globalThis.fetch = fakeFetch("ok");
  const u = await cfUsage(env, Date.UTC(2026, 11, 18, 23));
  const w = u.items!.find((i) => i.key === "d1RowsWritten")!;
  assert.equal(w.used, 93_385);
  assert.equal(w.limit, 100_000);
  assert.deepEqual(w.by, [{ name: "temp-email-db", used: 85_127 }, { name: "库 b2d986", used: 8_258 }]);
  assert.equal(u.items!.find((i) => i.key === "d1RowsRead")!.used, 74_226);
  assert.equal(u.items!.find((i) => i.key === "rowsRead")!.used, 2_132_384);
});

test("额度: D1 查不到只缺 D1 两项, 原来五项照常", async () => {
  globalThis.fetch = fakeFetch("fail");
  const u = await cfUsage(env, Date.UTC(2026, 11, 18, 23) + HOUR);
  assert.deepEqual(u.items!.map((i) => i.key), ["workerRequests", "doRequests", "doDuration", "rowsWritten", "rowsRead"]);
});

test("80% 提醒写出占比和用得最多的库", () => {
  const text = cfAlertText([{ label: "D1 行写入 (全账号)", used: 93_385, limit: 100_000, by: [{ name: "temp-email-db", used: 85_127 }] }]);
  assert.equal(text, "今天 (UTC) 的 CF 免费额度已用超过 80%: D1 行写入 (全账号) 93% (最多: temp-email-db 85127)");
});
