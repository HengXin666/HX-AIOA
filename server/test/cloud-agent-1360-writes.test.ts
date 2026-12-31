import assert from "node:assert/strict";
import { test } from "node:test";
import { ctxMention, type CtxGrantTarget, type EventInput, type Project } from "@hx-aioa/protocol";
import { messageInput } from "../src/api-events";
import type { BridgeWatch } from "../src/cloud-agent/bridge-watch";
import { WatchStore } from "../src/cloud-agent/watch";
import { CtxService } from "../src/ctx/service";
import { SenderStore } from "../src/senders";
import { OWNER_UID, chatCore } from "./chat-core";
import { memSql } from "./sql";
import { meterWrites } from "./write-meter";

// #1360: 回调去重与最近回调不落库, 桥接转发不记发送表; 同一投递投两次 (中间 DO 被回收) 只响一次, 状态不回退; 忙碌, 回复, 回收判定与改前一样
const subtle = crypto.subtle as SubtleCrypto & { timingSafeEqual?: (a: ArrayBufferView, b: ArrayBufferView) => boolean };
subtle.timingSafeEqual ??= (a, b) => Buffer.compare(Buffer.from(a.buffer, a.byteOffset, a.byteLength), Buffer.from(b.buffer, b.byteOffset, b.byteLength)) === 0;
const { CloudAgentService } = await import("../src/cloud-agent/service");
const webhook = await import("../src/cloud-agent/webhook");
const { SESSION_SEND_ASPECTS } = await import("../src/cloud-agent/session-send");
const { hmac } = await import("../src/auth");
const runs = await import("../src/cloud-agent/bridge-runs").catch(() => null);
const { replyCore } = await import("../src/ctx/dispatch");

const env = { TOKEN_SECRET: "s3cret" } as never;
const TABLE = "p_hengxin666_cloud_agent_gateway";
const SENT = "p_hengxin666_cloud_agent_sent";
const DELIVERY = "p_hengxin666_cloud_agent_delivery";
const BASE = "https://cloud.example.com";
const AIOA = "https://aioa.example.com";
const WS = "w:team";
const G1 = "1001";
const ISSUER = "u_in";
const PEER = "u_two";
const ROUTE_ROOM = { action: "push", channels: ["ws"], reason: "测试" } as const;
const proj: Project = { id: "j:a", workspace: WS, name: "j:a", access: "workspace", status: "active", createdBy: OWNER_UID, created: 1, ord: 0 };
type Msg = { id: string; role: string; text: string; createdAt: number };

/** 假网关: 回调登记, 发消息, 取会话; 记下发消息的次数。 */
function fakeGateway() {
  const messages: Msg[] = [];
  const hooks: Record<string, unknown>[] = [];
  let n = 0;
  const fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const u = new URL(String(input));
    const method = init?.method ?? "GET";
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    const k = `${method} ${u.pathname.replace("/api/v1", "")}`;
    if (k === "GET /health") return Response.json({ ok: true, version: "1.13.12" });
    if (k === "GET /webhooks") return Response.json({ ok: true, webhooks: hooks });
    if (k === "POST /webhooks") {
      const h = { id: "wh_1", url: body.url, events: body.events, secret: "hook_secret" };
      hooks.push(h);
      return Response.json({ ok: true, ...h });
    }
    if (k === "GET /workspace") return Response.json({ ok: true, workspace: { updatedAtMs: 1, groups: [], bots: [{ id: "a1", name: "Hark", activeAccountId: "acc" }], accounts: { acc: { id: "acc", handle: "a@x.com" } } } });
    if (k === "POST /accounts/acc/projects") return Response.json({ ok: true, project: { id: "p1", kind: "project" } });
    if (k === "POST /accounts/acc/watch") return Response.json({ ok: true, watching: true, projectId: "p1" });
    if (k === "POST /accounts/acc/projects/p1/messages") {
      const id = `m${++n}`;
      messages.push({ id, role: "user", text: body.text, createdAt: messages.length + 1 });
      return Response.json({ ok: true, accepted: true, messageId: id });
    }
    if (k === "GET /accounts/acc/projects/p1/messages") return Response.json({ ok: true, messages });
    return Response.json({ ok: false, error: { message: `没有 ${k}` } }, { status: 404 });
  };
  const reply = (id: string, text: string) => messages.push({ id, role: "assistant", text, createdAt: messages.length + 1 });
  return { fetch: fetch as typeof globalThis.fetch, messages, hooks, reply };
}

// 桥接转发是 onSaved 里 void 出去的, 网关收下才回填 mid; 等这一回合回填 (跳过之前回合的 mid), 不靠固定睡眠 (负载下 30ms 不够)
async function sentMid(ctx: CtxService, seen: Set<string>, ms = 5000): Promise<string> {
  for (const end = Date.now() + ms; ; await new Promise((res) => setTimeout(res, 5))) {
    const mid = ctx.store.openTurns().find((r) => r.mid && !seen.has(r.mid))?.mid;
    if (mid) return (await new Promise((res) => setTimeout(res, 0)), mid);
    if (Date.now() > end) throw new Error(`${ms}ms 内桥接转发没回填 mid`);
  }
}

async function setup() {
  webhook.resetDeliveries?.();
  runs?.resetBridgeRuns();
  const gw = fakeGateway();
  const t = chatCore([ISSUER, PEER]);
  const ctx = new CtxService(t.sql, null, () => t.core);
  const svc = new CloudAgentService(env, t.sql, TABLE, gw.fetch, SENT, DELIVERY, ISSUER);
  const id = (await svc.add({ name: "VPS", base: BASE, token: "tok" }, 1)).id;
  await svc.setNotify(id, true, AIOA, 1);
  const wstore = new WatchStore<BridgeWatch>();
  const pctx = { core: () => t.core, timers: { set: async () => undefined, clear: async () => undefined } };
  const hub = { ownerOf: () => ISSUER, of: () => svc, arm: async () => undefined, bridges: wstore, ctx: pctx };
  const send = { plugin: "hengxin666.cloud-agent", run: (x: never, next: () => Promise<unknown>) => SESSION_SEND_ASPECTS["agent.session.send"]!(hub as never, { point: "agent.session.send", input: x } as never, next as never, pctx as never) };
  const rings: unknown[] = [];
  Object.assign(t.core, { ctx, config: { settings: async () => ({}) }, l2a: { on: () => true, get: () => hub, aspects: (p: string) => (p === "agent.session.send" ? [send] : []) } });
  Object.assign(t.core.presence, { touch: () => undefined });
  Object.assign(t.core.pipeline, { senders: new SenderStore(t.sql), timers: { set: async () => undefined } });
  t.core.pipeline.onSaved = (ev) => ctx.onSaved(ev);
  t.projects.ensureWorkspace({ id: WS, name: "团队", createProject: "anyone", builtin: false, ord: 1 });
  for (const u of [ISSUER, PEER]) t.projects.joinWorkspace(WS, u, "member");
  t.projects.ensureProject(proj);
  t.projects.place(G1, "j:a", 0);
  const target: CtxGrantTarget = { gateway: id, agentId: "a1", accountId: "acc", projectId: "p1" };
  const r = await ctx.store.issue(ISSUER, { kind: "cloud-user", name: "Hark", product: "hark", scope: { kind: "room", channel: G1 }, perms: ["read"], mention: { mode: "all" }, ttlMs: 86_400_000 });
  ctx.store.update({ ...ctx.store.grant(r.grant.id)!, target });
  ctx.store.join(ctx.store.grant(r.grant.id)!);
  const grant = () => ctx.store.grant(r.grant.id)!;
  const say = async (text: string) => {
    const seen = new Set(ctx.store.openTurns().map((r) => r.mid).filter(Boolean));
    const input = messageInput({ text }) as EventInput;
    Object.assign(input, { channel: G1, mentions: [ctxMention(r.grant.id)] });
    await t.core.pipeline.fromInput(input, { source: { id: `user:${PEER}`, name: PEER, type: "user" }, by: PEER } as never, ROUTE_ROOM);
    return sentMid(ctx, seen);
  };
  const hook = async (body: Record<string, unknown>, delivery: string) => {
    const raw = JSON.stringify({ id: `evt_${delivery}`, createdAt: 1, botId: "a1", accountId: "acc", projectId: "p1", ...body });
    const ts = Math.floor(Date.now() / 1000);
    const sig = "sha256=" + (await hmac("hook_secret", `${ts}.${raw}`));
    const req = new Request(`${AIOA}/api/v1/cloud-agent/hook/${id}`, { method: "POST", headers: { "X-Webhook-Id": "wh_1", "X-Webhook-Timestamp": String(ts), "X-Webhook-Signature": sig, "X-Webhook-Delivery": delivery }, body: raw });
    return (await webhook.handleCloudAgentHook(t.core as never, req, id)).status;
  };
  const cards = () => t.store.groupBefore(G1, Number.MAX_SAFE_INTEGER, 50).filter((e) => e.source?.id === `ctx:${r.grant.id}` && e.kind === "event" && !!e.data.card);
  return { t, ctx, svc, id, gw, grant, say, hook, cards, rings };
}

const pick = (by: Record<string, number>, ...names: string[]) => Object.fromEntries(names.map((n) => [n, by[n] ?? 0]));

test("桥接一整回合 (转发 → run.started → 两条回复 → final): 发送表, 投递表, 接入表一行不写; 回合卡照常落定", async () => {
  const s = await setup();
  const w = meterWrites(s.t.sql);
  const mid = await s.say("@Hark 跑一遍单测");
  assert.equal(mid, "m1");
  assert.equal(await s.hook({ type: "run.started", replyTo: mid }, "d0"), 200);
  s.gw.reply("r1", "第一段");
  assert.equal(await s.hook({ type: "message.completed", replyTo: mid, messageId: "r1", status: "done", final: false }, "d1"), 200);
  s.gw.reply("r2", "第二段");
  assert.equal(await s.hook({ type: "message.completed", replyTo: mid, messageId: "r2", status: "done", final: false }, "d2"), 200);
  assert.equal(await s.hook({ type: "message.completed", replyTo: mid, messageId: "r2", status: "done", final: true }, "d3"), 200);
  const tables = pick(w.by, SENT, DELIVERY, TABLE);
  console.log(`#1360 桥接一回合计行 (语句行, 不含索引): ${JSON.stringify(tables)} 全部 ${JSON.stringify(w.by)}`);
  assert.deepEqual(tables, { [SENT]: 0, [DELIVERY]: 0, [TABLE]: 0 });
  assert.ok(s.cards().length >= 1, "回合卡照常开张");
});

test("同一投递投两次, 中间 DO 被回收 (内存清空): 桥接回合只开张一次, 状态不回退", async () => {
  const s = await setup();
  const mid = await s.say("@Hark 修一下");
  s.gw.reply("r1", "好了");
  const body = { type: "message.completed", replyTo: mid, messageId: "r1", status: "done", final: true };
  assert.equal(await s.hook(body, "d1"), 200);
  const after = s.ctx.store.bridgeByMid(s.id, mid)!.state;
  const n = s.cards().length;
  webhook.resetDeliveries?.();
  runs?.resetBridgeRuns();
  assert.equal(await s.hook(body, "d1"), 200);
  assert.equal(s.cards().length, n, "没有多出一张卡");
  assert.equal(s.ctx.store.bridgeByMid(s.id, mid)!.state, after, "状态不回退");
  // 已落定后又来一条同 replyTo 的 error (重投或乱序): 不回退成出错
  assert.equal(await s.hook({ ...body, status: "error", error: "x" }, "d9"), 200);
  assert.equal(s.ctx.store.bridgeByMid(s.id, mid)!.state, after);
});

test("忙碌与回复判定: 等首条回复时算在跑 (Agent 与账号), 回复后不算; 停止会话后不算; ctx.dispatch.reply 按 mid 找得到这一回合", async () => {
  const s = await setup();
  const mid = await s.say("@Hark 再跑一次");
  const busy = async () => (await runs!.bridgedRunning(s.t.core, ISSUER, s.id)).flatMap((r) => [r.agentId, r.accountId]);
  assert.deepEqual(await busy(), ["a1", "acc"], "首条回复前在跑");
  s.gw.reply("r1", "第一段");
  const out = await replyCore(s.t.core)({ grant: { ...s.grant(), perms: ["read", "dispatch"] }, messageId: mid } as never);
  assert.equal(out.status, "running");
  assert.equal(out.text, "第一段");
  await s.hook({ type: "message.completed", replyTo: mid, messageId: "r1", status: "done", final: false }, "d1");
  assert.deepEqual(await busy(), [], "首条回复后不算在跑 (同原来回调把发送记成 done)");
  assert.equal((await replyCore(s.t.core)({ grant: { ...s.grant(), perms: ["read", "dispatch"] }, messageId: mid } as never)).status, "done");
  assert.ok((await s.svc.list()).length === 1 && (await runs!.withBridged(s.t.core, s.svc, s.id)).some((r) => r.messageId === mid), "插件面板的发送记录列表照样列出桥接转发");
  await s.say("@Hark 第三次");
  assert.deepEqual(await busy(), ["a1", "acc"]);
  runs!.noteStopped(ISSUER, s.id, "acc", "p1", Date.now() + 1);
  assert.deepEqual(await busy(), [], "停止会话后不算在跑");
});

test("非桥接发送 (插件面板人手发): 同一投递投两次, 中间回收, 只响一次, 落定状态不回退; 投递表与接入表不写", async () => {
  webhook.resetDeliveries?.();
  const gw = fakeGateway();
  const sql = memSql();
  const svc = new CloudAgentService(env, sql, TABLE, gw.fetch, SENT, DELIVERY, ISSUER);
  const id = (await svc.add({ name: "VPS", base: BASE, token: "tok" }, 1)).id;
  await svc.setNotify(id, true, AIOA, 1);
  const sent = await svc.sendToProject(id, "acc", "p1", "在吗");
  gw.reply("r1", "在的");
  const posted: { live?: { silent?: boolean; ongoing?: boolean } }[] = [];
  const archived: string[] = [];
  const archiveAspect = { plugin: "hxoa", run: async (x: { text: string }) => (archived.push(x.text), { sent: 1 }) };
  const core = {
    chats: { chat: () => null, patchChat: () => undefined },
    pipeline: { fromInput: async (input: { data: { live?: object } }) => void posted.push(input.data) },
    users: { ownerId: () => ISSUER },
    store: { byDedupe: () => null },
    l2a: { on: () => true, get: () => ({ ownerOf: () => ISSUER, of: () => svc, arm: async () => undefined }), aspects: (p: string) => (p === "agent.reply.archive" ? [archiveAspect] : []) },
    sockets: { toUser: () => undefined },
    ctx: { store: { bridgeByMid: () => null, grant: () => null }, stream: { ask: () => undefined } },
  };
  const hook = async (body: Record<string, unknown>, delivery: string) => {
    const raw = JSON.stringify({ id: "evt", type: "message.completed", createdAt: 1, botId: "a1", accountId: "acc", projectId: "p1", ...body });
    const ts = Math.floor(Date.now() / 1000);
    const sig = "sha256=" + (await hmac("hook_secret", `${ts}.${raw}`));
    return (await webhook.handleCloudAgentHook(core as never, new Request(`${AIOA}/api/v1/cloud-agent/hook/${id}`, { method: "POST", headers: { "X-Webhook-Id": "wh_1", "X-Webhook-Timestamp": String(ts), "X-Webhook-Signature": sig, "X-Webhook-Delivery": delivery }, body: raw }), id)).status;
  };
  const w = meterWrites(sql);
  const body = { replyTo: sent.messageId, messageId: "r1", status: "done" };
  assert.equal(await hook(body, "d1"), 200);
  webhook.resetDeliveries?.();
  assert.equal(await hook(body, "d1"), 200);
  const rang = posted.filter((p) => p.live && p.live.ongoing === false && !p.live.silent);
  assert.equal(rang.length, 1, "只响一次 (重投的只静默补画)");
  assert.equal(archived.length, 1, "归档只发一次");
  assert.equal((await svc.sentOf(id, sent.messageId!))!.status, "done");
  assert.equal(await hook({ ...body, status: "error", error: "x", messageId: "r9" }, "d2"), 200);
  assert.equal((await svc.sentOf(id, sent.messageId!))!.status, "done", "落定后迟到的出错不回退");
  const tables = pick(w.by, SENT, DELIVERY, TABLE);
  console.log(`#1360 非桥接一次回调重投计行: ${JSON.stringify(tables)}`);
  assert.equal(tables[DELIVERY], 0);
  assert.equal(tables[TABLE], 0);
});
