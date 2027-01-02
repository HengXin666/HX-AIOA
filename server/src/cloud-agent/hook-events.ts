import { CLOUD_AGENT_CODE, CLOUD_AGENT_HOOK_EVENT, CLOUD_AGENT_HOOK_EVENTS, CLOUD_AGENT_INVALID_EVENTS, CLOUD_AGENT_RUN_EVENTS, CLOUD_AGENT_RUN_STARTED, CLOUD_AGENT_RUN_STARTED_LIVE, cloudRunFailReasonOf, cloudRunQuotaOf } from "@hx-aioa/protocol";
import type { Core } from "../core";
import { replyMention, runFail } from "../ctx/grant-points";
import { opStarted } from "../ctx/op-state";
import { quotaFailed } from "../ctx/quota-watch";
import { ApiFail } from "../http";
import { dropBridge, preAcked, preHeard } from "./bridge-watch";
import type { CloudAgentHub } from "./plugin";
import { bareId } from "./render";
import { bridgedSent, meterAsGrant } from "./bridge-runs";
import type { RunRow } from "./run-hub";
import type { CloudAgentService } from "./service";
import { syncRun } from "./watch";

// 网关运行事件 (#1055): 注册时一起订 run.started / run.failed (旧网关退回只订完成事件), 回调里 run.started 是真正送达, run.failed 是收下后转上游失败
type Obj = Record<string, unknown>;
type Call = (method: string, path: string, body?: unknown) => Promise<Obj>;
type Sent = RunRow;
export type RunBody = { type?: string; replyTo?: string; reason?: unknown; error?: unknown; quota?: unknown };
// 登记结果: secret 是网关新给的明文 (新建或轮换), run 是订没订上运行事件 (null: 没问到)
export type HookReg = { hookId: string; secret?: string; created: boolean; run: boolean | null };

const DETAIL_MAX = 200;
const str = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
const arr = (v: unknown): Obj[] => (Array.isArray(v) ? v.filter((x): x is Obj => typeof x === "object" && x !== null) : []);
const noHook = () => new ApiFail(502, CLOUD_AGENT_CODE, "云端没有返回 webhook id 或 secret");

/** 旧网关不认识运行事件: 400 invalid_events (code 或原话里)。 */
export const invalidEvents = (e: unknown): boolean => e instanceof ApiFail && e.status === 400 && (e.code === CLOUD_AGENT_INVALID_EVENTS || e.message.includes(CLOUD_AGENT_INVALID_EVENTS));
/** 网关回的 events 里两种运行事件都在; 没回 events 当没订上 (宁可不推 unacked)。 */
export const runEventsOn = (events: unknown): boolean => Array.isArray(events) && CLOUD_AGENT_RUN_EVENTS.every((e) => events.includes(e));

/** 已有回调补订运行事件: PATCH {events}; 网关回 invalid_events 是不支持 (false), 连不上等别的错给 null 下次再问。 */
export async function upgradeHook(call: Call, hookId: string): Promise<boolean | null> {
  try {
    return runEventsOn((await call("PATCH", `/webhooks/${encodeURIComponent(hookId)}`, { events: [...CLOUD_AGENT_HOOK_EVENTS] })).events);
  } catch (e) {
    if (invalidEvents(e)) return false;
    console.warn("回调补订运行事件失败:", e);
    return null;
  }
}

/** 新建回调: 先订全部事件, 旧网关回 400 invalid_events 退回只订 message.completed。 */
async function createHook(call: Call, url: string): Promise<HookReg> {
  let hook: Obj;
  let run = true;
  try {
    hook = await call("POST", "/webhooks", { url, events: [...CLOUD_AGENT_HOOK_EVENTS] });
  } catch (e) {
    if (!invalidEvents(e)) throw e;
    hook = await call("POST", "/webhooks", { url, events: [CLOUD_AGENT_HOOK_EVENT] });
    run = false;
  }
  const hookId = str(hook.id), secret = str(hook.secret);
  if (!hookId || !secret) throw noHook();
  return { hookId, secret, created: true, run: run && runEventsOn(hook.events) };
}

/** 打开后台提醒时在网关登记回调: 同 url 的优先复用 (优先本地记住的那条; 本地没有它的 secret 时轮换取新的), 没订运行事件的补订; 没有就新建。 */
export async function registerHook(call: Call, url: string, mine: { hookId: string | null; hasSecret: boolean }): Promise<HookReg> {
  const same = arr((await call("GET", "/webhooks")).webhooks).filter((w) => str(w.url) === url);
  const found = same.find((w) => mine.hookId !== null && str(w.id) === mine.hookId) ?? same[0];
  if (!found) return createHook(call, url);
  const hookId = str(found.id);
  if (!hookId) throw noHook();
  let secret: string | undefined;
  if (mine.hookId !== hookId || !mine.hasSecret) {
    secret = str((await call("PATCH", `/webhooks/${encodeURIComponent(hookId)}`, { rotateSecret: true })).secret);
    if (!secret) throw noHook();
  }
  const run = runEventsOn(found.events) || (await upgradeHook(call, hookId));
  return { hookId, ...(secret ? { secret } : {}), created: false, run };
}

/** 回调的 replyTo 对上发送登记 (原样找, 找不到去掉来源前缀再找); 桥接转发不记发送 (#1360), 回落 ctx_bridge。message.completed 与运行事件同一套。 */
export async function sentFor(svc: CloudAgentService, gateway: string, replyTo: string, core?: Core, scope?: { accountId?: string; projectId?: string }): Promise<Sent | undefined> {
  if (!replyTo) return undefined;
  return (await svc.sentOf(gateway, replyTo)) ?? (bareId(replyTo) !== replyTo ? await svc.sentOf(gateway, bareId(replyTo)) : undefined) ?? (core ? await bridgedSent(core, svc.uid, gateway, replyTo, scope) : undefined);
}

/** run.started: 等回调中的桥接转发推 delivered (via run) 并在回合卡写 "上游已开始", 记下已推 (首条回复不再推); 撤掉 unacked 那次唤醒。 */
async function started(hub: CloudAgentHub, core: Core, gateway: string, mid: string): Promise<void> {
  // 网关重投的 run.started: 已推过就不再推
  if (hub.bridges && preAcked(hub.bridges, gateway, mid)) return;
  const acked = !!core.ctx && (await opStarted(core.ctx, gateway, mid, CLOUD_AGENT_RUN_STARTED_LIVE));
  if (hub.bridges && hub.ctx) await preHeard(hub.bridges, hub.ctx, gateway, mid, { acked, ...(acked ? { doing: CLOUD_AGENT_RUN_STARTED_LIVE } : {}) });
}

/**
 * run.failed: 原因经切点 cloud-agent.run.fail 映成派活状态的 reason 与一行人话; 等回调中的桥接转发判失败 (推 failed, 回合卡写出错并落定, 像额度的交给同组备用),
 * 盯梢中的落定成出错; 丢掉盯梢行; 插件里的这次发送 (通知群卡片, run.follow) 标出错, 不再取会话。
 */
async function failed(svc: CloudAgentService, hub: CloudAgentHub, core: Core, gateway: string, body: RunBody, sent: Sent, now: number): Promise<void> {
  const mid = sent.messageId;
  const quota = cloudRunQuotaOf(body.quota);
  const out = await runFail(core, { uid: svc.uid, gateway, replyTo: mid, reason: cloudRunFailReasonOf(body.reason), error: str(body.error), ...(quota ? { quota } : {}) });
  const b = core.ctx?.store.bridgeByMid(gateway, mid);
  if (b) meterAsGrant(core, b.gid);
  // 已回过首段 (盯梢中) 的回合, 网关 30 分钟等不及的 interrupted 之类不是真失败 (#1266): 按已回复落定, 不再挂一个超时出错
  const late = b?.state === "watching" && (out.reason === "send_fail" || out.reason === "timeout");
  if (b && core.ctx) {
    const fail = { reason: out.reason, detail: out.text.slice(0, DETAIL_MAX), ...(quota ? { quota } : {}) };
    const g = core.ctx.store.grant(b.gid);
    const open = !late && (b.state === "forwarded" || b.state === "watching");
    // 回合卡写上失败原因 (还没卡时开张), 下面落定成出错; 已落定 (随后的 message.completed 先到) 的不动
    if (g && open) await replyMention(core, { grant: g, channel: b.room, seq: b.seq, ok: true, step: { op: "append", parts: [{ type: "note", tone: "danger", text: out.text }] } }).catch((e: unknown) => console.warn("回合卡写失败原因出错:", e));
    if (b.state === "forwarded") {
      if (await core.ctx.bridged(gateway, mid, [], false, out.text, { fail })) await quotaFailed(core, b, out.text).catch((e: unknown) => console.warn("额度切换失败:", e));
    } else if (late) await core.ctx.bridgeEnd(gateway, mid, "done");
    // 盯梢中途出错 (#2403): 原因进回执; 像额度用完同首条前失败一样交接给同组备用 (#877)
    else if (b.state === "watching") {
      await core.ctx.bridgeEnd(gateway, mid, "error", fail, out.text);
      await quotaFailed(core, b, out.text).catch((e: unknown) => console.warn("额度切换失败:", e));
    }
  }
  if (hub.bridges && hub.ctx) await dropBridge(hub.bridges, hub.ctx, gateway, mid);
  await syncRun(svc, core, sent, late ? { hook: { status: "done" } } : { hook: { status: "error", error: out.text }, list: [] }, now);
}

/** 运行事件的回调入口 (验签与去重同 message.completed): 对不上发送登记的忽略。最近一次回调不记库 (#1360, 网关自己记)。 */
export async function runEvent(svc: CloudAgentService, hub: CloudAgentHub, core: Core, gateway: string, body: RunBody, now: number): Promise<void> {
  const sent = await sentFor(svc, gateway, str(body.replyTo), core);
  if (!sent) return;
  if (body.type === CLOUD_AGENT_RUN_STARTED) await started(hub, core, gateway, sent.messageId);
  else await failed(svc, hub, core, gateway, body, sent, now);
}
