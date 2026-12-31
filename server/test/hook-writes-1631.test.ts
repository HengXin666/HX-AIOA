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

// #1631: 回调 hook 一回合写多少行。回放真实签名回调 (@ 转发 → run.started → 两条逐条回复 → hxoad 回调 → final), 只计 hook 里的写;
// 语句行 (memSql 的 changes, 不含索引) 按线上 2026-12-25 计量的每条语句单价 (行写 / 执行行) 折成含索引的 CF 行, 满载 = 每回合行 × 41 回合/小时 × 24 (tools/cf-load.mjs 标定)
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

// 桥接转发是 onSaved 里 void 出去的, 网关收下才回填 mid; 等它回填, 不靠固定睡眠 (负载下 30ms 不够)
async function sentMid(ctx: CtxService, ms = 5000): Promise<string> {
  for (const end = Date.now() + ms; ; await new Promise((res) => setTimeout(res, 5))) {
    const mid = ctx.store.openTurns().find((r) => r.mid)?.mid;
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
    const input = messageInput({ text }) as EventInput;
    Object.assign(input, { channel: G1, mentions: [ctxMention(r.grant.id)] });
    await t.core.pipeline.fromInput(input, { source: { id: `user:${PEER}`, name: PEER, type: "user" }, by: PEER } as never, ROUTE_ROOM);
    return sentMid(ctx);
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


// 线上单价 (hxaioa ctx cf --prev, 2026-12-25 hook 入口): 每写 1 个语句行在 CF 记几行 (表行 + 索引行)
const PRICE: [RegExp, number][] = [
  [/^INSERT INTO ev /, 5.88], // 2489 / 423
  [/^DELETE FROM ev /, 1], // 删掉的行数即回合数 (docs/design/cf-load.md)
  [/^UPDATE ev SET body = \?, rev/, 2], // 186 / 93
  [/^UPDATE sqlite_sequence/, 1],
  [/^UPDATE ctx_bridge/, 2.1], // (326 + 182) / (148 + 91)
  [/^INSERT INTO ctx_bridge/, 4.5], // 27 / 6
];
const priceOf = (q: string) => PRICE.find(([re]) => re.test(q))?.[1] ?? 1;
const WRITE = /^\s*(?:insert(?:\s+or\s+\w+)?\s+into|replace\s+into|update|delete\s+from)\s+/i;
const TURNS_PER_HOUR = 41;
const HOURS = 24;

type Tally = { stmt: Record<string, number>; rows: number; cf: number };
function tap(sql: SqlStorage) {
  const raw = sql.exec.bind(sql);
  let cur: Tally | null = null;
  Object.assign(sql, {
    exec: (q: string, ...b: unknown[]) => {
      const r = raw(q, ...b);
      if (cur && WRITE.test(q)) {
        const n = /\breturning\b/i.test(q) ? r.toArray().length : r.rowsWritten;
        const k = q.replace(/\s+/g, " ").trim().slice(0, 48);
        cur.stmt[k] = (cur.stmt[k] ?? 0) + n;
        cur.rows += n;
        cur.cf += n * priceOf(q.trim());
      }
      return r;
    },
  });
  return async (f: () => Promise<unknown>): Promise<Tally> => {
    const t: Tally = { stmt: {}, rows: 0, cf: 0 };
    cur = t;
    try {
      await f();
    } finally {
      cur = null;
    }
    return t;
  };
}

const evIns = (t: Tally) => Object.entries(t.stmt).filter(([k]) => k.startsWith("INSERT INTO ev ")).reduce((a, [, n]) => a + n, 0);
const evDel = (t: Tally) => Object.entries(t.stmt).filter(([k]) => k.startsWith("DELETE FROM ev ")).reduce((a, [, n]) => a + n, 0);

test("一回合 hook 计行: 开张不插 ev, 首段只插一次不删, 落定照旧; 打印满载前后口径", async () => {
  const s = await setup();
  const meter = tap(s.t.sql);
  const mid = await s.say("@Hark 跑一遍单测");
  const steps: [string, Tally][] = [];
  steps.push(["run.started", await meter(() => s.hook({ type: "run.started", replyTo: mid }, "d0"))]);
  const open = s.cards();
  assert.equal(open.length, 1, "开张卡读得到 (群页)");
  assert.equal(open[0]!.data.card && (open[0]!.data.card as { state: string }).state, "going");
  s.gw.reply("r1", "第一段");
  steps.push(["首段", await meter(() => s.hook({ type: "message.completed", replyTo: mid, messageId: "r1", status: "done", final: false }, "d1"))]);
  const first = s.cards();
  assert.equal(first.length, 1, "首段后还是一张卡");
  assert.equal(first[0]!.id, open[0]!.id, "同一张卡 (id 不变)");
  assert.ok(first[0]!.seq > open[0]!.seq, "首段换新 seq (#1350 主人定)");
  s.gw.reply("r2", "第二段");
  steps.push(["逐条回复", await meter(() => s.hook({ type: "message.completed", replyTo: mid, messageId: "r2", status: "done", final: false }, "d2"))]);
  s.gw.reply("r3", "第三段");
  steps.push(["hxoad 回调", await meter(() => s.hook({ type: "message.completed", replyTo: mid, messageId: "r3", status: "done", final: false, via: "hxoad", messages: s.gw.messages }, "d3"))]);
  steps.push(["final", await meter(() => s.hook({ type: "message.completed", replyTo: mid, messageId: "r3", status: "done", final: true }, "d4"))]);
  steps.push(["落定", await meter(() => s.ctx.bridgeEnd(s.id, mid, "done"))]);
  const done = s.cards();
  assert.equal(done.length, 1);
  assert.equal((done[0]!.data.card as { state: string }).state, "done", "落定成完成");
  assert.equal(done[0]!.seq, first[0]!.seq, "落定原地写, seq 不变 (#1463)");
  const total = steps.reduce((a, [, t]) => ({ rows: a.rows + t.rows, cf: a.cf + t.cf, ins: a.ins + evIns(t), del: a.del + evDel(t) }), { rows: 0, cf: 0, ins: 0, del: 0 });
  const out = { steps: Object.fromEntries(steps.map(([k, t]) => [k, { rows: t.rows, cf: +t.cf.toFixed(1), stmt: t.stmt }])), total: { ...total, cf: +total.cf.toFixed(1) }, fullDay: Math.round(total.cf * TURNS_PER_HOUR * HOURS) };
  console.log(`#1631 hook 一回合: ${JSON.stringify(out)}`);
  assert.equal(evIns(steps[0]![1]), 0, "run.started 开张不插 ev");
  assert.equal(evIns(steps[1]![1]), 1, "首段插一次");
  assert.equal(evDel(steps[1]![1]), 0, "首段没有旧行可删");
  assert.equal(total.ins, 1, "一回合 hook 里 ev 只插首段一次 (人起的回合不回执, #1784)");
});

test("开张卡没正文就落定 (超时): 按预留 seq 插一行, 位置与开张时相同", async () => {
  const s = await setup();
  const mid = await s.say("@Hark 等很久");
  await s.hook({ type: "run.started", replyTo: mid }, "d0");
  const open = s.cards();
  assert.equal(open.length, 1);
  await s.ctx.bridgeEnd(s.id, mid, "error");
  const end = s.cards();
  assert.equal(end.length, 1);
  assert.equal(end[0]!.id, open[0]!.id);
  assert.equal(end[0]!.seq, open[0]!.seq, "位置不变");
  assert.equal((end[0]!.data.card as { state: string }).state, "error");
  assert.ok((end[0]!.rev ?? 0) > end[0]!.seq, "记 rev, 游标增量补得到");
  const since = await s.t.core.store.inChannelSince(G1, open[0]!.seq, 50);
  assert.ok(since.some((e) => e.id === open[0]!.id), "游标在开张卡之后的端也补到落定版");
});

test("开张卡只在内存时 DO 回收: 再开张与首段落库都是同一个卡 id", async () => {
  const sql = memSql();
  const post = async (t: ReturnType<typeof chatCore>, parts: { type: "markdown"; text: string }[]) => {
    const input = messageInput({ text: "卡" }) as EventInput;
    Object.assign(input, { channel: G1, dedupeKey: "turn:7", data: { ...(input as { data: object }).data, card: { v: 1, state: "going", parts, face: { title: "Hark", at: 1 } } } });
    return t.core.pipeline.fromInput(input, { source: { id: "ctx:g1", name: "Hark", type: "agent" } } as never, ROUTE_ROOM);
  };
  const a = chatCore([ISSUER], sql);
  await a.core.pipeline.fromInput(Object.assign(messageInput({ text: "@Hark 在吗" }) as EventInput, { channel: G1 }), { source: { id: `user:${ISSUER}`, name: ISSUER, type: "user" }, by: ISSUER } as never, ROUTE_ROOM);
  const open = await post(a, []);
  assert.equal(sql.exec("SELECT COUNT(*) AS n FROM ev WHERE dedupe = 'ctx:g1|turn:7'").one().n, 0, "开张卡不进 ev");
  const b = chatCore([ISSUER], sql);
  const first = await post(b, [{ type: "markdown", text: "第一段" }]);
  assert.equal(first.id, open.id, "回收后首段落库还是那张卡");
  assert.ok(first.seq > open.seq, "首段换新 seq");
  assert.equal((await b.core.store.byDedupe("ctx:g1|turn:7"))?.id, open.id);
});
