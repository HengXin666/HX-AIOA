import assert from "node:assert/strict";
import { test } from "node:test";
import { FULL_SYNC_MS, HOOK_FRESH_MS, HookFresh } from "../src/github/hook-fresh";

// #1190: webhook 健康的仓库跳过 30 分钟一轮的定时同步, 每 8 小时仍全量一次
function kv() {
  const m = new Map<string, unknown>();
  let puts = 0;
  return {
    m,
    puts: () => puts,
    get: async (k: string) => structuredClone(m.get(k)),
    put: async (k: string, v: unknown) => void (puts++, m.set(k, structuredClone(v))),
    delete: async (k: string) => m.delete(k),
  } as never as { m: Map<string, unknown>; puts: () => number } & ConstructorParameters<typeof HookFresh>[0];
}
const H = 3_600_000;

test("没收到过 webhook 的仓库照常同步; 收到后 2 小时内且离上次全量不到 8 小时才跳过", async () => {
  const f = new HookFresh(kv(), "k");
  assert.equal(await f.skip("A/B", 0), false);
  await f.hook("a/b", 10);
  assert.equal(await f.skip("A/B", 20), false, "还没全量过, 不跳");
  await f.synced(["a/b"], 30);
  assert.equal(await f.skip("a/b", 40), true);
  assert.equal(await f.skip("a/b", 10 + HOOK_FRESH_MS), false, "webhook 2 小时没来, 不跳");
  await f.hook("a/b", FULL_SYNC_MS);
  assert.equal(await f.skip("a/b", 30 + FULL_SYNC_MS), false, "离上次全量满 8 小时, 不跳");
});

test("一天 48 轮 cron, webhook 一直健康: 真同步从 48 轮降到 3 轮; KV 写按 30 分钟合并", async () => {
  const store = kv();
  const f = new HookFresh(store, "k");
  let runs = 0;
  for (let i = 0; i < 48; i++) {
    const now = i * 30 * 60_000;
    for (let j = 0; j < 6; j++) await f.hook("o/r", now + j * 5 * 60_000); // 每 5 分钟一条 webhook
    if (!(await f.skip("o/r", now + 29 * 60_000))) {
      runs++;
      await f.synced(["o/r"], now + 29 * 60_000);
    }
  }
  assert.equal(runs, 3);
  assert.ok(store.puts() <= 48 + 3, `KV 写 ${store.puts()}`);
  // 新实例 (休眠后) 从 KV 接上
  const g = new HookFresh(store, "k");
  assert.equal(await g.skip("o/r", 47 * 30 * 60_000 + 29 * 60_000), true);
});
