import assert from "node:assert/strict";
import { test } from "node:test";
import { CloudAgentService } from "../src/cloud-agent/service";
import { cachedQuota, QUOTA_TTL_MS } from "../src/ctx/dispatch";
import { memSql } from "./sql";

// #1033 片5: 网关 /quota 慢时列表不再整表挂着等; 同一网关同时只打一次, 30 秒内复用, 失败不进缓存
const env = { TOKEN_SECRET: "s3cret" } as never;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
// 等到条件成立 (每 5ms 查一次), 5 秒没等到中文报错; 后台请求走到网关之前还有几步异步, 负载高时不止 5ms
async function until(ok: () => boolean, what: string, ms = 5000) {
  const t0 = Date.now();
  while (!ok()) {
    if (Date.now() - t0 > ms) throw new Error(`等了 ${ms}ms 仍未${what}`);
    await sleep(5);
  }
}

async function setup(delayMs: number) {
  const calls = { quota: 0 };
  let fail = false;
  const fetch = (async (input: RequestInfo | URL) => {
    const path = new URL(String(input)).pathname.replace("/api/v1", "");
    if (path === "/health") return Response.json({ ok: true });
    if (path === "/workspace") return Response.json({ ok: true, workspace: { groups: [], bots: [], accounts: {} } });
    if (path !== "/quota") return Response.json({ ok: false }, { status: 404 });
    calls.quota++;
    await sleep(delayMs);
    if (fail) return Response.json({ ok: false, error: { message: "坏了" } }, { status: 500 });
    return Response.json({ ok: true, quotas: [{ accountId: "a1", quota: { dailyUsed: 40, dailyLimit: 100 } }] });
  }) as typeof globalThis.fetch;
  const svc = new CloudAgentService(env, memSql(), "t_gateway", fetch, "t_sent", "t_delivery", "u1");
  const gw = await svc.add({ name: "VPS", base: "https://gw.example.com", token: "tok" }, 1);
  return { svc, gw: gw.id, calls, breakIt: () => void (fail = true) };
}

test("#1033 片5 网关 /quota 超过等待上限: 先回空并标 pending, 后台取完进缓存, 下次直接用不再打网关", async () => {
  const { svc, gw, calls } = await setup(120);
  const seen: number[] = [];
  const t0 = Date.now();
  const first = await cachedQuota(svc, gw, ["a1"], (m) => void seen.push(m.size), Date.now(), 20);
  assert.ok(Date.now() - t0 < 100, "不等满网关的 120ms");
  assert.deepEqual([first.pending, first.map.size], [true, 0]);
  await sleep(150);
  assert.deepEqual(seen, [1], "取完记一次额度读数");
  const second = await cachedQuota(svc, gw, ["a1"], () => assert.fail("缓存里的不再记"), Date.now(), 20);
  assert.deepEqual([second.pending, second.map.get("a1")?.accountId, calls.quota], [false, "a1", 1]);
});

test("#1033 片5 并发与连查共用一个在飞请求; 过了 30 秒重取, 重取慢时先给上一份", async () => {
  const { svc, gw, calls } = await setup(30);
  const all = await Promise.all([1, 2, 3].map(() => cachedQuota(svc, gw, ["a1"], () => undefined, Date.now(), 1000)));
  assert.deepEqual([all.every((r) => !r.pending && r.map.size === 1), calls.quota], [true, 1], "三个并发只打一次网关");
  const stale = await cachedQuota(svc, gw, ["a1"], () => undefined, Date.now() + QUOTA_TTL_MS + 1, 5);
  assert.deepEqual([stale.pending, stale.map.size], [true, 1], "过期后没等到先给旧的");
  await until(() => calls.quota === 2, "过期后重取网关");
  assert.equal(calls.quota, 2, "过期后重取");
});

test("#1033 片5 网关报错: 原样抛出, 不进缓存, 下次重新取", async () => {
  const { svc, gw, calls, breakIt } = await setup(5);
  breakIt();
  await assert.rejects(cachedQuota(svc, gw, ["a1"], () => undefined, Date.now(), 1000));
  await assert.rejects(cachedQuota(svc, gw, ["a1"], () => undefined, Date.now(), 1000));
  assert.equal(calls.quota, 2);
});
