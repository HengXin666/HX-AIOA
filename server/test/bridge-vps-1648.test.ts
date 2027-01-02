import assert from "node:assert/strict";
import { after, test } from "node:test";
import { ctxMention, type CloudMessage, type CtxGrantTarget, type EventInput, type Project } from "@hx-aioa/protocol";
import { messageInput } from "../src/api-events";
import { TIMER_BRIDGE, bridgeSeed, fireBridge, preWatchBridge, type BridgeWatch } from "../src/cloud-agent/bridge-watch";
import { normalizeMessage } from "../src/cloud-agent/render";
import { WatchStore } from "../src/cloud-agent/watch";
import { bridge as bridgeHook } from "../src/cloud-agent/webhook";
import { CtxService } from "../src/ctx/service";
import { FileStore } from "../src/files/store";
import { SenderStore } from "../src/senders";
import { Timers } from "../src/timers";
import { OWNER_UID, chatCore } from "./chat-core";
import { memSql } from "./sql";
import { ApiFail } from "../src/http";
import { bridgeUnsure, syncBridge, warmBridge } from "../src/ctx/bridge-sync";
import type { VpsStoreReq } from "../src/feed-store";
import { meterWrites } from "./write-meter";
import { NS_BRIDGE } from "../src/ctx/bridge-vps";
import { forwarded } from "./bridge-wait";

// #1648 (#22729 第二步): 桥接回合的 watching / replied 记叠层 + VPS pstore, hook 入口不写 ctx_bridge; VPS 不通照改前写库; 换实例从 VPS 拉回
const WS = "w:team", G1 = "1001", ISSUER = "u_in", PEER = "u_two";
const BASE = "https://cloud.test";
const TARGET: CtxGrantTarget = { gateway: "gw", agentId: "a1", accountId: "acc", projectId: "p1" };
const proj: Project = { id: "j:a", workspace: WS, name: "j:a", access: "workspace", status: "active", createdBy: OWNER_UID, created: 1, ord: 0 };

function doStorage() {
  let alarm: number | null = null;
  const n = { kv: 0, setAlarm: 0 };
  const kv = new Map<string, unknown>();
  const storage = {
    get: async (k: string) => structuredClone(kv.get(k)),
    put: async (k: string, v: unknown) => void (n.kv++, kv.set(k, structuredClone(v))),
    delete: async (k: string) => void (n.kv++, kv.delete(k)),
    getAlarm: async () => alarm,
    setAlarm: async (t: number) => void (n.setAlarm++, (alarm = t)),
    deleteAlarm: async () => void (alarm = null),
  } as unknown as DurableObjectStorage;
  return { storage, n, alarm: () => alarm, fired: () => void (alarm = null) };
}

// 整个模拟用一只假钟 (当场处理的 drain 在 setTimeout 里跑, 也读这只钟)
const clock = { t: 1_800_000_000_000 };
async function at<T>(now: number, fn: () => Promise<T>): Promise<T> {
  clock.t = now;
  return fn();
}

// 假的主人 VPS pstore (切点 store.vps.call 上一层): down 时抛 503 同 hxoa 插件
// recs 只装桥接命名空间 (NS_BRIDGE); 别的命名空间 (如交接观测 aioa.handoff_obs, #2420) 同真插件一样各存各的, 放 other
type Recs = Map<string, { value: unknown; rev: number }>;
type Pstore = { recs: Recs; other: Map<string, Recs>; rev: number; down: boolean; calls: number };
const pstore = (): Pstore => ({ recs: new Map(), other: new Map(), rev: 0, down: false, calls: 0 });
function vpsAspect(p: Pstore) {
  return {
    plugin: "hxoa",
    run: async (x: { ns: string; req: VpsStoreReq }) => {
      p.calls++;
      if (p.down) throw new ApiFail(503, "vps_store", "VPS 存储连不上");
      const r = x.req;
      const recs = x.ns === NS_BRIDGE ? p.recs : (p.other.get(x.ns) ?? p.other.set(x.ns, new Map()).get(x.ns)!);
      if (r.op === "put") return void r.records.forEach((c) => recs.set(c.key, { value: structuredClone(c.value), rev: ++p.rev })) ?? {};
      if (r.op === "delete") return { n: Number(recs.delete(r.seg)) };
      if (r.op === "get") return { records: r.keys.flatMap((k) => (recs.has(k) ? [{ key: k, ...recs.get(k)! }] : [])) };
      const all = [...recs].map(([key, v]) => ({ key, ...v })).filter((v) => v.rev > r.since).sort((a, b) => a.rev - b.rev);
      return { records: all.slice(0, r.limit), more: all.length > r.limit };
    },
  };
}

type Env = { sql: SqlStorage; storage: ReturnType<typeof doStorage>; msgs: CloudMessage[]; vps: Pstore };

function instance(env: Env, push: boolean, kick: boolean) {
  const t = chatCore([ISSUER, PEER], env.sql);
  const ctx = new CtxService(t.sql, null, () => t.core);
  const files = new FileStore(t.sql, { put: async (_id: string, b: Uint8Array) => ({ size: b.byteLength }) } as never, undefined);
  let n = 0;
  const gateway = { plugin: "test", run: async (x: { projectId?: string }) => ({ accountId: "acc", projectId: x.projectId, messageId: `m${++n}` }) };
  const store_ = vpsAspect(env.vps);
  Object.assign(t.core, { ctx, files, config: { settings: async () => ({}) }, l2a: { aspects: (p: string) => (p === "agent.session.send" ? [gateway] : p === "store.vps.call" ? [store_] : []) } });
  Object.assign(t.core.presence, { touch: () => undefined });
  Object.assign(t.core.pipeline, { senders: new SenderStore(t.sql), timers: { set: async () => undefined }, files });
  t.core.pipeline.onSaved = (ev) => ctx.onSaved(ev);
  const timers = new Timers(env.storage.storage);
  timers.declareSoft([TIMER_BRIDGE]);
  const store = new WatchStore<BridgeWatch>(() => bridgeSeed(ctx.store.openTurns(), () => ({ uid: ISSUER, agentId: "a1", accountId: "acc", projectId: "p1", ...(push ? { push: true } : {}) })));
  const pctx = { core: () => t.core, timers } as never;
  const svc = { uid: ISSUER, messages: async () => env.msgs, direct: async () => ({ base: BASE, token: "tk" }), fetch: async () => new Response("x"), hookSecrets: async () => null };
  if (kick) timers.run = (name) => (name === TIMER_BRIDGE ? fireBridge(() => svc as never, store, pctx, Date.now()) : Promise.resolve());
  const alarm = async () => {
    const now = env.storage.alarm()!;
    env.storage.fired();
    await at(now, () => timers.drain(now, async (name) => (name === TIMER_BRIDGE ? fireBridge(() => svc as never, store, pctx, now) : undefined)));
    return now;
  };
  const settle = () => new Promise((res) => setTimeout(res, 15));
  const hook = async (now: number, mid: string, final?: boolean) => {
    await hookNow(now, mid, final);
    await settle();
    // 闹钟设到了现在 (改前叫醒盯梢的办法): 真 DO 里它马上响
    if (env.storage.alarm() !== null && env.storage.alarm()! <= now) await alarm();
  };
  const hookNow = (now: number, mid: string, final?: boolean) =>
    at(now, () => bridgeHook(svc as never, { bridges: store, ctx: pctx } as never, t.core as never, "gw", { type: "message.completed", replyTo: mid, botId: "a1", status: "done", ...(final === undefined ? {} : { final }) }, { messageId: mid, agentId: "a1", accountId: "acc", projectId: "p1", text: "转发" }));
  return { ...t, ctx, store, pctx, alarm, hook };
}

const add = (env: Env, id: string, role: "user" | "assistant", raw: Record<string, unknown>) => env.msgs.push(normalizeMessage({ id, role, createdAt: env.msgs.length + 1, ...raw }, { gateway: "gw", base: BASE, accountId: "acc" }));


type Kind = "final1" | "push3" | "poll";
async function setupRoom(env: Env) {
  const a = instance(env, true, true);
  await warmBridge(a.core as never, a.ctx.store);
  a.projects.ensureWorkspace({ id: WS, name: "团队", createProject: "anyone", builtin: false, ord: 1 });
  for (const u of [ISSUER, PEER]) a.projects.joinWorkspace(WS, u, "member");
  a.projects.ensureProject(proj);
  a.projects.place(G1, "j:a", 0);
  const r = await a.ctx.store.issue(ISSUER, { kind: "cloud-user", name: "Hark", product: "hark", scope: { kind: "room", channel: G1 }, perms: ["read"], mention: { mode: "all" }, ttlMs: 86_400_000 });
  a.ctx.store.update({ ...a.ctx.store.grant(r.grant.id)!, target: TARGET });
  a.ctx.store.join(a.ctx.store.grant(r.grant.id)!);
  return { a, gid: r.grant.id };
}

// 一个回合: @ → 转发 → 回调 (到 stop 为止) ; 返回本回合 hook 与闹钟里的 ctx_bridge 写
async function turn(env: Env, a: ReturnType<typeof instance>, gid: string, i: number, kind: Kind, T: number, stop?: "watching") {
  const input = messageInput({ text: `@Hark 第 ${i} 件` }) as EventInput;
  Object.assign(input, { channel: G1, mentions: [ctxMention(gid)] });
  const ev = await at(T, () => a.core.pipeline.fromInput(input, { source: { id: `user:${PEER}`, name: PEER, type: "user" }, by: PEER } as never, { action: "push", channels: ["ws"], reason: "测试" } as never));
  await forwarded(a.ctx, gid, ev.seq);
  const mid = `m${i}`;
  await at(T + 50, () => preWatchBridge(a.store, a.pctx, { uid: ISSUER, gateway: "gw", mid, agentId: "a1", accountId: "acc", projectId: "p1" }));
  add(env, mid, "user", { text: "转发" });
  const w = meterWrites(env.sql);
  add(env, `${mid}r1`, "assistant", { text: "一" });
  if (kind === "final1") await a.hook(T + 1000, mid, true);
  else if (kind === "push3") {
    await a.hook(T + 1000, mid, false);
    add(env, `${mid}r2`, "assistant", { text: "二" });
    await a.hook(T + 2000, mid, false);
    if (stop) return { mid, bridge: w.by.ctx_bridge ?? 0 };
    add(env, `${mid}r3`, "assistant", { text: "三" });
    await a.hook(T + 3000, mid, true);
    if (env.storage.alarm() && a.ctx.store.bridgeByMid("gw", mid)?.state !== "replied") await a.alarm();
  } else {
    await a.hook(T + 1000, mid);
    add(env, `${mid}r2`, "assistant", { text: "二" });
    await a.alarm();
    add(env, `${mid}u`, "user", { text: "下一句" });
    await a.alarm();
  }
  return { mid, bridge: w.by.ctx_bridge ?? 0 };
}

const fresh = (): Env => ({ sql: memSql(), storage: doStorage(), msgs: [], vps: pstore() });
const dbState = (env: Env, mid: string) => ({ ...env.sql.exec<{ state: string; turn: string }>("SELECT state, turn FROM ctx_bridge WHERE mid = ?", mid).one() });
// #1869: 登记行整行也在叠层 + VPS, 库里没有这一行; VPS 里回合记录与登记行记录分开数
const inDb = (env: Env, mid: string) => env.sql.exec("SELECT 1 FROM ctx_bridge WHERE mid = ?", mid).toArray().length;
const turnRecs = (env: Env) => [...env.vps.recs.keys()].filter((k) => !k.startsWith("\u0001f"));

test("#1648 VPS 通: 三种回合 hook 与闹钟里 ctx_bridge 写 0 行, 内存与读出的行同改前 (replied, turn), 库里停在 forwarded, VPS 各一条", async () => {
  const real = Date.now;
  Date.now = () => clock.t;
  after(() => void (Date.now = real));
  for (const kind of ["final1", "push3", "poll"] as const) {
    const env = fresh();
    const { a, gid } = await setupRoom(env);
    let T = clock.t;
    // 第一回合: 头一次存进 VPS 前还没记标 (只记一次), 不计
    await turn(env, a, gid, 1, kind, T);
    for (let i = 2; i <= 4; i++) {
      T += 10 * 60_000;
      const r = await turn(env, a, gid, i, kind, T);
      const b = a.ctx.store.bridgeByMid("gw", r.mid)!;
      assert.deepEqual({ state: b.state, turn: b.turn }, { state: "replied", turn: r.mid }, `${kind} 第 ${i} 回合落定 (读出的行)`);
      assert.equal(inDb(env, r.mid), 0, "登记行不进库 (#1869)");
      assert.equal(r.bridge, 0, `${kind} 第 ${i} 回合 ctx_bridge 写 0 行`);
    }
    assert.equal(turnRecs(env).length, 4, "一回合一条");
    assert.ok(turnRecs(env).every((k) => k.startsWith(gid)));
    assert.equal(env.vps.recs.size, 8, "登记行各一条 (#1869)");
    assert.equal(a.ctx.store.openTurns().length, 0, "没有开着的回合");
    const stats = [...a.ctx.store.settledLong(0), ...a.ctx.store.openTurns()]; // 调度统计读的那份 (#2065)
    assert.ok(stats.length === 4 && stats.every((r) => r.state === "replied"), "调度统计读出的也是叠后的");
  }
});

test("#1648 换实例: 从 VPS 拉回叠层, 落定的不再当开着 (不推盯梢行), 盯梢中的推冷行续盯; 之后落定照常", async () => {
  const real = Date.now;
  Date.now = () => clock.t;
  after(() => void (Date.now = real));
  const env = fresh();
  const { a, gid } = await setupRoom(env);
  let T = clock.t;
  await turn(env, a, gid, 1, "final1", T);
  T += 10 * 60_000;
  await turn(env, a, gid, 2, "final1", T);
  T += 10 * 60_000;
  const w = await turn(env, a, gid, 3, "push3", T, "watching");
  assert.equal(a.ctx.store.bridgeByMid("gw", w.mid)!.state, "watching");
  assert.equal(inDb(env, w.mid), 0);
  // 换实例: 同一个库, 内存清空
  const b = instance(env, true, true);
  await warmBridge(b.core as never, b.ctx.store);
  assert.equal(b.ctx.store.bridgeByMid("gw", "m2")!.state, "replied", "落定的拉回来是 replied");
  assert.equal(b.ctx.store.bridgeByMid("gw", w.mid)!.state, "watching", "盯梢中的拉回来是 watching");
  assert.deepEqual(b.ctx.store.openTurns().map((r) => r.mid), [w.mid]);
  const seeded = bridgeSeed(b.ctx.store.openTurns(), () => ({ uid: ISSUER, agentId: "a1", accountId: "acc", projectId: "p1", push: true }));
  assert.equal(seeded.length, 1);
  assert.equal(seeded[0]!.cold, true, "盯梢中的推成冷行");
  assert.equal(b.ctx.bridgeStale("gw", "m2"), false);
  const m = meterWrites(env.sql);
  await at(T + 5000, () => b.ctx.bridgeEnd("gw", w.mid));
  assert.equal(b.ctx.store.bridgeByMid("gw", w.mid)!.state, "replied");
  assert.equal(m.by.ctx_bridge ?? 0, 0, "换实例后落定也不写库");
  // 再换一次: 刚落定的也拉得回
  const c = instance(env, true, true);
  await warmBridge(c.core as never, c.ctx.store);
  assert.equal(c.ctx.store.bridgeByMid("gw", w.mid)!.state, "replied");
  assert.equal(c.ctx.store.openTurns().length, 0);
});

test("#1648 VPS 不通: 存不进当场照改前写库 (replied); 用过叠层却拉不到时不判超时出错, VPS 回来再拉", async () => {
  const real = Date.now;
  Date.now = () => clock.t;
  after(() => void (Date.now = real));
  const env = fresh();
  const { a, gid } = await setupRoom(env);
  let T = clock.t;
  await turn(env, a, gid, 1, "final1", T);
  T += 10 * 60_000;
  await turn(env, a, gid, 2, "final1", T);
  assert.equal(inDb(env, "m2"), 0);
  env.vps.down = true;
  T += 10 * 60_000;
  const r = await turn(env, a, gid, 3, "final1", T);
  assert.deepEqual(dbState(env, r.mid), { state: "replied", turn: r.mid }, "存不进: 库里同改前");
  assert.ok(r.bridge >= 1 && r.bridge <= 8, `存不进时登记行整行进库再改状态 (${r.bridge})`);
  // 换实例时 VPS 还不通: m2 库里 forwarded, 叠层不明
  const b = instance(env, true, true);
  await warmBridge(b.core as never, b.ctx.store);
  assert.equal(bridgeUnsure(b.ctx.store), true);
  clock.t = T + 2 * 3_600_000;
  assert.equal(b.ctx.bridgeStale("gw", "m2"), false, "叠层不明: 不判超时出错");
  env.vps.down = false;
  await syncBridge(b.core as never, b.ctx.store);
  assert.equal(bridgeUnsure(b.ctx.store), false, "VPS 回来再拉到");
  assert.equal(b.ctx.store.bridgeByMid("gw", "m2")!.state, "replied");
  assert.equal(b.ctx.store.bridgeByMid("gw", r.mid)!.state, "replied");
});

test("#1648 清理: 一周前的落定行按库里的值删, 叠层与 VPS 记录一起删", async () => {
  const real = Date.now;
  Date.now = () => clock.t;
  after(() => void (Date.now = real));
  const env = fresh();
  const { a, gid } = await setupRoom(env);
  const T = clock.t;
  await turn(env, a, gid, 1, "final1", T);
  await turn(env, a, gid, 2, "final1", T + 600_000);
  assert.equal(turnRecs(env).length, 2);
  clock.t = T + 8 * 86_400_000;
  a.ctx.store.prune(clock.t);
  await syncBridge(a.core as never, a.ctx.store);
  assert.equal(env.vps.recs.size, 0, "VPS 记录跟着删");
  assert.equal(env.sql.exec("SELECT 1 FROM ctx_bridge WHERE gid = ?", gid).toArray().length, 0);
  assert.equal(a.ctx.store.bridgeByMid("gw", "m2"), null);
});

test("#1648 开着的行只从库里读近一段: 叠层里早于窗口的落定行不当开着, 新转发 (等回调) 照常开着", async () => {
  const real = Date.now;
  Date.now = () => clock.t;
  after(() => void (Date.now = real));
  const env = fresh();
  const { a, gid } = await setupRoom(env);
  const T = clock.t;
  await turn(env, a, gid, 1, "final1", T);
  await turn(env, a, gid, 2, "push3", T + 600_000);
  const T2 = T + 10 * 3_600_000;
  const input = messageInput({ text: "@Hark 新的" }) as EventInput;
  Object.assign(input, { channel: G1, mentions: [ctxMention(gid)] });
  const ev = await at(T2, () => a.core.pipeline.fromInput(input, { source: { id: `user:${PEER}`, name: PEER, type: "user" }, by: PEER } as never, { action: "push", channels: ["ws"], reason: "测试" } as never));
  await forwarded(a.ctx, gid, ev.seq);
  const b = instance(env, true, true);
  await warmBridge(b.core as never, b.ctx.store);
  clock.t = T2 + 1000;
  const open = b.ctx.store.openTurns();
  assert.deepEqual(open.map((r) => r.state), ["forwarded"], "只有新转发开着");
  assert.equal(b.ctx.store.bridgeByMid("gw", "m1")!.state, "replied");
  assert.equal(b.ctx.store.bridgeByMid("gw", "m2")!.state, "replied");
});
