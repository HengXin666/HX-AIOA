import assert from "node:assert/strict";
import { test } from "node:test";
import { ctxMention, type CloudMessage, type CtxGrantTarget, type EventInput, type MsgCard, type Project } from "@hx-aioa/protocol";
import { messageInput } from "../src/api-events";
import { coldGone } from "../src/cloud-agent/bridge-seg";
import { bridgeSeed, fireBridge, type BridgeWatch } from "../src/cloud-agent/bridge-watch";
import { normalizeMessage } from "../src/cloud-agent/render";
import { WatchStore } from "../src/cloud-agent/watch";
import { bridge as bridgeHook } from "../src/cloud-agent/webhook";
import { CtxService } from "../src/ctx/service";
import { OWNER_UID, chatCore } from "./chat-core";
import { forwarded } from "./bridge-wait";

// #2403 二 (群 100008 4B-Mmai 4 张卡 12 小时还写着工作中): 盯梢行只在内存, 回收后按开着的转发推成冷行; 会话是 Loai 的 loai_new_* 别名,
// VPS 上的 BotArk 重启 (22:38 升 1.13.30) 后别名指向的真实会话丢了, 取历史出错, 列表里也没有它; 取不到的次数与起点也只在内存, 一直回收就永远到不了 31 分钟时限
const WS = "w:team";
const G1 = "1001";
const ISSUER = "u_in";
const PEER = "u_two";
const ALIAS = "loai_new_6414d739b01459a1";
const ROUTE_ROOM = { action: "push", channels: ["ws"], reason: "测试" } as const;
const TARGET: CtxGrantTarget = { gateway: "gw", agentId: "a1", accountId: "acc", projectId: ALIAS };
const proj: Project = { id: "j:a", workspace: WS, name: "j:a", access: "workspace", status: "active", createdBy: OWNER_UID, created: 1, ord: 0 };
const MIN = 60_000;

function setup() {
  const t = chatCore([ISSUER, PEER]);
  const ctx = new CtxService(t.sql, null, () => t.core);
  const gateway = { plugin: "test", run: async () => ({ accountId: "acc", projectId: ALIAS, messageId: "m1" }) };
  Object.assign(t.core, { ctx, config: { settings: async () => ({}) }, l2a: { aspects: (p: string) => (p === "agent.session.send" ? [gateway] : []) } });
  t.core.pipeline.onSaved = (ev) => ctx.onSaved(ev);
  t.projects.ensureWorkspace({ id: WS, name: "团队", createProject: "anyone", builtin: false, ord: 1 });
  for (const u of [ISSUER, PEER]) t.projects.joinWorkspace(WS, u, "member");
  t.projects.ensureProject(proj);
  t.projects.place(G1, "j:a", 0);
  Object.assign(t.core, { presence: { ...t.core.presence, touch: () => undefined } });
  const pctx = { core: () => t.core, timers: { set: async () => undefined, clear: async () => undefined } } as never;
  const msgs: CloudMessage[] = [normalizeMessage({ id: "m1", role: "user", text: "转发", createdAt: 1 }), normalizeMessage({ id: "r1", role: "assistant", text: "这件上轮已开了 PR, 正在修", createdAt: 2 })];
  const gw: { down: boolean; projects: { id: string; status?: string; aliasOf?: string }[] } = { down: false, projects: [] };
  const svc = {
    uid: ISSUER,
    messages: async () => {
      if (gw.down) throw new Error("网关 500: 会话不存在");
      return msgs;
    },
    projects: async () => gw.projects,
  };
  const grant = async () => {
    const r = await ctx.store.issue(ISSUER, { kind: "cloud-user", name: "Mmai", product: "mmai", scope: { kind: "room", channel: G1 }, perms: ["read"], mention: { mode: "all" }, ttlMs: 86_400_000 } as never);
    ctx.store.update({ ...ctx.store.grant(r.grant.id)!, target: TARGET });
    ctx.store.join(ctx.store.grant(r.grant.id)!);
    return r.grant.id;
  };
  const say = async (id: string, text: string) => {
    const input = messageInput({ text }) as EventInput;
    Object.assign(input, { channel: G1, mentions: [ctxMention(id)] });
    const ev = await t.core.pipeline.fromInput(input, { source: { id: `user:${PEER}`, name: PEER, type: "user" }, by: PEER } as never, ROUTE_ROOM);
    await forwarded(ctx, id, ev.seq);
  };
  const sent = { messageId: "m1", agentId: "a1", accountId: "acc", projectId: ALIAS, text: "转发" };
  const first = new WatchStore<BridgeWatch>();
  const hook = () => bridgeHook(svc as never, { bridges: first, ctx: pctx } as never, t.core as never, "gw", { type: "message.completed", replyTo: "m1", botId: "a1", status: "done", messageId: "r1", final: false }, sent);
  // DO 回收后第一次读: 盯梢行按开着的转发行推出来 (同 plugin.ts seedBridges)
  const evicted = () => new WatchStore<BridgeWatch>(() => bridgeSeed(ctx.store.openTurns(), () => ({ uid: ISSUER, agentId: "a1", accountId: "acc", projectId: ALIAS, push: true }), Date.now()));
  const card = (id: string) => t.store.groupBefore(G1, Number.MAX_SAFE_INTEGER, 50).find((e) => e.source?.id === `ctx:${id}` && e.kind === "event" && !!e.data.card)!.data.card as MsgCard;
  const fire = (store: WatchStore<BridgeWatch>, at: number) => fireBridge(() => svc as never, store, pctx, at);
  return { ...t, ctx, gw, grant, say, hook, evicted, card, fire };
}

test("网关重启后别名会话已不在: 回收后的冷行取不到时问一次列表, 别名不在 (none) 按安静落定; 别名还在说在跑, 或安静没过时限, 照旧退避 (改前永远工作中)", async () => {
  const t = setup();
  const mmai = await t.grant();
  await t.say(mmai, "@Mmai 修 PR 的 CI");
  assert.equal(await t.hook(), true);
  assert.equal(t.card(mmai).state, "going");
  t.gw.down = true;
  const t0 = Date.now();
  // 安静没过回合时限: 照旧退避, 不提前落定
  await t.fire(t.evicted(), t0 + 10 * MIN);
  assert.equal(t.card(mmai).state, "going", "10 分钟: 照旧重试");
  // 别名还在列表里且说在跑 (网关没重启, 只是这一下取不到): 照旧退避
  t.gw.projects = [{ id: ALIAS, status: "working", aliasOf: "s-real" }, { id: "s-real" }];
  const kept = t.evicted();
  await t.fire(kept, t0 + 40 * MIN);
  assert.equal(t.card(mmai).state, "going", "别名在跑: 不落定");
  assert.equal(kept.list()[0]?.errors, 1, "记一次取不到, 照旧退避");
  // 网关重启: 列表里只有老会话 (不带 status), 别名不在; 每次回收冷行都从 0 次取不到起算, 改前一直 retry
  t.gw.projects = [{ id: "s-old" }, { id: "s-run", status: "working" }];
  const store = t.evicted();
  assert.equal(store.list()[0]?.cold, true, "回收后推成冷行");
  await t.fire(store, t0 + 12 * 60 * MIN);
  assert.equal(t.card(mmai).state, "done", "按 none (同 idle) 落定, 不卡工作中");
  assert.equal(store.list().length, 0, "盯梢行撤了");
  assert.equal(t.ctx.store.bridgeByMid("gw", "m1")?.state, "replied", "转发行关了");
});

test("coldGone: 只认回收后的冷行, loai_* 别名, 安静过时限, 列表里没有它", async () => {
  const now = 10 * 3_600_000;
  const w = { cold: true, gateway: "gw", accountId: "acc", projectId: ALIAS, seen: now - 40 * MIN };
  const none = { projects: async () => [{ id: "s-old" }] };
  assert.equal(await coldGone(none, w, now), true);
  assert.equal(await coldGone(none, { ...w, cold: undefined }, now), false, "热行 (本实例一直在盯) 照旧按取不到的次数与时限");
  assert.equal(await coldGone(none, { ...w, projectId: "s-real" }, now), false, "真实会话不认");
  assert.equal(await coldGone(none, { ...w, seen: now - 5 * MIN }, now), false, "安静没过时限");
  assert.equal(await coldGone({ projects: async () => Promise.reject(new Error("超时")) }, w, now), false, "列表也问不到: 不落定");
  assert.equal(await coldGone({ projects: async () => [{ id: ALIAS, status: "idle" }] }, w, now), false, "别名还在 (有状态): 交给盯梢照常判");
});
