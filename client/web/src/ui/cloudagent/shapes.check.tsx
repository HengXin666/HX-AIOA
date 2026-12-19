// 云 Agent 网关页遇到怪数据不崩 (p12): node --import tsx client/web/src/ui/cloudagent/shapes.check.tsx
// 为什么: 网关或出口代理出错时会回 {} / null / meters 不是数组 / error 是对象, 旧代码在渲染里读 .length 整页白屏
import type { CloudAccountQuota } from "@hx-aioa/protocol";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

// 被测模块经 auth 引到读本机存储的代码, 先垫内存版
const mem = () => {
  const kv = new Map<string, string>();
  return { getItem: (k: string) => kv.get(k) ?? null, setItem: (k: string, v: string) => void kv.set(k, String(v)), removeItem: (k: string) => void kv.delete(k), clear: () => kv.clear(), key: () => null, length: 0 } as Storage;
};
globalThis.localStorage ??= mem();
globalThis.sessionStorage ??= mem();

const proto = (await import("@hx-aioa/protocol")) as Record<string, unknown> & typeof import("@hx-aioa/protocol");
const quota = await import("./Quota");
const menu = (await import("./AccountMenu")) as Record<string, unknown>;
const queue = (await import("./quotaQueue")) as Record<string, unknown>;
const errors = (await import("./errors")) as Record<string, unknown>;
const core = (await import("../../core/cloud-agent")) as Record<string, unknown>;
const rail = await import("../chat/RailQuota");

const fails: string[] = [];
let n = 0;
async function ok(what: string, run: () => unknown): Promise<void> {
  n++;
  try {
    if (!(await run())) fails.push(`不对: ${what}`);
  } catch (e) {
    fails.push(`抛了: ${what}: ${e instanceof Error ? e.message : String(e)}`);
  }
}
const html = (el: ReactElement) => renderToStaticMarkup(el);
const now = Date.UTC(2026, 11, 19, 10);

// 网关可能回的怪形状 (服务端旧版, 出口代理回 200 的 HTML 被当成 {}, 缓存里的旧条目)
const WEIRD: Array<[string, unknown]> = [
  ["空对象", {}],
  ["meters 是 null", { accountId: "a", meters: null }],
  ["meters 是对象", { accountId: "a", meters: { daily: 1 } }],
  ["error 是对象", { accountId: "a", meters: [], error: { message: "proxy 502" } }],
  ["meter 里有 null 与缺字段", { accountId: "a", meters: [null, { id: 1, label: 2 }, { id: "d", label: "今日额度", used: 30, limit: 100, unit: "token" }] }],
];

for (const [name, raw] of WEIRD) {
  const q = raw as CloudAccountQuota;
  await ok(`${name}: 协议 cloudQuotaChip 不抛`, () => typeof proto.cloudQuotaChip(q).text === "string");
  await ok(`${name}: 协议 cloudQuotaLines 不抛, 每段是字`, () => proto.cloudQuotaLines(q, now).every((l) => typeof l.value === "string" && typeof l.label === "string"));
  await ok(`${name}: 侧栏 quotaState 不抛`, () => (quota.quotaState(q, now), true));
  await ok(`${name}: 右栏 AccountQuota 画得出`, () => html(createElement(quota.AccountQuota, { q })).length > 0);
  await ok(`${name}: 对话头 QuotaBadge 画得出`, () => (html(createElement(quota.QuotaBadge, { q })), true));
  await ok(`${name}: 悬停卡 AccountPeek 画得出`, () => {
    const Peek = menu.AccountPeek as (p: Record<string, unknown>) => ReactElement;
    return html(createElement(Peek, { a: { id: "a", email: "", name: "A", status: "idle", groupId: "g" }, quota: q, mood: "idle", activity: "", groupName: "", running: 0 })).length > 0;
  });
  await ok(`${name}: 群右栏 railQuotaFacts 不抛`, () => (rail.railQuotaFacts(q, now), true));
}

await ok("error 是对象时原因读成字, 不是 [object Object]", () => proto.cloudQuotaChip({ accountId: "a", meters: [], error: { message: "proxy 502" } } as unknown as CloudAccountQuota).title === "proxy 502");
await ok("坏掉的项跳过, 好的照算", () => proto.cloudQuotaChip(WEIRD[4]![1] as CloudAccountQuota).text === "剩 70%");
await ok("空对象当作云端没给额度", () => proto.cloudQuotaChip({} as CloudAccountQuota).state === "empty");
await ok("协议 cloudQuotaOf: 不是对象的当取不到", () => typeof proto.cloudQuotaOf === "function" && proto.cloudQuotaOf(null) === null && proto.cloudQuotaOf("<html>") === null && proto.cloudQuotaOf([]) === null);
// 正常形状算法不变 (与 gesture.check / connect.check 同口径)
await ok("正常形状照旧", () => proto.cloudQuotaChip({ accountId: "a", meters: [{ id: "d", label: "今日额度", used: 40, limit: 100, unit: "token", percent: 40 }] }).text === "剩 60%");

// 取不到 (超时或请求失败) 要有说法: 右栏一段 "额度取不到", 原因在悬停; 插件右栏是出错块带原因与重试
await ok("群右栏取不到时画一段说法, 原因在悬停", () => {
  const cells = (rail.railQuotaFacts as (q: unknown, now: number, why?: string) => { value: unknown; hint?: string }[] | undefined)(null, now, "额度请求 20 秒没有回应");
  return cells?.length === 1 && cells[0]!.value === proto.CLOUD_QUOTA_TEXT.missing && cells[0]!.hint === "额度请求 20 秒没有回应";
});
await ok("插件右栏取不到: 标题, 原因, 重试", () => {
  const h = html(createElement(quota.AccountQuota as (p: Record<string, unknown>) => ReactElement, { q: null, why: "额度请求 20 秒没有回应", onRetry: () => undefined }));
  return h.includes("额度暂时取不到") && h.includes("额度请求 20 秒没有回应") && h.includes("重试");
});

// 请求挂住要超时, 不一直转圈
await ok("withTimeout: 挂住的请求按时报原因", async () => {
  const withTimeout = core.withTimeout as (run: (s: AbortSignal) => Promise<unknown>, ms: number, why: string) => Promise<unknown>;
  let aborted = false;
  const r = await withTimeout((s) => new Promise(() => s.addEventListener("abort", () => (aborted = true))), 20, "超时了").then(
    () => "没超时",
    (e: Error) => e.message,
  );
  return r === "超时了" && aborted;
});
await ok("withTimeout: 按时回来的照常给值", async () => (await (core.withTimeout as (run: () => Promise<number>, ms: number, why: string) => Promise<number>)(async () => 7, 1000, "x")) === 7);

// 网关列表, 账号列表, 进行中, 代理: 怪形状进页面前整理好
await ok("账号列表 {} / null 整理成空表", () => {
  const of = core.accountListOf as (raw: unknown) => { groups: unknown[]; accounts: unknown[] };
  return [{}, null, "x", { groups: {}, accounts: null }].every((raw) => Array.isArray(of(raw).groups) && Array.isArray(of(raw).accounts) && of(raw).accounts.length === 0);
});
await ok("账号的字段一律是字, 没 id 的丢掉", () => {
  const of = core.accountListOf as (raw: unknown) => { accounts: Array<Record<string, unknown>> };
  const l = of({ groups: [{ id: "g", name: "组" }], accounts: [null, { name: "无 id" }, { id: "a", name: { x: 1 }, status: 3, groupId: "g" }] });
  return l.accounts.length === 1 && l.accounts[0]!.name === "" && l.accounts[0]!.status === "" && l.accounts[0]!.email === "";
});
await ok("网关列表不是数组当空", () => (core.gatewaysOf as (raw: unknown) => unknown[])({ gateways: { a: 1 } }).length === 0);
await ok("进行中不是数组当空, 坏条目丢掉", () => (core.runsOf as (raw: unknown) => unknown[])({ runs: [null, { messageId: "m", status: "done", text: "hi", at: 1 }] }).length === 1);
await ok("代理没给时报原因而不是一直转圈", () => {
  try {
    (core.proxyOf as (raw: unknown) => unknown)({});
    return false;
  } catch (e) {
    return e instanceof Error && e.message.length > 0;
  }
});

// 缓存里的旧条目 (null, 没有 at, q 是怪形状) 读出来不抛
await ok("额度缓存的坏条目被丢掉或整理", () => {
  const clean = queue.cleanQuotaCache as (raw: unknown) => Record<string, { at: number; q: unknown }>;
  const c = clean({ a: null, b: { at: "x" }, c: { at: 1, q: {} }, d: { at: 2, q: null, why: "超时" } });
  return !("a" in c) && !("b" in c) && Array.isArray((c.c!.q as CloudAccountQuota).meters) && c.d!.q === null && clean(null) && clean("x");
});

// 局部错误边界: 一块出错只这一块显示原因与重试
await ok("CaBoundary 接住错误, 画标题, 原因与重试", () => {
  const B = errors.CaBoundary as { getDerivedStateFromError: (e: unknown) => object; new (p: object): { state: object; props: object; render: () => ReactElement } };
  const b = new B({ title: "账号列表出错了", children: null });
  b.state = B.getDerivedStateFromError(new TypeError("Cannot read properties of undefined (reading 'length')"));
  const h = html(b.render());
  return h.includes("账号列表出错了") && h.includes("reading &#x27;length&#x27;") && h.includes("重试");
});

if (fails.length) {
  throw new Error(`云 Agent 怪形状自测: ${fails.length} / ${n} 项没过\n${fails.join("\n")}`);
}
console.log(`云 Agent 怪形状自测通过 ${n} 项`);
