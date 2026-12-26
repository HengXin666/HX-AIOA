import assert from "node:assert/strict";
import { test } from "node:test";
import type { CfSqlReport } from "@hx-aioa/protocol";
import { USER_HUB_PREFIX } from "../src/accounts/constants";
import { HUB_NAME } from "../src/constants";
import type { Core } from "../src/core";
import { meterAll } from "../src/ctx/cf-cover";
import { fullLoad } from "../src/ctx/cf-full";

const DELAY = 80;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const rep = (day: string): CfSqlReport => ({ day, since: 1, at: 2, wakes: 1, entries: { init: 1 }, rowsRead: 1, rowsWritten: 0, rows: [{ entry: "init", stmt: "SELECT 1", n: 1, r: 1, w: 0 }] });

test("ctx cf 对账 (#1906): Watcher 计量, 账单对象与各子号 Hub 计量并行取, 主 Hub 不再逐段等", async () => {
  const day = new Date().toISOString().slice(0, 10);
  const id = (name: string) => ({ toString: () => name, name }) as unknown as DurableObjectId;
  const stub = { meterReport: async () => (await sleep(DELAY), rep(day)) };
  const ns = { idFromName: id, get: () => stub };
  const users = [{ id: "u1", name: "甲", role: "member" }, { id: "u2", name: "乙", role: "member" }];
  const groups = [HUB_NAME, USER_HUB_PREFIX + "u1", USER_HUB_PREFIX + "u2"].map((o) => ({ sum: { duration: 1, rowsRead: 5, rowsWritten: 5 }, dimensions: { namespaceId: "ns", objectId: o, datetimeFifteenMinutes: new Date().toISOString() } }));
  const real = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = (async (url: string) => {
    calls++;
    await sleep(DELAY);
    if (String(url).includes("graphql")) return new Response(JSON.stringify({ data: { viewer: { accounts: [{ durableObjectsPeriodicGroups: groups }] } } }));
    return new Response(JSON.stringify({ success: true, result: [] }));
  }) as typeof fetch;
  try {
    const core = { env: { HUB: ns, HXOA_WATCH: ns, CF_API_TOKEN: "t", CF_ACCOUNT_ID: `a-${Date.now()}` }, users: { list: () => users } } as unknown as Core;
    const t0 = Date.now();
    const out = await meterAll(core, rep(day), false, Date.now());
    const took = Date.now() - t0;
    assert.ok(calls >= 1, "查了账单");
    assert.equal(out.coverError, undefined);
    assert.deepEqual(out.sql.parts?.map((p) => p.name).sort(), ["HxoaWatcher", "主 Hub", "子号 Hub 乙", "子号 Hub 甲"].sort());
    // 逐段等是 Watcher + 账单 + 两个子号 = 4 × DELAY; 并行后约 2 × DELAY
    assert.ok(took < DELAY * 3, `并行取, 用了 ${took} ms`);
  } finally {
    globalThis.fetch = real;
  }
});

test("满载推算 (#1906): 先发出去的小时曲线直接用, 不再取第二次", async () => {
  let n = 0;
  const tl = Promise.resolve({ bucket: "1h", start: 0, at: 0, series: [] } as never);
  const env = { CF_API_TOKEN: "t", CF_ACCOUNT_ID: "a" } as never;
  const real = globalThis.fetch;
  globalThis.fetch = (async () => (n++, new Response("{}"))) as typeof fetch;
  try {
    await fullLoad(env, false, Date.now(), undefined, tl).catch(() => undefined);
    assert.equal(n, 0, "给了曲线就不再去取");
  } finally {
    globalThis.fetch = real;
  }
});
