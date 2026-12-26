import assert from "node:assert/strict";
import { test } from "node:test";
import { HXOA_PLUGIN, type CloudRun } from "@hx-aioa/protocol";
import { hmac } from "../src/auth";
import { CloudAgentHub } from "../src/cloud-agent/plugin";
import { KEEP_MS } from "../src/cloud-agent/run-hub";
import { handleCloudAgentHook, resetDeliveries } from "../src/cloud-agent/webhook";
import { HxoaHub } from "../src/hxoa/plugin";
import { RUNS_ASPECTS } from "../src/hxoa/run-store";
import { aspectHost } from "./hxoa-aspects";
import { memSql } from "./sql";
import { meterWrites } from "./write-meter";

// #1439: 回合派生态 (发送行, 完成, 归档) 交给账号在线的 hxoad 存 (切点 cloud-agent.runs.store), Hub 发送表只给没接 hxoad 的账号; 存量一次迁移
const subtle = crypto.subtle as SubtleCrypto & { timingSafeEqual?: (a: ArrayBufferView, b: ArrayBufferView) => boolean };
subtle.timingSafeEqual ??= (a, b) => Buffer.compare(Buffer.from(a.buffer, a.byteOffset, a.byteLength), Buffer.from(b.buffer, b.byteOffset, b.byteLength)) === 0;

const env = { TOKEN_SECRET: "s3cret" } as never;
const UID = "u1";
const T = { gateway: "t_gateway", sent: "t_sent", delivery: "t_delivery" };
const BASE = "https://cloud.example.com";
const AIOA = "https://aioa.example.com";
const HXOA = "https://vps.example.com";
const ADMIN = "hxadm_test";
const NOW = Date.parse("2026-12-25T08:00:00Z");
const HOUR = 3_600_000;
type Rec = { key: string; at: number; value: Record<string, unknown> };

/** 假网关 (同 cloud-agent-1360-writes): 回调登记, 往会话发消息, 取会话。 */
function fakeGateway() {
  const messages: { id: string; role: string; text: string; createdAt: number }[] = [];
  const hooks: Record<string, unknown>[] = [];
  let n = 0;
  const fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const k = `${init?.method ?? "GET"} ${new URL(String(input)).pathname.replace("/api/v1", "")}`;
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    if (k === "GET /health") return Response.json({ ok: true, version: "1.13.12" });
    if (k === "GET /webhooks") return Response.json({ ok: true, webhooks: hooks });
    if (k === "POST /webhooks") return hooks.push({ id: "wh_1", url: body.url, events: body.events, secret: "hook_secret" }), Response.json({ ok: true, ...hooks[0]! });
    if (k === "GET /workspace") return Response.json({ ok: true, workspace: { updatedAtMs: 1, groups: [], bots: [{ id: "a1", name: "Hark", activeAccountId: "acc" }], accounts: { acc: { id: "acc" } } } });
    if (k === "POST /accounts/acc/projects/p1/messages") {
      const id = `m${++n}`;
      messages.push({ id, role: "user", text: body.text, createdAt: messages.length + 1 });
      return Response.json({ ok: true, accepted: true, messageId: id });
    }
    if (k === "GET /accounts/acc/projects/p1/messages") return Response.json({ ok: true, messages });
    return Response.json({ ok: false, error: { message: `没有 ${k}` } }, { status: 404 });
  };
  const reply = (id: string, text: string) => messages.push({ id, role: "assistant", text, createdAt: messages.length + 1 });
  return { fetch: fetch as typeof globalThis.fetch, reply };
}

/** 假 hxoad: 按契约 (contract.md) 实现 /v1/admin/pstore/{ns} 的 PUT / GET / DELETE, 记在内存; failBulk 时多于一条的 PUT 回 500。 */
function fakeHxoad() {
  const f = { store: new Map<string, Rec>(), puts: 0, failBulk: false, ttl: 0 };
  const net = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const u = new URL(String(input));
    if (new Headers(init?.headers).get("Authorization") !== `Bearer ${ADMIN}`) return Response.json({ error: "unauthorized" }, { status: 401 });
    const method = init?.method ?? "GET";
    const path = u.pathname.replace("/v1/admin", "");
    if (path === "/hello") return Response.json({ ok: true, server: "hxoad/2.20.0", admin: "aioa", public_url: HXOA });
    if (path !== "/pstore/cloud-agent.runs") return Response.json({ error: "not found" }, { status: 404 });
    const p = u.searchParams;
    if (method === "PUT") {
      const b = JSON.parse(String(init?.body)) as { records: Rec[]; ttl_s?: number };
      if (f.failBulk && b.records.length > 1) return Response.json({ error: "坏了" }, { status: 500 });
      f.puts++;
      f.ttl = b.ttl_s ?? 0;
      for (const r of b.records) f.store.set(r.key, structuredClone(r));
      return Response.json({ ok: true, n: b.records.length });
    }
    if (method === "GET" && p.has("key")) {
      const r = f.store.get(p.get("key")!);
      return r ? Response.json({ record: r }) : Response.json({ error: "not found" }, { status: 404 });
    }
    if (method === "GET") {
      const since = Number(p.get("since") ?? 0), prefix = p.get("prefix") ?? "", limit = Number(p.get("limit") ?? 200);
      const records = [...f.store.values()].filter((r) => r.at >= since && r.key.startsWith(prefix)).sort((a, b) => b.at - a.at || (a.key < b.key ? -1 : 1)).slice(0, limit);
      return Response.json({ records });
    }
    if (method === "DELETE") {
      const prefix = p.get("prefix") ?? "";
      if (!prefix && !p.get("key")) return Response.json({ error: "prefix or key" }, { status: 400 });
      let n = 0;
      for (const k of [...f.store.keys()]) if (prefix ? k.startsWith(prefix) : k === p.get("key")) n += +f.store.delete(k);
      return Response.json({ ok: true, n });
    }
    return Response.json({ error: "bad method" }, { status: 400 });
  };
  return { f, net: net as typeof fetch };
}

async function at<R>(now: number, fn: () => Promise<R>): Promise<R> {
  const real = Date.now;
  Date.now = () => now;
  try {
    return await fn();
  } finally {
    Date.now = real;
  }
}

/** 一个 Hub (可沿用上一个的库与 hxoad, 相当于 DO 回收后的新实例): 云 Agent 插件 + hxoa 插件 (切面 cloud-agent.runs.store); online 控制 hxoad 推送开着且在线。 */
async function instance(opt: { sql?: SqlStorage; hx?: ReturnType<typeof fakeHxoad>; gw?: ReturnType<typeof fakeGateway>; online: boolean }) {
  const sql = opt.sql ?? memSql();
  const hx = opt.hx ?? fakeHxoad();
  const gw = opt.gw ?? fakeGateway();
  const state = { online: opt.online, presence: undefined as string | undefined };
  const posted: unknown[] = [];
  const archived: string[] = [];
  const core: Record<string, unknown> = {
    chats: { chat: () => null, patchChat: () => undefined },
    pipeline: { fromInput: async (input: { data: unknown }) => void posted.push(input.data) },
    users: { ownerId: () => UID, get: (u: string) => (u === UID ? { id: UID } : null) },
    store: { byDedupe: () => null },
    sockets: { toUser: () => undefined, onGone: [] },
    ctx: { store: { bridgeByMid: () => null, grant: () => null }, stream: { ask: () => undefined } },
  };
  const pctx = { core: () => core, timers: { set: async () => undefined, clear: async () => undefined } };
  const hxHub = new HxoaHub(env, sql, UID, hx.net, pctx as never);
  if (!hxHub.of(UID).bases().length) await hxHub.of(UID).add({ name: "VPS", base: HXOA, token: ADMIN });
  Object.assign(hxHub.push, { get: (id: string) => ({ conn: id, u: UID, state: state.online ? "on" : "off" }) });
  Object.assign(hxHub.live, { presence: () => state.presence ?? (state.online ? "online" : "offline") });
  const cloud = new CloudAgentHub(env, sql, T, gw.fetch, UID, pctx as never);
  const host = aspectHost(() => core as never, [{ id: HXOA_PLUGIN, svc: hxHub, aspects: RUNS_ASPECTS }]);
  const archiveAspect = { plugin: "hxoa", run: async (x: { text: string }) => (archived.push(x.text), { sent: 1 }) };
  core.l2a = { on: () => true, get: () => cloud, aspects: (p: string) => (p === "agent.reply.archive" ? [archiveAspect] : host.aspects(p as never)) };
  const svc = cloud.of(UID);
  return { sql, hx, gw, state, cloud, svc, posted, archived };
}

type Inst = Awaited<ReturnType<typeof instance>>;

/** 网关签名回调 (真入口: 验签, 去重, 对上发送, 落定, 归档)。 */
async function hook(x: Inst, gateway: string, body: Record<string, unknown>, delivery: string): Promise<number> {
  const raw = JSON.stringify({ id: `evt_${delivery}`, type: "message.completed", createdAt: 1, botId: "a1", accountId: "acc", projectId: "p1", ...body });
  const ts = Math.floor(Date.now() / 1000);
  const headers = { "X-Webhook-Id": "wh_1", "X-Webhook-Timestamp": String(ts), "X-Webhook-Signature": `sha256=${await hmac("hook_secret", `${ts}.${raw}`)}`, "X-Webhook-Delivery": delivery };
  return (await handleCloudAgentHook(x.cloud.ctx!.core() as never, new Request(`${AIOA}/api/v1/cloud-agent/hook/${gateway}`, { method: "POST", headers, body: raw }), gateway)).status;
}

/** 整条路径: 发送 → 回调落定 (连同归档) → 同一投递重投 → 最近 24 小时列表 → 每天的清理; 返回列表与发送表 / 投递表的行写。 */
async function path(online: boolean) {
  resetDeliveries();
  const x = await instance({ online });
  const id = (await x.svc.add({ name: "网关", base: BASE, token: "tok" }, 1)).id;
  await x.svc.setNotify(id, true, AIOA, 1);
  const w = meterWrites(x.sql);
  return at(NOW, async () => {
    const sent = await x.svc.sendToProject(id, "acc", "p1", "跑个任务");
    x.gw.reply("r1", "跑完了");
    assert.equal(await hook(x, id, { replyTo: sent.messageId, messageId: "r1", status: "done" }, "d1"), 200);
    resetDeliveries();
    assert.equal(await hook(x, id, { replyTo: sent.messageId, messageId: "r1", status: "done" }, "d1"), 200);
    const runs: CloudRun[] = await x.svc.runs(id);
    x.cloud.prune(NOW + 60_000);
    await x.svc.store.flush();
    const rows = (w.by[T.sent] ?? 0) + (w.by[T.delivery] ?? 0);
    return { x, id, mid: sent.messageId!, runs, rows };
  });
}

test("账号有在线 hxoad: 发送 → 回调落定 → 归档 → 列表 → 每天清理, Hub 发送表 / 投递表写 0 行; 列表与没接 hxoad 时逐字段一样", async () => {
  const before = await path(false);
  const after = await path(true);
  console.log(`#1439 一回合 Hub 发送表+投递表行写: 没接 hxoad ${before.rows}, hxoad 在线 ${after.rows}`);
  assert.ok(before.rows > 0, "没接 hxoad 照旧写 Hub 发送表");
  assert.equal(after.rows, 0, "hxoad 在线时 Hub 一行不写");
  assert.deepEqual(after.runs, before.runs);
  assert.equal(after.runs.length, 1);
  assert.equal(after.runs[0]!.status, "done");
  assert.equal(after.x.archived.length, 1, "重投的回调不再归档");
  assert.equal(before.x.archived.length, 1);
  // 数据在假 hxoad 里: 键 uid/接入/消息, 值是整行 (落定与归档记号都在), ttl 一周
  const rec = after.x.hx.f.store.get(`${UID}/${after.id}/${after.mid}`)!;
  assert.equal(rec.at, NOW);
  assert.deepEqual([rec.value.status, rec.value.archived, rec.value.text], ["done", "r1", "跑个任务"]);
  assert.equal(after.x.hx.f.ttl, KEEP_MS / 1000);
  assert.equal(after.x.sql.exec<{ n: number }>(`SELECT COUNT(*) AS n FROM ${T.sent}`).one().n, 0);
});

test("没有 hxoad (切面在, 推送没开): 走 Hub 发送表, 一行一条, 状态与归档记号与改前同口径", async () => {
  const { x, id, mid, runs } = await path(false);
  assert.equal(x.hx.f.puts, 0);
  const row = x.sql.exec<Record<string, unknown>>(`SELECT gateway, message_id, agent_id, account_id, project_id, text, at, status, done_at, error, reply_id, archived FROM ${T.sent}`).toArray();
  assert.equal(row.length, 1);
  assert.deepEqual({ ...row[0] }, { gateway: id, message_id: mid, agent_id: "", account_id: "acc", project_id: "p1", text: "跑个任务", at: NOW, status: "done", done_at: NOW, error: null, reply_id: runs[0]!.replyId ?? null, archived: "r1" });
  assert.deepEqual(runs, [{ messageId: mid, accountId: "acc", projectId: "p1", text: "跑个任务", at: NOW, status: "done", doneAt: NOW, ...(runs[0]!.replyId ? { replyId: runs[0]!.replyId } : {}) }]);
});

/** 先在 hxoad 离线时留下存量: 8 天前一条, 近两小时两条。 */
async function seeded() {
  const x = await instance({ online: false });
  const id = (await x.svc.add({ name: "网关", base: BASE, token: "tok" }, 1)).id;
  x.svc.recordSent(id, { messageId: "old", text: "八天前" }, NOW - 8 * 24 * HOUR);
  x.svc.recordSent(id, { messageId: "r_a", accountId: "acc", projectId: "p1", text: "一小时前" }, NOW - HOUR);
  x.svc.recordSent(id, { messageId: "r_b", text: "两小时前" }, NOW - 2 * HOUR);
  await x.svc.finishRun(id, "r_b", "done", undefined, "rep_b", NOW - HOUR);
  await x.svc.store.flush();
  const hub = () => x.sql.exec<{ message_id: string }>(`SELECT message_id FROM ${T.sent} ORDER BY message_id`).toArray().map((r) => r.message_id);
  assert.deepEqual(hub(), ["old", "r_a", "r_b"]);
  return { ...x, id, hub };
}

test("存量迁移: hxoad 第一次存成功时把近一周的搬过去并删掉 Hub 行, 一周前的留给每天清理; 搬失败不删, 下次再搬", async () => {
  const x = await seeded();
  x.state.online = true;
  x.hx.f.failBulk = true;
  x.svc.recordSent(x.id, { messageId: "new1", text: "新的" }, NOW);
  await x.svc.store.flush();
  assert.deepEqual(x.hub(), ["old", "r_a", "r_b"], "整批没搬成: 一行不删");
  assert.deepEqual([...x.hx.f.store.keys()], [`${UID}/${x.id}/new1`]);
  // 迁移中途读照样从 Hub 表读到
  assert.equal((await x.svc.runs(x.id, NOW)).length, 3);
  x.hx.f.failBulk = false;
  x.svc.recordSent(x.id, { messageId: "new2", text: "又一条" }, NOW + 1);
  await x.svc.store.flush();
  assert.deepEqual(x.hub(), ["old"], "近一周的搬走后删掉, 一周前的不搬");
  assert.deepEqual([...x.hx.f.store.keys()].sort(), ["new1", "new2", "r_a", "r_b"].map((m) => `${UID}/${x.id}/${m}`));
  assert.deepEqual(x.hx.f.store.get(`${UID}/${x.id}/r_b`)!.value, { gateway: x.id, messageId: "r_b", agentId: "", text: "两小时前", at: NOW - 2 * HOUR, status: "done", doneAt: NOW - HOUR, replyId: "rep_b" });
  // 每天的清理删掉一周前的那条
  assert.equal(x.cloud.prune(NOW), 1);
  assert.deepEqual(x.hub(), []);
});

test("迁移后 DO 回收 (新实例, 内存是空的): 回调仍按 hxoad 对上发出的那条, 列表照旧; 停用清除连 hxoad 一并删", async () => {
  const x = await seeded();
  x.state.online = true;
  x.svc.recordSent(x.id, { messageId: "new1", text: "新的" }, NOW);
  await x.svc.store.flush();
  assert.deepEqual(x.hub(), ["old"]);
  const y = await instance({ sql: x.sql, hx: x.hx, gw: x.gw, online: true });
  const row = await y.svc.sentOf(x.id, "r_a");
  assert.deepEqual(row, { gateway: x.id, messageId: "r_a", agentId: "", accountId: "acc", projectId: "p1", text: "一小时前", at: NOW - HOUR, status: "running" });
  assert.deepEqual((await y.svc.runs(x.id, NOW)).map((r) => [r.messageId, r.status]), [["new1", "running"], ["r_a", "timeout"], ["r_b", "done"]]);
  // hxoad 离线时新实例读不到已迁走的 (只剩 Hub 表), 不报错
  const z = await instance({ sql: x.sql, hx: x.hx, gw: x.gw, online: false });
  assert.equal(await z.svc.sentOf(x.id, "r_a"), undefined);
  assert.ok((await y.svc.purge()) >= 1);
  assert.equal(x.hx.f.store.size, 0, "停用清除连 hxoad 上的一并删");
});

/** 数切点 cloud-agent.runs.store 被调了几次 (包在账号的 runsVia 外面)。 */
function countVia(x: Inst): { n: number } {
  const c = { n: 0 };
  const inner = x.svc.runsVia!;
  x.svc.runsVia = (q) => (c.n++, inner(q));
  return c;
}

test("半小时定时补迁: hxoad 在线时不发送也把近一周的搬过去并删 Hub 行; 搬完再跑不碰后端", async () => {
  const x = await seeded();
  x.state.online = true;
  const via = countVia(x);
  await x.cloud.settle(NOW);
  assert.deepEqual(x.hub(), ["old"], "近一周的搬走后删掉, 一周前的留给每天清理");
  assert.deepEqual([...x.hx.f.store.keys()].sort(), ["r_a", "r_b"].map((m) => `${UID}/${x.id}/${m}`));
  assert.equal(x.hx.f.store.get(`${UID}/${x.id}/r_b`)!.value.status, "done");
  assert.ok(via.n > 0);
  const n = via.n, puts = x.hx.f.puts;
  await x.cloud.settle(NOW + 1);
  assert.equal(via.n, n, "已搬完: 第二次一次后端都不调");
  assert.equal(x.hx.f.puts, puts);
});

test("半小时定时补迁: 只有 Hub 表 (hxoad 没开) 时不搬不删", async () => {
  const x = await seeded();
  await x.cloud.settle(NOW);
  assert.deepEqual(x.hub(), ["old", "r_a", "r_b"]);
  assert.equal(x.hx.f.puts, 0);
  assert.equal(x.hx.f.store.size, 0);
});

test("半小时定时补迁: cron 唤醒的新实例还没收到心跳 (presence unknown) 也探 hxoad 并搬 (#1456)", async () => {
  const x = await seeded();
  x.state.online = true;
  x.state.presence = "unknown";
  await x.cloud.settle(NOW);
  assert.deepEqual(x.hub(), ["old"], "近一周的搬走");
  assert.ok(x.hx.f.puts > 0);
});

test("半小时定时补迁: 新实例 (内存里不知道搬过) 而 Hub 表近一周已空, 探一行就走, 不问后端 (#1472)", async () => {
  const x = await seeded();
  x.state.online = true;
  x.sql.exec(`DELETE FROM ${T.sent} WHERE message_id != 'old'`);
  const via = countVia(x);
  await x.cloud.settle(NOW);
  assert.equal(via.n, 0, "Hub 表没有近一周的行: 一次后端都不调");
  assert.equal(x.hx.f.puts, 0);
  assert.deepEqual(x.hub(), ["old"]);
});

/** 发一条, 回调落定 (final 可选), 再到 1 分钟后的跟进闹钟; 返回跟进那次取了几次会话。 */
async function followAfter(final?: boolean): Promise<number> {
  resetDeliveries();
  const gw = fakeGateway();
  let gets = 0;
  const counted = { ...gw, fetch: (async (i: RequestInfo | URL, init?: RequestInit) => ((init?.method ?? "GET") === "GET" && new URL(String(i)).pathname.endsWith("/messages") && gets++, gw.fetch(i, init))) as typeof fetch };
  const x = await instance({ online: false, gw: counted });
  const id = (await x.svc.add({ name: "网关", base: BASE, token: "tok" }, 1)).id;
  await x.svc.setNotify(id, true, AIOA, 1);
  await at(NOW, async () => {
    const sent = await x.svc.sendToProject(id, "acc", "p1", "跑个任务");
    gw.reply("r1", "跑完了");
    assert.equal(await hook(x, id, { replyTo: sent.messageId, messageId: "r1", status: "done", ...(final === undefined ? {} : { final }) }, "d1"), 200);
  });
  gets = 0;
  await at(NOW + 60_000, () => x.cloud.fire(NOW + 60_000));
  return gets;
}

test("逐条回调的网关 (回调带 final): 落定后跟进闹钟不再取会话, 后续回复靠回调 (#1676); 不带 final 的旧网关照旧每分钟取", async () => {
  assert.equal(await followAfter(false), 0, "final:false 后续会回调, 不取");
  assert.equal(await followAfter(true), 0, "final:true 已收尾, 不取");
  assert.ok((await followAfter()) > 0, "旧网关照旧取会话接后续回复");
});

test("逐条回调的落定标记随回合行落后端: DO 回收后的新实例也不再每分钟取会话, 没挂起回合不排跟进闹钟 (#1700)", async () => {
  for (const online of [false, true]) {
    resetDeliveries();
    const gw = fakeGateway();
    let gets = 0;
    const counted = { ...gw, fetch: (async (i: RequestInfo | URL, init?: RequestInit) => ((init?.method ?? "GET") === "GET" && new URL(String(i)).pathname.endsWith("/messages") && gets++, gw.fetch(i, init))) as typeof fetch };
    const x = await instance({ online, gw: counted });
    const id = (await x.svc.add({ name: "网关", base: BASE, token: "tok" }, 1)).id;
    await x.svc.setNotify(id, true, AIOA, 1);
    const armed: string[] = [];
    const watchTimers = (y: Inst) => Object.assign((y.cloud as unknown as { ctx: { timers: object } }).ctx.timers, { set: async (n: string) => void armed.push(n) });
    watchTimers(x);
    let mid = "";
    await at(NOW, async () => {
      mid = (await x.svc.sendToProject(id, "acc", "p1", "跑个任务")).messageId;
      gw.reply("r1", "跑完了");
      assert.equal(await hook(x, id, { replyTo: mid, messageId: "r1", status: "done", final: false }, "d1"), 200);
    });
    assert.deepEqual(armed, [], `${online ? "hxoad" : "Hub 表"}: 逐条回调已落定, 回调后不再排跟进`);
    await at(NOW, () => x.svc.store.flush());
    // DO 回收: 新实例沿用同一个库与 hxoad, 内存里什么都没有
    const y = await instance({ sql: x.sql, hx: x.hx, gw: counted, online });
    watchTimers(y);
    gets = 0;
    await at(NOW + 60_000, () => y.cloud.resume(NOW + 60_000));
    await at(NOW + 60_000, () => y.cloud.fire(NOW + 60_000));
    assert.equal(gets, 0, `${online ? "hxoad" : "Hub 表"}: 回收后也不取会话`);
    assert.deepEqual(armed, [], "没挂起回合: 不设下一次");
    assert.equal((await y.svc.sentOf(id, mid))?.pushed, NOW);
  }
});
