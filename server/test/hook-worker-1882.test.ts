import assert from "node:assert/strict";
import { test } from "node:test";
import { CLOUD_AGENT_HOOK_VPS_HEADER, CLOUD_AGENT_PLUGIN, HXOAD_WATCH_NUDGE_PATH, type CloudAgentHookVps } from "@hx-aioa/protocol";
import type { BridgeWatch } from "../src/cloud-agent/bridge-watch";
import { hookKind, hookRoute, hookVps } from "../src/cloud-agent/hook-kind";
import { HookVpsCache, hookViaWorker, nudgeable } from "../src/cloud-agent/hook-worker";
import { WatchStore } from "../src/cloud-agent/watch";
import type { Core } from "../src/core";

// #1882: hxoad 已在盯的回合, 网关首条之后的非 final 回调在 Worker 转 hxoad, 不进主 DO; 其余照原路
const ORIGIN = "https://aioa.test";
const GW = "6da3323d";
const URL_HOOK = `${ORIGIN}/api/v1/cloud-agent/hook/${GW}`;
const VPS = "https://hxoad.test";
const T0 = 1_798_300_000_000;
const HINT: CloudAgentHookVps = { replyTo: "m1", watch: `${GW}:m1`, base: VPS, until: T0 + 60_000 };
const SIG = { "X-Webhook-Id": "hk", "X-Webhook-Timestamp": "1798300000", "X-Webhook-Signature": "sha256=ab", "X-Webhook-Delivery": "d1", "Content-Type": "application/json" };
const done = (o: Record<string, unknown> = {}) => ({ type: "message.completed", replyTo: "m1", status: "done", final: false, ...o });

type Net = { calls: { url: string; headers: Headers; body: string }[]; status: number | "throw" };
function rig(hint: CloudAgentHookVps | null = HINT) {
  const into: { ask: boolean; body: string }[] = [];
  const hub = {
    async fetch(req: Request): Promise<Response> {
      into.push({ ask: req.headers.get(CLOUD_AGENT_HOOK_VPS_HEADER) === "1", body: await req.text() });
      const res = Response.json({ ok: true });
      if (hint) res.headers.set(CLOUD_AGENT_HOOK_VPS_HEADER, JSON.stringify(hint));
      return res;
    },
  };
  const net: Net = { calls: [], status: 202 };
  const fetcher = (async (url: string, init: RequestInit) => {
    net.calls.push({ url, headers: new Headers(init.headers), body: new TextDecoder().decode(init.body as Uint8Array) });
    if (net.status === "throw") throw new Error("down");
    return new Response("{}", { status: net.status });
  }) as unknown as typeof fetch;
  const cache = new HookVpsCache();
  const send = async (body: unknown, now = T0) => {
    const raw = JSON.stringify(body);
    const req = new Request(URL_HOOK, { method: "POST", body: raw, headers: { ...SIG, "User-Agent": "node" } });
    const res = (await hookViaWorker(hub, req, new URL(URL_HOOK), new Headers(req.headers), cache, fetcher, now))!;
    return { status: res.status, leaked: res.headers.has(CLOUD_AGENT_HOOK_VPS_HEADER), body: (await res.json()) as Record<string, unknown> };
  };
  return { into, net, cache, send, setHint: (h: CloudAgentHookVps | null) => (hint = h) };
}

test("首条照原路进 Hub 并学到在盯; 之后非 final 完成回调转 hxoad 不进 Hub, 头与体原样", async () => {
  const r = rig();
  const first = await r.send(done());
  assert.deepEqual([first.status, first.leaked], [200, false], "Hub 告知的内部头不出 Worker");
  assert.deepEqual(r.into.map((x) => x.ask), [true]);
  assert.deepEqual(r.cache.get(GW, "m1"), HINT);
  const raw = JSON.stringify(done({ messageId: "r2" }));
  const next = await r.send(done({ messageId: "r2" }));
  assert.deepEqual([next.status, next.body], [200, { ok: true }]);
  assert.equal(r.into.length, 1, "不进 Hub");
  assert.equal(r.net.calls.length, 1);
  const c = r.net.calls[0]!;
  assert.equal(c.url, `${VPS}${HXOAD_WATCH_NUDGE_PATH}?gw=${GW}&watch=${encodeURIComponent(`${GW}:m1`)}`);
  assert.equal(c.body, raw);
  for (const [k, v] of Object.entries(SIG)) assert.equal(c.headers.get(k), v, k);
});

test("final, 出错, 运行事件, hxoad 的回调, 不带 final 的旧网关, 别的回合都照原路进 Hub", async () => {
  const r = rig();
  await r.send(done());
  for (const b of [done({ final: true }), done({ status: "error" }), done({ status: "interrupted" }), { type: "run.started", replyTo: "m1" }, { type: "run.failed", replyTo: "m1" }, done({ via: "hxoad" }), { type: "message.completed", replyTo: "m1", status: "done" }, done({ replyTo: "m9" })]) {
    r.setHint(HINT);
    await r.send(b);
    if (!r.cache.get(GW, "m1")) r.cache.set(GW, HINT);
  }
  assert.equal(r.net.calls.length, 0, "一条都不转");
  assert.equal(r.into.length, 9);
  assert.ok(!nudgeable(null) && nudgeable(done()) && !nudgeable(done({ final: undefined })));
});

test("hxoad 回非 2xx, 连不上或时限已过: 照原路进 Hub, 忘掉再按 Hub 回包重学", async () => {
  const r = rig();
  await r.send(done());
  r.net.status = 404;
  r.setHint(null);
  await r.send(done());
  assert.equal(r.into.length, 2, "404 后进 Hub");
  assert.equal(r.cache.get(GW, "m1"), undefined, "Hub 不再告知就忘掉");
  r.setHint(HINT);
  await r.send(done());
  r.net.status = "throw";
  await r.send(done());
  assert.equal(r.into.length, 4, "连不上也进 Hub");
  r.net.status = 202;
  await r.send(done(), HINT.until + 1);
  assert.equal(r.into.length, 5, "时限过了不转");
  assert.equal(r.net.calls.length, 2);
});

test("final 进 Hub 后 Hub 不再告知: 忘掉, 同一回合迟到的非 final 也照原路", async () => {
  const r = rig();
  await r.send(done());
  r.setHint(null);
  await r.send(done({ final: true }));
  assert.equal(r.cache.get(GW, "m1"), undefined);
  await r.send(done());
  assert.equal(r.into.length, 3);
});

// Hub 侧: 按种类计量与告知 (只读内存盯梢表与接入地址)
function core(rows: Partial<BridgeWatch>[], bases = [{ id: "c1", name: "vps", base: `${VPS}/` }]) {
  const store = new WatchStore<BridgeWatch>(() => rows.map((x) => ({ next: 0, uid: "u", gateway: GW, mid: "m1", agentId: "a", cur: "", seen: 0, tries: 0, errors: 0, ...x, id: `${GW}:${x.mid ?? "m1"}` }) as BridgeWatch));
  const cloud = { bridges: store, ownerOf: () => "u" };
  const hx = { of: () => ({ bases: () => bases }) };
  const labels: string[] = [];
  let cur = `POST /api/v1/cloud-agent/hook/${GW} · 接口 node`;
  const meter = { current: () => cur, relabel: (e: string) => void labels.push((cur = e)) };
  return { core: { l2a: { on: () => true, get: (id: string) => (id === CLOUD_AGENT_PLUGIN ? cloud : hx) }, meter } as unknown as Core, labels };
}

test("回调种类: 运行, 出错, 定稿, 首条, 后续, 后续在盯, 非桥接; hxoad 的不加", () => {
  const vps = { vps: "c1", vpsUntil: T0 + 1000 };
  assert.equal(hookKind(core([]).core, GW, { type: "run.started", replyTo: "m1" }), "运行");
  assert.equal(hookKind(core([]).core, GW, done({ status: "error" })), "出错");
  assert.equal(hookKind(core([]).core, GW, done({ final: true })), "定稿");
  assert.equal(hookKind(core([]).core, GW, done()), "非桥接");
  assert.equal(hookKind(core([{ pre: true }]).core, GW, done()), "首条");
  assert.equal(hookKind(core([{}]).core, GW, done()), "后续");
  assert.equal(hookKind(core([vps]).core, GW, done({ replyTo: "msg_m1" })), "后续在盯", "replyTo 带前缀也认");
  assert.equal(hookKind(core([vps]).core, GW, done({ via: "hxoad" })), "");
});

test("告知: 行上有 vps, 没盯完, 兜底时刻没过, 地址找得到才给; 地址去掉尾斜杠", () => {
  const vps = { vps: "c1", vpsUntil: T0 + 1000 };
  assert.deepEqual(hookVps(core([vps]).core, GW, "m1", T0), { replyTo: "m1", watch: `${GW}:m1`, base: VPS, until: T0 + 1000 });
  assert.equal(hookVps(core([{}]).core, GW, "m1", T0), null, "CF 自己盯的不给");
  assert.equal(hookVps(core([{ ...vps, done: true }]).core, GW, "m1", T0), null);
  assert.equal(hookVps(core([vps]).core, GW, "m1", T0 + 1000), null);
  assert.equal(hookVps(core([vps], []).core, GW, "m1", T0), null);
});

test("出口: 入口名加种类, Worker 问了且成功才带头, 请求体原样交给处理", async () => {
  const { core: c, labels } = core([{ vps: "c1", vpsUntil: Date.now() + 60_000 }]);
  const raw = JSON.stringify(done());
  let seen = "";
  const run = async (req: Request) => ((seen = await req.text()), Response.json({ ok: true }));
  const plain = await hookRoute(c, new Request(URL_HOOK, { method: "POST", body: raw }), GW, run);
  assert.equal(plain.headers.has(CLOUD_AGENT_HOOK_VPS_HEADER), false, "没问不给");
  assert.equal(seen, raw);
  assert.deepEqual(labels, [`POST /api/v1/cloud-agent/hook/${GW} · 接口 node · 后续在盯`]);
  const asked = await hookRoute(c, new Request(URL_HOOK, { method: "POST", body: raw, headers: { [CLOUD_AGENT_HOOK_VPS_HEADER]: "1" } }), GW, run);
  assert.equal((JSON.parse(asked.headers.get(CLOUD_AGENT_HOOK_VPS_HEADER)!) as CloudAgentHookVps).watch, `${GW}:m1`);
  const failed = await hookRoute(c, new Request(URL_HOOK, { method: "POST", body: raw, headers: { [CLOUD_AGENT_HOOK_VPS_HEADER]: "1" } }), GW, async () => Response.json({}, { status: 409 }));
  assert.equal(failed.headers.has(CLOUD_AGENT_HOOK_VPS_HEADER), false, "处理没成不给");
});
