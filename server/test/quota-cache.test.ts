import assert from "node:assert/strict";
import { test } from "node:test";
import { CLOUD_QUOTA_SERVE_MS } from "@hx-aioa/protocol";
import { cachedAccountQuota, resetAccountQuotaCache } from "../src/cloud-agent/account-ops";
import type { CloudAgentService } from "../src/cloud-agent/service";

// #1495: 账号额度在 Hub 内存里缓存 60 秒, 同一账号并发只打一次网关; 只有新读数 fresh 为真
function fakeSvc(uid = "u1") {
  let calls = 0;
  let fail = false;
  const svc = {
    uid,
    call: async (_gw: string, _m: string, path: string) => {
      calls++;
      await new Promise((r) => setTimeout(r, 5));
      if (fail) throw new Error("网关超时");
      return { ok: true, accountId: path.split("/")[2], quota: { dailyUsed: 40, dailyLimit: 100 } };
    },
  } as unknown as CloudAgentService;
  return { svc, calls: () => calls, fail: (v: boolean) => (fail = v) };
}

test("60 秒内连读只打一次网关, 并发也只一次; 过期再取", async () => {
  resetAccountQuotaCache();
  const f = fakeSvc();
  const now = Date.now();
  const [a, b] = await Promise.all([cachedAccountQuota(f.svc, "gw", "acc", now), cachedAccountQuota(f.svc, "gw", "acc", now)]);
  assert.equal(f.calls(), 1, "并发共用一个请求");
  assert.equal([a.fresh, b.fresh].filter(Boolean).length, 1, "只有发起的那个算新读数");
  const c = await cachedAccountQuota(f.svc, "gw", "acc", now + 1_000);
  assert.equal(f.calls(), 1, "缓存内不再打网关");
  assert.equal(c.fresh, false);
  assert.equal(c.q.meters[0]?.percent, 40);
  const d = await cachedAccountQuota(f.svc, "gw", "acc", Date.now() + CLOUD_QUOTA_SERVE_MS + 1);
  assert.equal(f.calls(), 2, "过了 60 秒再取");
  assert.equal(d.fresh, true);
});

test("不同颁发人, 不同账号各缓存各的; 出错不进缓存", async () => {
  resetAccountQuotaCache();
  const f = fakeSvc("u1");
  const g = fakeSvc("u2");
  await cachedAccountQuota(f.svc, "gw", "acc");
  await cachedAccountQuota(g.svc, "gw", "acc");
  await cachedAccountQuota(f.svc, "gw", "acc2");
  assert.equal(f.calls() + g.calls(), 3);
  f.fail(true);
  await assert.rejects(cachedAccountQuota(f.svc, "gw", "acc3"));
  f.fail(false);
  await cachedAccountQuota(f.svc, "gw", "acc3");
  assert.equal(f.calls(), 4, "上次出错这次照取");
});
