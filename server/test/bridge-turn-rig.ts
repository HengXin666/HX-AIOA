import { ctxMention, type CloudMessage, type CtxGrantTarget, type Envelope, type EventInput, type MsgCard, type MsgCardPart, type Project } from "@hx-aioa/protocol";
import { messageInput } from "../src/api-events";
import { bridgeSeed, fireBridge, type BridgeWatch } from "../src/cloud-agent/bridge-watch";
import { WatchStore } from "../src/cloud-agent/watch";
import { bridge as bridgeHook } from "../src/cloud-agent/webhook";
import { CtxService } from "../src/ctx/service";
import { SenderStore } from "../src/senders";
import { OWNER_UID, chatCore } from "./chat-core";
import { forwarded } from "./bridge-wait";

// 桥接一回合的真 Hub 桩 (#1350 #2444): 真 CtxService 与回合卡读写, 假网关 (msgs 是会话里此刻的消息), 盯梢行只在内存
const WS = "w:team";
const G1 = "1001";
const ISSUER = "u_in";
const PEER = "u_two";
const ROUTE_ROOM = { action: "push", channels: ["ws"], reason: "测试" } as const;
const TARGET: CtxGrantTarget = { gateway: "gw", agentId: "a1", accountId: "acc", projectId: "p1" };
const proj: Project = { id: "j:a", workspace: WS, name: "j:a", access: "workspace", status: "active", createdBy: OWNER_UID, created: 1, ord: 0 };
export const md = (text: string): MsgCardPart[] => [{ type: "markdown", text }];

// 一个 DO 实例: 同一个 sql 再调一次就是休眠后重新唤醒 (内存全新, 库照旧)
export function setup(sql: SqlStorage, msgs: CloudMessage[]) {
  const t = chatCore([ISSUER, PEER], sql);
  const ctx = new CtxService(t.sql, null, () => t.core);
  let n = 0;
  const gateway = { plugin: "test", run: async (x: { projectId?: string }) => ({ accountId: "acc", projectId: x.projectId, messageId: `m${++n}` }) };
  Object.assign(t.core, { ctx, config: { settings: async () => ({}) }, l2a: { aspects: (p: string) => (p === "agent.session.send" ? [gateway] : []) } });
  Object.assign(t.core.presence, { touch: () => undefined });
  // 真 Hub 的落库前登记发送者 (最近出现只在内存) 与 DO 共用闹钟 (记下排了什么)
  const timers: string[] = [];
  Object.assign(t.core.pipeline, { senders: new SenderStore(t.sql), timers: { set: async (k: string) => void timers.push(k) } });
  t.core.pipeline.onSaved = (ev) => ctx.onSaved(ev);
  t.projects.ensureWorkspace({ id: WS, name: "团队", createProject: "anyone", builtin: false, ord: 1 });
  for (const u of [ISSUER, PEER]) t.projects.joinWorkspace(WS, u, "member");
  t.projects.ensureProject(proj);
  t.projects.place(G1, "j:a", 0);
  const grant = async () => {
    const r = await ctx.store.issue(ISSUER, { kind: "cloud-user", name: "Hark", product: "hark", scope: { kind: "room", channel: G1 }, perms: ["read"], mention: { mode: "all" }, ttlMs: 86_400_000 });
    ctx.store.update({ ...ctx.store.grant(r.grant.id)!, target: TARGET });
    ctx.store.join(ctx.store.grant(r.grant.id)!);
    return r.grant.id;
  };
  const say = async (id: string, text: string) => {
    const input = messageInput({ text }) as EventInput;
    Object.assign(input, { channel: G1, mentions: [ctxMention(id)] });
    const ev = await t.core.pipeline.fromInput(input, { source: { id: `user:${PEER}`, name: PEER, type: "user" }, by: PEER } as never, ROUTE_ROOM);
    await forwarded(ctx, id, ev.seq);
    return ev.seq;
  };
  // 盯梢行只在内存 (#1367): 新实例按开着的回合推出来
  const wstore = new WatchStore<BridgeWatch>(() => bridgeSeed(ctx.store.openTurns(), () => ({ uid: ISSUER, agentId: "a1", accountId: "acc", projectId: "p1" })));
  const pctx = { core: () => t.core, timers: { set: async () => undefined, clear: async () => undefined } } as never;
  const asked = { n: 0 };
  // #1407 起回调后先试交 VPS (要 direct 与 hookSecrets): 没配回调地址就留在 CF 轮询, 本测只看轮询; 取附件走 fetch, 仍不该发生
  const svc = { uid: ISSUER, messages: async () => (asked.n++, msgs), direct: async () => ({ base: "https://cloud.test", token: "tk" }), hookSecrets: async () => null, fetch: async () => { throw new Error("不该取附件"); } };
  const sent = { messageId: "m1", agentId: "a1", accountId: "acc", projectId: "p1", text: "转发" };
  const hook = () => bridgeHook(svc as never, { bridges: wstore, ctx: pctx } as never, t.core as never, "gw", { type: "message.completed", replyTo: "m1", botId: "a1", status: "done" }, sent);
  const cards = (id: string) => t.store.groupBefore(G1, Number.MAX_SAFE_INTEGER, 50).filter((e) => e.source?.id === `ctx:${id}` && e.kind === "event" && !!e.data.card);
  return { ...t, ctx, grant, say, timers, hook, cards, asked, wstore, fire: (at: number) => fireBridge(() => svc as never, wstore, pctx, at) };
}

export const cardOf = (ev: Envelope | undefined): MsgCard => (ev?.kind === "event" ? ev.data.card! : ({ state: "going", parts: [] } as MsgCard));

/** 把 Date.now 拨到 now 跑 fn。 */
export async function at<T>(now: number, fn: () => Promise<T>): Promise<T> {
  const real = Date.now;
  Date.now = () => now;
  try {
    return await fn();
  } finally {
    Date.now = real;
  }
}
