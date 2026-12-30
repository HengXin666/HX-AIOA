import assert from "node:assert/strict";
import { test } from "node:test";
import { warmBridge, syncBridge } from "../src/ctx/bridge-sync";
import { receiptDueOf } from "../src/ctx/receipt";
import { ctxMention, type CtxGrantTarget, type EventInput, type Project } from "@hx-aioa/protocol";
import { messageInput } from "../src/api-events";
import { fireBridge, type BridgeWatch } from "../src/cloud-agent/bridge-watch";
import { WatchStore } from "../src/cloud-agent/watch";
import { CtxService } from "../src/ctx/service";
import { SenderStore } from "../src/senders";
import { ApiFail } from "../src/http";
import { LiveTurns, TURN_LIVE_ASPECTS } from "../src/cloud-agent/turn-live";
import { OWNER_UID, chatCore } from "./chat-core";
import { memSql } from "./sql";
import { HookFetchCache, HookVpsCache, HEADER_HOOK_FETCH, HEADER_HOOK_HITS, hookViaWorker } from "../src/cloud-agent/hook-worker";
import { hookRoute } from "../src/cloud-agent/hook-kind";
import { gwReplay } from "../src/cloud-agent/gw-prefetch";
import { CLOUD_AGENT_HOOK_VPS_HEADER } from "@hx-aioa/protocol";

const subtle = crypto.subtle as SubtleCrypto & { timingSafeEqual?: (a: ArrayBufferView, b: ArrayBufferView) => boolean };
subtle.timingSafeEqual ??= (a, b) => Buffer.compare(Buffer.from(a.buffer, a.byteOffset, a.byteLength), Buffer.from(b.buffer, b.byteOffset, b.byteLength)) === 0;
const { CloudAgentService } = await import("../src/cloud-agent/service");
const webhook = await import("../src/cloud-agent/webhook");
const { SESSION_SEND_ASPECTS } = await import("../src/cloud-agent/session-send");
const { hmac } = await import("../src/auth");
const runs = await import("../src/cloud-agent/bridge-runs");
const env = { TOKEN_SECRET: "s3cret" } as never;
const BASE = "https://cloud.example.com", AIOA = "https://aioa.example.com", WS = "w:team", G1 = "1001", ISSUER = "u_in", PEER = "u_two";
const ROUTE_ROOM = { action: "push", channels: ["ws"], reason: "测试" } as const;
const proj: Project = { id: "j:a", workspace: WS, name: "j:a", access: "workspace", status: "active", createdBy: OWNER_UID, created: 1, ord: 0 };
type Msg = { id: string; role: string; text: string; createdAt: number };
const gets = { n: 0 };
function fakeGateway() {
  const messages: Msg[] = []; const hooks: Record<string, unknown>[] = []; let n = 0;
  const fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const u = new URL(String(input)); const method = init?.method ?? "GET"; if (method === "GET" && u.pathname.endsWith("/messages")) gets.n += 1; const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    const k = `${method} ${u.pathname.replace("/api/v1", "")}`;
    if (k === "GET /health") return Response.json({ ok: true, version: "1.13.12" });
    if (k === "GET /webhooks") return Response.json({ ok: true, webhooks: hooks });
    if (k === "POST /webhooks") { const h = { id: "wh_1", url: body.url, events: body.events, secret: "hook_secret" }; hooks.push(h); return Response.json({ ok: true, ...h }); }
    if (k === "GET /workspace") return Response.json({ ok: true, workspace: { updatedAtMs: 1, groups: [], bots: [{ id: "a1", name: "Hark", activeAccountId: "acc" }], accounts: { acc: { id: "acc", handle: "a@x.com" } } } });
    if (k === "POST /accounts/acc/projects") return Response.json({ ok: true, project: { id: "p1", kind: "project" } });
    if (k === "POST /accounts/acc/watch") return Response.json({ ok: true, watching: true, projectId: "p1" });
    if (k === "POST /accounts/acc/projects/p1/messages") { const id = `m${++n}`; messages.push({ id, role: "user", text: body.text, createdAt: messages.length + 1 }); return Response.json({ ok: true, accepted: true, messageId: id }); }
    if (k === "GET /accounts/acc/projects/p1/messages") return Response.json({ ok: true, messages });
    return Response.json({ ok: false, error: { message: `没有 ${k}` } }, { status: 404 });
  };
  return { fetch: fetch as typeof globalThis.fetch, messages, reply: (id: string, text: string) => messages.push({ id, role: "assistant", text, createdAt: messages.length + 1 }) };
}
type Rec = { key: string; value: unknown; rev: number };
/** 假的 hxoad pstore (契约同 server/src/hxoa/push.ts pstoreCall): 键按 ␟ 分段, seg 空段通配; down 时同 store.vps.call 的 core 回 503。 */
function fakePstore() {
  const ns = new Map<string, Map<string, Rec>>();
  let rev = 0;
  const st = { down: false, calls: 0, ns };
  const match = (seg: string, key: string) => {
    if (!seg) return true;
    const a = seg.split("\u001f");
    const b = key.split("\u001f");
    return a.every((s, i) => !s || s === b[i]);
  };
  const aspect = {
    plugin: "test.pstore",
    run: async (x: { ns: string; req: { op: string; keys?: string[]; records?: { key: string; value: unknown }[]; seg?: string; since?: number; limit?: number } }) => {
      st.calls += 1;
      if (st.down) throw new ApiFail(503, "vps_store", "没有可用的 VPS 存储");
      const m = ns.get(x.ns) ?? new Map<string, Rec>();
      ns.set(x.ns, m);
      const r = x.req;
      if (r.op === "put") return { revs: (r.records ?? []).map((y) => (m.set(y.key, { key: y.key, value: structuredClone(y.value), rev: ++rev }), rev)) };
      if (r.op === "get") return { records: (r.keys ?? []).flatMap((k) => (m.has(k) ? [m.get(k)!] : [])) };
      if (r.op === "list") {
        const all = [...m.values()].filter((y) => y.rev > (r.since ?? 0) && match(r.seg ?? "", y.key)).sort((p, q) => p.rev - q.rev);
        return { records: all.slice(0, r.limit), more: all.length > (r.limit ?? 0) };
      }
      let n = 0;
      for (const k of [...m.keys()]) if (match(r.seg ?? "", k)) (m.delete(k), (n += 1));
      return { n };
    },
  };
  return { st, aspect, live: () => [...(ns.get("cloud-agent.turns")?.values() ?? [])] };
}

const WRITE = /^\s*(?:insert(?:\s+or\s+\w+)?\s+into|replace\s+into|update|delete\s+from)\s+/i;
async function setup(plugin: boolean, vps?: ReturnType<typeof fakePstore>) {
  webhook.resetDeliveries?.(); runs.resetBridgeRuns();
  const gw = fakeGateway(); const sql = memSql(); const t = chatCore([ISSUER, PEER], sql);
  const ctx = new CtxService(t.sql, null, () => t.core);
  const svc = new CloudAgentService(env, t.sql, "p_hengxin666_cloud_agent_gateway", gwReplay(gw.fetch), "p_hengxin666_cloud_agent_sent", "p_hengxin666_cloud_agent_delivery", ISSUER);
  const id = (await svc.add({ name: "VPS", base: BASE, token: "tok" }, 1)).id;
  await svc.setNotify(id, true, AIOA, 1);
  const wstore = new WatchStore<BridgeWatch>();
  const log: string[] = [];
  const pctx = { core: () => t.core, timers: { set: async (n: string, d: number) => void log.push(`alarm.set ${n}`), clear: async (n: string) => void log.push(`alarm.clear ${n}`) } };
  const turns = new LiveTurns();
  const store = vps ?? fakePstore();
  const hub = { ownerOf: () => ISSUER, of: () => svc, arm: async () => undefined, bridges: wstore, ctx: pctx, turns };
  const send = { plugin: "hengxin666.cloud-agent", run: (x: never, next: () => Promise<unknown>) => SESSION_SEND_ASPECTS["agent.session.send"]!(hub as never, { point: "agent.session.send", input: x } as never, next as never, pctx as never) };
  const bind = (p: string) => { const adv = (TURN_LIVE_ASPECTS as Record<string, (s: unknown, jp: unknown, next: unknown, c: unknown) => unknown>)[p]; return adv ? [{ plugin: "hengxin666.cloud-agent", run: (input: unknown, next: unknown, jp: object) => adv(hub, { point: p, input, ...jp }, next, pctx) }] : []; };
  const aspects = (p: string) => (p === "agent.session.send" ? [send] : p === "store.vps.call" && plugin ? [store.aspect] : plugin ? bind(p) : []);
  Object.assign(t.core, { ctx, config: { settings: async () => ({}) }, l2a: { on: () => true, get: () => hub, aspects } });
  Object.assign(t.core.presence, { touch: () => undefined, snapshot: () => undefined });
  Object.assign(t.core.pipeline, { senders: new SenderStore(t.sql), timers: { set: async () => undefined } });
  t.core.pipeline.onSaved = (ev) => ctx.onSaved(ev);
  t.projects.ensureWorkspace({ id: WS, name: "团队", createProject: "anyone", builtin: false, ord: 1 });
  for (const u of [ISSUER, PEER]) t.projects.joinWorkspace(WS, u, "member");
  t.projects.ensureProject(proj); t.projects.place(G1, "j:a", 0);
  const target: CtxGrantTarget = { gateway: id, agentId: "a1", accountId: "acc", projectId: "p1" };
  const r = await ctx.store.issue(ISSUER, { kind: "cloud-user", name: "Hark", product: "hark", scope: { kind: "room", channel: G1 }, perms: ["read"], mention: { mode: "all" }, ttlMs: 86_400_000 });
  ctx.store.update({ ...ctx.store.grant(r.grant.id)!, target }); ctx.store.join(ctx.store.grant(r.grant.id)!);
  const pm = await ctx.store.issue(ISSUER, { kind: "local", name: "PM", scope: { kind: "room", channel: G1 }, perms: ["read", "send", "listen"], mention: { mode: "all" }, ttlMs: 86_400_000 } as never);
  ctx.store.join(ctx.store.grant(pm.grant.id)!);
  const raw = sql.exec.bind(sql); let on = false;
  Object.assign(sql, { exec: (q: string, ...b: unknown[]) => { const x = raw(q, ...b); if (on && WRITE.test(q)) { const n = /\breturning\b/i.test(q) ? x.toArray().length : x.rowsWritten; if (n) log.push(`${n} ${q.replace(/\s+/g, " ").trim().slice(0, 90)}`); } return x; } });
  const sayPm = async (text: string) => {
    const input = messageInput({ text }) as EventInput;
    Object.assign(input, { channel: G1, mentions: [ctxMention(r.grant.id)], hop: 1 });
    await t.core.pipeline.fromInput(input, { source: { id: ctxMention(pm.grant.id), name: "PM", type: "ctx" } } as never, ROUTE_ROOM as never);
    // 转发行先记 forwarded, 假网关回了 messageId 才有 mid; 冷启动时 30 毫秒等不到, 按 mid 等 (最多 5 秒)
    const until = Date.now() + 5_000;
    while (!ctx.store.openTurns().at(-1)?.mid && Date.now() < until) await new Promise((res) => setTimeout(res, 5));
    assert.ok(ctx.store.openTurns().at(-1)?.mid, "转发拿到网关 mid");
    await new Promise((res) => setTimeout(res, 30));
  };
  const hook = async (body: Record<string, unknown>, delivery: string) => {
    const rawb = JSON.stringify({ id: `evt_${delivery}`, createdAt: 1, botId: "a1", accountId: "acc", projectId: "p1", ...body });
    const ts = Math.floor(Date.now() / 1000); const sig = "sha256=" + (await hmac("hook_secret", `${ts}.${rawb}`));
    const req = new Request(`${AIOA}/api/v1/cloud-agent/hook/${id}`, { method: "POST", headers: { "X-Webhook-Id": "wh_1", "X-Webhook-Timestamp": String(ts), "X-Webhook-Signature": sig, "X-Webhook-Delivery": delivery }, body: rawb });
    return (await webhook.handleCloudAgentHook(t.core as never, req, id)).status;
  };
  // 经 Worker (hookViaWorker) 再进 Hub 出口 (hookRoute): Worker 的网关取经 gw.fetch (同一个假网关), Hub 存根直接调 hookRoute
  const doHub = { fetch: (req: Request) => hookRoute(t.core as never, req, id, (r) => webhook.handleCloudAgentHook(t.core as never, r, id)) };
  const vc = new HookVpsCache(), fc = new HookFetchCache();
  const asked: { fetch: boolean; hits: boolean }[] = [];
  const viaWorker = async (body: Record<string, unknown>, delivery: string) => {
    const rawb = JSON.stringify({ id: `evt_${delivery}`, createdAt: 1, botId: "a1", accountId: "acc", projectId: "p1", ...body });
    const ts = Math.floor(Date.now() / 1000); const sig = "sha256=" + (await hmac("hook_secret", `${ts}.${rawb}`));
    const url = `${AIOA}/api/v1/cloud-agent/hook/${id}`;
    const req = new Request(url, { method: "POST", headers: { "X-Webhook-Id": "wh_1", "X-Webhook-Timestamp": String(ts), "X-Webhook-Signature": sig, "X-Webhook-Delivery": delivery, "User-Agent": "node" }, body: rawb });
    const spy = { fetch: (r: Request) => (asked.push({ fetch: r.headers.get(HEADER_HOOK_FETCH) === "1", hits: r.headers.get(HEADER_HOOK_HITS) === "1" }), doHub.fetch(r)) };
    const res = (await hookViaWorker(spy as never, req, new URL(url), new Headers(req.headers), vc, ((u: string, i: RequestInit) => { const inDo = gets.n; return gw.fetch(u, i).finally(() => void (workerGets.n += gets.n - inDo, gets.n = inDo)); }) as never, Date.now(), fc))!;
    return { status: res.status, leaked: res.headers.has(HEADER_HOOK_FETCH) || res.headers.has(CLOUD_AGENT_HOOK_VPS_HEADER) };
  };
  const workerGets = { n: 0 };
  const step = async (name: string, f: () => Promise<unknown>) => { log.length = 0; on = true; try { await f(); await new Promise((res) => setTimeout(res, 30)); } finally { on = false; } console.log(`== ${name}\n  ${log.join("\n  ")}`); return [...log]; };
  const warm = () => warmBridge(t.core as never, ctx.store);
  const fire = () => fireBridge(() => svc as never, wstore, pctx as never, Date.now() + 1);
  return { viaWorker, asked, fc, workerGets, t, ctx, gw, hook, sayPm, step, fire, id, sql, log, store, warm, pm: pm.grant.id, setOn: (v: boolean) => void (on = v) };
}


// #23241 hook 回调撑醒: 网关回调里 Hub 陪等取会话 (首条约 1.9 秒/次) 改由 Worker 先取, DO 按地址重放; 回合卡与库里每行同改前
type S = Awaited<ReturnType<typeof setup>>;
async function turnVia(s: S, via: "hub" | "worker", k: number) {
  await s.sayPm(`@Hark 跑一遍单测 ${k}`);
  const mid = s.ctx.store.openTurns().at(-1)!.mid;
  const send = (b: Record<string, unknown>, d: string) => (via === "hub" ? s.hook({ accountId: "acc", projectId: "p1", ...b }, d) : s.viaWorker(b, d).then((r) => (assert.equal(r.leaked, false, "内部头不出 Worker"), r.status)));
  const g0 = gets.n;
  assert.equal(await send({ type: "run.started", replyTo: mid }, `${mid}a`), 200);
  s.gw.reply(`${mid}r1`, `第一段 ${k}`);
  assert.equal(await send({ type: "message.completed", replyTo: mid, messageId: `${mid}r1`, status: "done" }, `${mid}b`), 200);
  await new Promise((res) => setTimeout(res, 30));
  return { mid, doGets: gets.n - g0 };
}
const cardRows = (sql: SqlStorage) => sql.exec<{ body: string }>("SELECT body FROM ev WHERE dedupe IS NOT NULL ORDER BY seq").toArray().map((r) => { const b = JSON.parse(r.body) as { data?: { card?: { parts?: unknown } } }; return JSON.stringify(b.data?.card?.parts ?? null).replace(/"at":\d+,?/g, ""); });

test("#23241 首条经 Worker 先取会话: DO 里取会话 0 次 (改前 1 次), 首段与库里卡同改前; 内部头不外漏", async () => {
  const a = await setup(true);
  await a.warm();
  const before = await turnVia(a, "hub", 0);
  const b = await setup(true);
  await b.warm();
  const after1 = await turnVia(b, "worker", 0);
  assert.deepEqual(b.asked.map((x) => x.fetch), [true, false], "运行事件时要地址, 首条已记着");
  assert.deepEqual(b.asked.map((x) => x.hits), [false, true], "首条带 Worker 取回的会话");
  assert.equal(before.doGets, 1, "改前首条 DO 陪等取会话 1 次");
  assert.equal(after1.doGets, 0, "改后 DO 不出网取会话");
  assert.equal(b.workerGets.n, 1, "Worker 取了 1 次");
  assert.equal(cardRows(a.sql).length, 1, "改前首段卡落库");
  assert.deepEqual(cardRows(b.sql), cardRows(a.sql), "首段卡同改前");
  console.log(`HOOK_PREFETCH_23241 ${JSON.stringify({ doGetsPerFirst: { before: before.doGets, after: after1.doGets }, workerGets: b.workerGets.n })}`);
});

test("#23241 Worker 取不到 (网关 500): 不交, Hub 照原路自己取, 首段同改前; 地址忘掉下次再学", async () => {
  const b = await setup(true);
  await b.warm();
  await b.sayPm("@Hark 一");
  const mid = b.ctx.store.openTurns().at(-1)!.mid;
  await b.viaWorker({ type: "run.started", replyTo: mid }, `${mid}a`);
  const real = b.gw.fetch;
  let fail = true;
  Object.assign(b.gw, { fetch: (u: string, i: RequestInit) => (fail && String(u).endsWith("/messages?limit=50") ? ((fail = false), Promise.resolve(new Response("x", { status: 500 }))) : real(u, i)) });
  b.gw.reply(`${mid}r1`, "第一段");
  const g0 = gets.n;
  const r = await b.viaWorker({ type: "message.completed", replyTo: mid, messageId: `${mid}r1`, status: "done" }, `${mid}b`);
  assert.equal(r.status, 200);
  assert.equal(b.asked.at(-1)!.hits, false, "取不到不交");
  assert.equal(b.asked.at(-1)!.fetch, true, "再要地址");
  assert.ok(gets.n - g0 >= 1, "Hub 自己取了");
  assert.match(cardRows(b.sql).join(""), /第一段/);
});

test("#23241 hxoad 回调, 没带会话的回调: 不要地址不先取; 外部伪造的包体头在入口剥掉 (index.ts 名单)", async () => {
  const b = await setup(true);
  await b.warm();
  await b.sayPm("@Hark 二");
  const mid = b.ctx.store.openTurns().at(-1)!.mid;
  await b.viaWorker({ type: "message.completed", via: "hxoad", replyTo: mid, status: "done", messages: [] }, `${mid}x`);
  await b.viaWorker({ type: "run.started", replyTo: mid, accountId: "", projectId: "" }, `${mid}y`);
  assert.deepEqual(b.asked.map((x) => [x.fetch, x.hits]), [[false, false], [false, false]]);
  const idx = (await import("node:fs")).readFileSync(new URL("../src/index.ts", import.meta.url), "utf8");
  assert.match(idx, /HEADER_HOOK_FETCH, HEADER_HOOK_HITS\]\) headers\.delete/);
});
