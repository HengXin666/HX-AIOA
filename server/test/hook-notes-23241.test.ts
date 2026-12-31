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
function fakeGateway() {
  const messages: Msg[] = []; const hooks: Record<string, unknown>[] = []; let n = 0;
  const fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const u = new URL(String(input)); const method = init?.method ?? "GET"; const body = init?.body ? JSON.parse(String(init.body)) : undefined;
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

// 桥接转发是 onSaved 里 void 出去的, 网关收下才回填 mid; 等它回填, 不靠固定睡眠 (负载下 30ms 不够)
async function sentMid(ctx: CtxService, ms = 5000): Promise<string> {
  for (const end = Date.now() + ms; ; await new Promise((res) => setTimeout(res, 5))) {
    const mid = ctx.store.openTurns().find((r) => r.mid)?.mid;
    if (mid) return (await new Promise((res) => setTimeout(res, 0)), mid);
    if (Date.now() > end) throw new Error(`${ms}ms 内桥接转发没回填 mid`);
  }
}

const WRITE = /^\s*(?:insert(?:\s+or\s+\w+)?\s+into|replace\s+into|update|delete\s+from)\s+/i;
async function setup(plugin: boolean, vps?: ReturnType<typeof fakePstore>) {
  webhook.resetDeliveries?.(); runs.resetBridgeRuns();
  const gw = fakeGateway(); const sql = memSql(); const t = chatCore([ISSUER, PEER], sql);
  const ctx = new CtxService(t.sql, null, () => t.core);
  const svc = new CloudAgentService(env, t.sql, "p_hengxin666_cloud_agent_gateway", gw.fetch, "p_hengxin666_cloud_agent_sent", "p_hengxin666_cloud_agent_delivery", ISSUER);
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
    return sentMid(ctx);
  };
  const hook = async (body: Record<string, unknown>, delivery: string) => {
    const rawb = JSON.stringify({ id: `evt_${delivery}`, createdAt: 1, botId: "a1", accountId: "acc", projectId: "p1", ...body });
    const ts = Math.floor(Date.now() / 1000); const sig = "sha256=" + (await hmac("hook_secret", `${ts}.${rawb}`));
    const req = new Request(`${AIOA}/api/v1/cloud-agent/hook/${id}`, { method: "POST", headers: { "X-Webhook-Id": "wh_1", "X-Webhook-Timestamp": String(ts), "X-Webhook-Signature": sig, "X-Webhook-Delivery": delivery }, body: rawb });
    return (await webhook.handleCloudAgentHook(t.core as never, req, id)).status;
  };
  const step = async (name: string, f: () => Promise<unknown>) => { log.length = 0; on = true; try { await f(); await new Promise((res) => setTimeout(res, 30)); } finally { on = false; } console.log(`== ${name}\n  ${log.join("\n  ")}`); return [...log]; };
  const warm = () => warmBridge(t.core as never, ctx.store);
  const fire = () => fireBridge(() => svc as never, wstore, pctx as never, Date.now() + 1);
  return { t, ctx, gw, hook, sayPm, step, fire, id, sql, log, store, warm, pm: pm.grant.id, setOn: (v: boolean) => void (on = v) };
}

// #23241: 回合落定的该不该回执 (ctx_rcpt_due) 与回执送达因果 (ctx_cause) 是非消息状态, 叠层可用时只存叠层 + VPS, 不写 CF; VPS 不通照改前写库
const rows = (log: string[], t: string) => log.filter((l) => l.includes(`INTO ${t} `)).length;
async function oneTurn(s: Awaited<ReturnType<typeof setup>>) {
  const mid = await s.sayPm("@Hark 跑一遍单测");
  const b = s.ctx.store.bridgeByMid(s.id, mid)!;
  s.log.length = 0;
  s.setOn(true);
  await s.hook({ type: "run.started", replyTo: mid }, `${mid}a`);
  s.gw.reply(`${mid}r1`, "第一段");
  await s.hook({ type: "message.completed", replyTo: mid, messageId: `${mid}r1`, status: "done", final: true }, `${mid}b`);
  await s.fire();
  await new Promise((res) => setTimeout(res, 30));
  s.setOn(false);
  return { b, log: [...s.log] };
}

test("#23241 回合落定: 回执判定记进叠层回合记录存 VPS, ctx_rcpt_due 0 行 (改前 1); 观测照读; 冷唤醒拉回", async () => {
  const vps = fakePstore();
  const s = await setup(true, vps);
  await s.warm();
  const { b, log } = await oneTurn(s);
  assert.equal(s.ctx.store.bridgeOf(b.gid, b.seq)?.state, "replied");
  assert.equal(rows(log, "ctx_rcpt_due"), 0, "改前每回合落定 1 行");
  const rec = [...(vps.st.ns.get("aioa.ctx_bridge")?.values() ?? [])].map((r) => r.value as { due?: Record<string, number> }).find((v) => v.due);
  assert.ok(rec, "判定跟着那一回合的记录存进 VPS");
  assert.equal(receiptDueOf(s.sql, [b], Date.now(), Date.now(), s.ctx.store.vp), true, "派活的是 Agent: 应回执");
  // 冷唤醒: 新实例同库同 VPS, 内存全新
  const c = new (await import("../src/ctx/store")).CtxStore(s.sql);
  await warmBridge({ ...s.t.core, ctx: { store: c } } as never, c);
  assert.equal(c.vp.dueOf(b.gid, b.seq), true, "冷唤醒从 VPS 拉回判定");
  assert.equal(s.sql.exec("SELECT COUNT(*) AS n FROM ctx_rcpt_due").one().n, 0);
});

test("#23241 VPS 不通: 回执判定照改前写 ctx_rcpt_due", async () => {
  const vps = fakePstore();
  const s = await setup(true, vps);
  await s.warm();
  vps.st.down = true;
  const { b, log } = await oneTurn(s);
  assert.equal(rows(log, "ctx_rcpt_due"), 1);
  assert.equal(receiptDueOf(s.sql, [b], Date.now(), Date.now(), s.ctx.store.vp), true);
});

test("#23241 回执送达因果: 只记叠层 + VPS (库 0 行), causeOf / 任务群照读; 冷唤醒拉回; 吊销一并删; VPS 不通照写库", async () => {
  const vps = fakePstore();
  const s = await setup(true, vps);
  await s.warm();
  const st = s.ctx.store;
  s.setOn(true);
  s.log.length = 0;
  assert.equal(st.noteCause(s.pm, G1, { seq: 41, hop: 2 }, true), true);
  await syncBridge(s.t.core as never, st);
  assert.equal(rows(s.log, "ctx_cause"), 0, "改前 1 行");
  assert.deepEqual(st.causeOf(s.pm, G1), { seq: 41, hop: 2 });
  assert.equal(st.noteCause(s.pm, G1, { seq: 30, hop: 1 }, false), false, "别的触发照旧写库");
  assert.deepEqual(st.causeOf(s.pm, G1), { seq: 41, hop: 2 }, "库与叠层取 seq 大的");
  const c = new (await import("../src/ctx/store")).CtxStore(s.sql);
  await warmBridge({ ...s.t.core, ctx: { store: c } } as never, c);
  assert.deepEqual(c.causeOf(s.pm, G1), { seq: 41, hop: 2 }, "冷唤醒从 VPS 拉回");
  const tasks = await c.tasksOf(s.pm, Date.now(), async () => Date.now());
  assert.ok(tasks.rooms.includes(G1), "读防护的任务群照算");
  vps.st.down = true;
  s.log.length = 0;
  st.noteCause(s.pm, "1002", { seq: 50, hop: 1 }, true);
  await syncBridge(s.t.core as never, st);
  assert.equal(rows(s.log, "ctx_cause"), 1, "VPS 存不进照写库");
  assert.deepEqual({ ...st.causeOf(s.pm, "1002") }, { seq: 50, hop: 1 });
  vps.st.down = false;
  s.setOn(false);
  st.revoke(st.grant(s.pm)!.uid, s.pm);
  assert.equal(st.causeOf(s.pm, G1), null, "吊销后叠层里的一并删");
});
