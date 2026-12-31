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
import { meterWrites } from "./write-meter";
import { forwarded } from "./bridge-wait";

// #22729: hook 入口除回合卡外的写 (ctx_bridge 中间态, 闹钟, 手抬 sqlite_sequence, topic_stat) 按回合计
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

type Env = { sql: SqlStorage; storage: ReturnType<typeof doStorage>; msgs: CloudMessage[] };

function instance(env: Env, push: boolean, kick: boolean) {
  const t = chatCore([ISSUER, PEER], env.sql);
  const ctx = new CtxService(t.sql, null, () => t.core);
  const files = new FileStore(t.sql, { put: async (_id: string, b: Uint8Array) => ({ size: b.byteLength }) } as never, undefined);
  let n = 0;
  const gateway = { plugin: "test", run: async (x: { projectId?: string }) => ({ accountId: "acc", projectId: x.projectId, messageId: `m${++n}` }) };
  Object.assign(t.core, { ctx, files, config: { settings: async () => ({}) }, l2a: { aspects: (p: string) => (p === "agent.session.send" ? [gateway] : []) } });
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
// 一个回合: @ → 转发 (不计) → 回调 → 落定; 计 hook 与之后闹钟里的写
async function turns(kind: Kind, count: number, kick = true) {
  const env: Env = { sql: memSql(), storage: doStorage(), msgs: [] };
  const a = instance(env, kind !== "poll", kick);
  a.projects.ensureWorkspace({ id: WS, name: "团队", createProject: "anyone", builtin: false, ord: 1 });
  for (const u of [ISSUER, PEER]) a.projects.joinWorkspace(WS, u, "member");
  a.projects.ensureProject(proj);
  a.projects.place(G1, "j:a", 0);
  const r = await a.ctx.store.issue(ISSUER, { kind: "cloud-user", name: "Hark", product: "hark", scope: { kind: "room", channel: G1 }, perms: ["read"], mention: { mode: "all" }, ttlMs: 86_400_000 });
  a.ctx.store.update({ ...a.ctx.store.grant(r.grant.id)!, target: TARGET });
  a.ctx.store.join(a.ctx.store.grant(r.grant.id)!);
  const w = meterWrites(env.sql);
  const tot = { bridge: 0, alarm: 0, seq: 0, stat: 0, all: 0 };
  let T = clock.t;
  for (let i = 1; i <= count; i++) {
    const input = messageInput({ text: `@Hark 第 ${i} 件` }) as EventInput;
    Object.assign(input, { channel: G1, mentions: [ctxMention(r.grant.id)] });
    const ev = await at(T, () => a.core.pipeline.fromInput(input, { source: { id: `user:${PEER}`, name: PEER, type: "user" }, by: PEER } as never, { action: "push", channels: ["ws"], reason: "测试" } as never));
    await forwarded(a.ctx, r.grant.id, ev.seq);
    const mid = `m${i}`;
    await at(T + 50, () => preWatchBridge(a.store, a.pctx, { uid: ISSUER, gateway: "gw", mid, agentId: "a1", accountId: "acc", projectId: "p1" }));
    add(env, mid, "user", { text: "转发" });
    w.reset();
    const a0 = env.storage.n.setAlarm;
    add(env, `${mid}r1`, "assistant", { text: "一" });
    if (kind === "final1") await a.hook(T + 1000, mid, true);
    else if (kind === "push3") {
      await a.hook(T + 1000, mid, false);
      add(env, `${mid}r2`, "assistant", { text: "二" });
      await a.hook(T + 2000, mid, false);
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
    assert.equal(a.ctx.store.bridgeByMid("gw", mid)?.state, "replied", `${kind} 第 ${i} 回合落定`);
    const row = env.sql.exec<{ state: string; turn: string; done: number }>("SELECT state, turn, done FROM ctx_bridge WHERE mid = ?", mid).one();
    assert.deepEqual({ state: row.state, turn: row.turn }, { state: "replied", turn: mid }, "库里落定行同改前 (replied, turn 是这次回调)");
    assert.ok(row.done > 0);
    tot.bridge += w.by.ctx_bridge ?? 0;
    tot.seq += w.by.sqlite_sequence ?? 0;
    tot.stat += w.by.topic_stat ?? 0;
    tot.all += w.total();
    tot.alarm += env.storage.n.setAlarm - a0;
    T += 10 * 60_000;
  }
  return Object.fromEntries(Object.entries(tot).map(([k, v]) => [k, v / count]));
}

// 改前 (main ae3a79d4) 同一模拟: final1 {bridge 2, seq 1}, push3 {bridge 2, alarm 4, seq 1}, poll {bridge 2, alarm 2, seq 1}
test("#22729 每回合 hook 侧写: 首条即落定 ctx_bridge 2 → 1, 逐条回调 setAlarm 4 → 2, 手抬序列 1 → 0; 落定结果同改前", async () => {
  const real = Date.now;
  Date.now = () => clock.t;
  after(() => void (Date.now = real));
  const final1 = await turns("final1", 4);
  const push3 = await turns("push3", 4);
  const push3Alarm = await turns("push3", 4, false);
  const poll = await turns("poll", 4);
  console.log(`# 量化 #22729: final1 ${JSON.stringify(final1)}; push3 ${JSON.stringify(push3)} (闹钟设到现在的老办法 ${JSON.stringify(push3Alarm)}); poll ${JSON.stringify(poll)}`);
  assert.equal(final1.bridge, 1, "首条即落定: watching 只记内存, 一条写成 replied");
  assert.equal(push3.bridge, 2, "盯梢回合照旧写 watching (回收后靠它重建) 与 replied");
  assert.equal(poll.bridge, 2);
  assert.ok(push3.alarm <= 2 && push3Alarm.alarm >= 4, `逐条回调叫醒盯梢不再设闹钟到现在 (${push3Alarm.alarm} → ${push3.alarm})`);
  for (const r of [final1, push3, poll]) assert.equal(r.seq, 0, "落定不手抬 sqlite_sequence");
});
