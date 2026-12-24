import { CTX_BRIDGE_IDLE_MS, CTX_BRIDGE_PUSH_QUIET_MS, CTX_BRIDGE_QUIET_MS, CTX_BRIDGE_START_MS, CTX_BRIDGE_TIMEOUT_MS, CTX_OP_UNACKED_MS, BRIDGE_REASON, type CloudMedia, type CloudMessage, type MsgCardPart } from "@hx-aioa/protocol";
import { opUnacked } from "../ctx/op-state";
import { bridgeLost, bridgeRebuild } from "../ctx/turn-rebuild";
import type { Core } from "../core";
import type { PluginContext } from "../plugins/sdk/types";
import { fillMedia, keepTurnMedia } from "./media";
import { listId, liveOf, mediaKey, repliesAfter, stillRunning, turnParts, turnReplies } from "./render";
import type { CloudAgentService } from "./service";
import { WatchStore, rearm, rearmed, stepOf } from "./watch";

export const TIMER_BRIDGE = "cloud-agent:bridge";
// 盯梢行只记内存的字段 (#1350): 排程 (next, poll, 退避) 与动态 (doing, 转发记录的动态也只在内存), 只改它们不写库; 游标, 附件, 落定变了才写
export const BRIDGE_SCHED = ["next", "poll", "tries", "errors", "mediaAt", "mediaTries", "doing"] as const;
// 旧网关只在首条回复落定时回调一次, 后续回复只能取: 固定 60 秒一次, 30 分钟没新回复约查 30 次
export const BRIDGE_POLL_MS = 60_000;
const STEPS_S = [BRIDGE_POLL_MS / 1000] as const;
// 逐条回调的网关 (回调带 final 字段, #756): 每条回复回调到就立即取, 定时只兜底投递丢了的情况
export const BRIDGE_PUSH_POLL_MS = 5 * 60_000;
const PUSH_STEPS_S = [BRIDGE_PUSH_POLL_MS / 1000] as const;
const stepsOf = (w: { push?: boolean }) => (w.push ? PUSH_STEPS_S : STEPS_S);
const MAX_ERRORS = 5;
// 首段带着待存的附件时第一次很快就取, 回合卡上的占位尽快换成图
const MEDIA_SOON_MS = 1000;
// 附件暂时取不到 (上游还在生成时回 404, 超时): 占位留着 "正在取", 按这个节奏再取, 从第一次取算起 10 分钟还取不到才写没取到
const MEDIA_STEPS_S = [5, 10, 20, 30, 60] as const;
export const MEDIA_GIVE_UP_MS = 10 * 60_000;
// 回调前不轮询 (#790): 只在客户端自己翻超时前 (网关 30 分钟的 interrupted 之后) 醒一次问网关会话, 还在跑就再等一个时限 (最多 6 小时), 不在跑到时限后把回合卡写出错
const ASK_LEAD_MS = 30_000;
const PRE_ASK_MS = CTX_BRIDGE_TIMEOUT_MS - ASK_LEAD_MS;

// 一回合的盯梢 (#681 方案 A): mid 是那次转发的网关消息 id (对上 ctx_bridge), cur 是上次发回群的那条回复 (游标, 重启后从它续), seen 是最近一条新回复的时间, media 是还没存成群文件的附件 (since 第一次取的时间);
// next 是 poll (下次取会话) 与 mediaAt (下次再取附件) 里早的那个; done 是回复已盯完, 只等附件取完再定稿
// pre (#712): 转发后等回调, 不取任何东西; doing 是上次写上去的动态 (取回复时从还在生成的消息推)
// ack (#1055): 订了运行事件的网关, 到这个时刻还没 run.started / run.failed / 回复就推 unacked (多醒一次); acked 是 run.started 已推过 delivered
// start (#1266): 开工确认截止, 到点还没听到网关回音就问一次会话, 上游不在跑判失败; 听到 run.started 或问到在跑就去掉
type PendingMedia = CloudMedia & { since?: number };
export type BridgeWatch = { id: string; next: number; uid: string; gateway: string; mid: string; agentId: string; accountId?: string; projectId?: string; cur: string; seen: number; tries: number; errors: number; media?: PendingMedia[]; mediaAt?: number; mediaTries?: number; poll?: number; done?: boolean; pre?: boolean; doing?: string; push?: boolean; final?: boolean; ack?: number; acked?: boolean; start?: number };
export type BridgeWatchInput = Omit<BridgeWatch, "id" | "next" | "tries" | "errors" | "pre" | "doing" | "ack" | "acked" | "start">;
export type BridgePreInput = Pick<BridgeWatch, "uid" | "gateway" | "mid" | "agentId" | "accountId" | "projectId"> & { runEvents?: boolean };
type Svc = Pick<CloudAgentService, "messages" | "direct" | "fetch">;

const idOf = (gateway: string, mid: string) => `${gateway}:${mid}`;

/** 回调首段发回后登记: 一回合一行 (同一次转发再登记覆盖, 转发时登记的 pre 行升成盯梢), 只在登记, 发回新回复, 退避, 结束时写。 */
export async function watchBridge(store: WatchStore<BridgeWatch>, ctx: PluginContext, w: BridgeWatchInput, now = Date.now()): Promise<void> {
  const id = idOf(w.gateway, w.mid);
  const doing = store.list().find((x) => x.id === id)?.doing;
  // 逐条回调的网关第一次 2 分钟就取: final 丢了时上游不在跑就能落定, 不等 5 分钟兜底
  const soon = now + (w.media?.length ? MEDIA_SOON_MS : w.push ? CTX_BRIDGE_IDLE_MS : stepOf(0, stepsOf(w)));
  const poll = w.done ? undefined : soon;
  store.put({ ...w, id, poll, next: soon, tries: 0, errors: 0, ...(doing ? { doing } : {}) });
  await rearm(store, ctx, TIMER_BRIDGE);
}

/** 首条之后的回调 (#756): 叫醒这一回合的盯梢马上取会话接上卡, final 时取完就停; 没在盯 (pre 或已停) 返回 false。 */
export async function nudgeBridge(store: WatchStore<BridgeWatch>, ctx: PluginContext, gateway: string, mid: string, final: boolean, now = Date.now()): Promise<boolean> {
  const w = store.list().find((x) => x.id === idOf(gateway, mid));
  if (!w || w.pre) return false;
  store.put({ ...w, push: true, ...(final ? { final: true } : {}), tries: 0, ...(w.done ? {} : { poll: now }), next: w.done ? w.next : now });
  await rearm(store, ctx, TIMER_BRIDGE);
  return true;
}

/** 网关会话里 mid 那次转发之后还在生成的那条在做什么 (#790): 非空就是上游还在跑; 认不出那次转发或没在跑为空。 */
export function sessionLive(list: CloudMessage[], mid: string): string {
  const id = listId(list, mid);
  return id ? liveOf(list, id) : "";
}

/** 桥接转发发出后登记: 回调是推来的, 这里不轮询, 只在等回调的时限前醒一次问网关会话 (还在跑就续等, 否则到时限把回合卡写出错); 不是桥接的发送到点就丢掉。 */
export async function preWatchBridge(store: WatchStore<BridgeWatch>, ctx: PluginContext, input: BridgePreInput, now = Date.now()): Promise<void> {
  const { runEvents, ...w } = input;
  const id = idOf(w.gateway, w.mid);
  if (store.list().some((x) => x.id === id)) return;
  const ack = runEvents ? now + CTX_OP_UNACKED_MS : undefined;
  const start = now + CTX_BRIDGE_START_MS;
  store.put({ ...w, id, cur: "", seen: now, tries: 0, errors: 0, pre: true, ...(ack ? { ack } : {}), start, next: ack ?? start });
  await rearm(store, ctx, TIMER_BRIDGE);
}

const preOf = (store: WatchStore<BridgeWatch>, gateway: string, mid: string) => store.list().find((x) => x.id === idOf(gateway, mid) && x.pre);

/** run.started 推过 delivered 了吗 (#1055): 首条回复回调据此不再推。 */
export const preAcked = (store: WatchStore<BridgeWatch>, gateway: string, mid: string): boolean => !!preOf(store, gateway, mid)?.acked;

/** 网关有了回音 (#1055 run.started): 撤掉 unacked 那次唤醒回到等回调的时限; acked 时记下已推 delivered, doing 是写上卡的动态 (盯梢接手后据此换掉); 没有 pre 行返回 false。 */
export async function preHeard(store: WatchStore<BridgeWatch>, ctx: PluginContext, gateway: string, mid: string, opt: { acked: boolean; doing?: string }): Promise<boolean> {
  const w = preOf(store, gateway, mid);
  if (!w) return false;
  const { ack, start: _start, ...rest } = w;
  store.put({ ...rest, ...(opt.acked ? { acked: true } : {}), ...(opt.doing ? { doing: opt.doing } : {}), next: ack || _start ? w.seen + PRE_ASK_MS : w.next });
  await rearm(store, ctx, TIMER_BRIDGE);
  return true;
}

/** 回合已由 run.failed 落定 (#1055): 丢掉这一回合的盯梢行, 不再为它醒。 */
export async function dropBridge(store: WatchStore<BridgeWatch>, ctx: PluginContext, gateway: string, mid: string): Promise<void> {
  if (store.remove(idOf(gateway, mid))) await rearm(store, ctx, TIMER_BRIDGE);
}

/**
 * 闹钟到点: 先把待存的附件存成群文件换掉回合卡上的占位 (暂时取不到的留着占位退避再取, 10 分钟取不到才写没取到),
 * 再逐条取会话, 游标之后写完的回复经 ctx.bridgeMore 按顺序接上回合卡 (#687, 每接一条先记游标, 不重复), 还在生成的那条推成动态经 ctx.bridgeDoing 写上 (#712);
 * 碰到下一条用户消息, 30 分钟没新回复 (逐条回调的网关等它的 final, 上游不在跑时安静 2 分钟, 在跑时 6 小时) 或游标对不上就不再取会话, 附件都有结果后停 (ctx.bridgeEnd); 回合已不在盯梢 (令牌结束) 或连续取不到立即停, 否则退避。pre 行回合落定或超时就停。
 */
export async function fireBridge(svcOf: (uid: string) => Svc, store: WatchStore<BridgeWatch>, ctx: PluginContext, now = Date.now()): Promise<void> {
  const core = ctx.core() as Core;
  rearmed(store);
  for (const w of store.list().filter((x) => x.next <= now)) {
    const scope = w.accountId && w.projectId ? { accountId: w.accountId, projectId: w.projectId } : {};
    const svc = svcOf(w.uid);
    const end = async (state: "done" | "error" = "done", why?: { reason: "timeout" | "unstarted"; text: string }) => {
      store.remove(w.id);
      if (state === "done") await rebuildLost(svc, core, w, scope).catch((e: unknown) => console.warn("回合卡重建失败:", e));
      await core.ctx.bridgeEnd(w.gateway, w.mid, state, why && { reason: why.reason }, why?.text);
    };
    let cur = w;
    let pending: PendingMedia[] = w.media ?? [];
    try {
      if (w.pre) {
        // 回调已到 (盯梢接手前的空隙) 或失败: 只丢 pre 行; 转发记录还开着却过了时限: 回合卡写出错
        if (!core.ctx.bridgeOpen(w.gateway, w.mid, now)) {
          // 过了时限: 开过工的写 "开工后没动静", 没听到回音的写 "没开工" (#1266, 原因进转发记录与回执)
          if (core.ctx.bridgeStale(w.gateway, w.mid, now)) await end("error", w.acked ? { reason: "timeout", text: BRIDGE_REASON.stalled } : { reason: "unstarted", text: BRIDGE_REASON.unstarted });
          else store.remove(w.id);
        } else if (w.ack && w.ack <= now) {
          // 订了运行事件的网关收下 90 秒还没开始 (#1055): 推 unacked (非终态), 等开工确认截止
          opUnacked(core.ctx, w.gateway, w.mid, now);
          const { ack: _ack, ...rest } = w;
          store.put({ ...rest, next: w.start ?? w.seen + PRE_ASK_MS });
        } else if (w.start && w.start <= now && !w.acked) {
          // 开工确认 (#1266): 截止时问一次会话, 上游在跑就按开工续等, 不在跑或问不到就判没开工
          const live = await svc.messages(w.gateway, w.agentId, scope).then((l) => sessionLive(l, w.mid), () => "");
          if (live && (await core.ctx.bridgeAlive(w.gateway, w.mid, live, now))) {
            const { start: _s, ...rest } = w;
            store.put({ ...rest, acked: true, next: now + PRE_ASK_MS });
          } else await end("error", { reason: "unstarted", text: BRIDGE_REASON.unstarted });
        } else {
          // 截止前问一次网关会话 (#790): 还在跑就续一个时限, 不说超时离线; 不在跑或问不到, 过了截止再醒来写出错
          const live = now - w.seen < CTX_BRIDGE_PUSH_QUIET_MS ? await svc.messages(w.gateway, w.agentId, scope).then((l) => sessionLive(l, w.mid), () => "") : "";
          const alive = !!live && (await core.ctx.bridgeAlive(w.gateway, w.mid, live, now));
          store.put({ ...w, next: now + (alive ? PRE_ASK_MS : ASK_LEAD_MS + 1000) });
        }
        continue;
      } else if (!core.ctx.bridgeLive(w.gateway, w.mid)) {
        await end();
        continue;
      }
      let doing = "";
      const pollDue = !w.done && (w.poll ?? w.next) <= now;
      const mediaDue = pending.length > 0 && (w.mediaAt ?? w.next) <= now;
      let mediaTries = w.mediaTries ?? 0;
      let mediaAt = w.mediaAt;
      let gone = false;
      if (mediaDue) {
        const left: PendingMedia[] = [];
        for (const k of await keepTurnMedia(svc, core, w.gateway, w.mid, pending)) {
          const m = pending.find((x) => mediaKey(x) === k.id)!;
          const since = m.since ?? now;
          if (k.retry && now - since < MEDIA_GIVE_UP_MS) left.push({ ...m, since });
          else if (!(await core.ctx.bridgeMore(w.gateway, w.mid, { op: "media", id: k.id, ...(k.file ? { file: k.file } : {}) }))) gone = true;
        }
        pending = left;
        mediaTries += 1;
        mediaAt = undefined;
        cur = { ...cur, media: pending };
        store.put(cur);
      }
      let done = !!w.done;
      let tries = w.tries;
      let idleAt: number | undefined;
      if (pollDue && !gone) {
        const list = await svc.messages(w.gateway, w.agentId, scope);
        const r = repliesAfter(list, w.cur);
        // 先记游标再发: 中途断了宁可少发一条, 不重复; 附件先存好再连同正文按原顺序接上卡, 暂时取不到的留着占位记进 media
        for (const m of r.replies) {
          const kept = await keepTurnMedia(svc, core, w.gateway, w.mid, m.media ?? []);
          for (const k of kept) if (k.retry && !pending.some((x) => mediaKey(x) === k.id)) pending.push({ ...(m.media ?? []).find((x) => mediaKey(x) === k.id)!, since: now });
          cur = { ...cur, cur: m.id, seen: now, media: pending };
          store.put(cur);
          if (!(await core.ctx.bridgeMore(w.gateway, w.mid, { op: "append", parts: fillMedia(turnParts([m]), kept) }))) {
            gone = true;
            break;
          }
        }
        // 逐条回调的网关不按 30 分钟静默停: 它还在跑就会再回调, 停了会把隔很久的回复丢掉 (#776); 不在跑时 final 丢了也不干等, 安静 2 分钟就落定
        const live = liveOf(list, cur.cur);
        const idle = !!w.push && !live;
        if (r.user || r.lost || w.final || (idle && now - cur.seen >= CTX_BRIDGE_IDLE_MS) || now - cur.seen >= (w.push ? CTX_BRIDGE_PUSH_QUIET_MS : CTX_BRIDGE_QUIET_MS)) done = true;
        else doing ||= live;
        if (idle) idleAt = cur.seen + CTX_BRIDGE_IDLE_MS;
        tries = r.replies.length ? 0 : w.tries + 1;
      }
      if (gone || (done && !pending.length)) {
        await end();
        continue;
      }
      if (!pollDue && !done) doing = w.doing ?? "";
      if (doing !== (w.doing ?? "") && (await core.ctx.bridgeDoing(w.gateway, w.mid, doing))) cur = { ...cur, doing };
      if (!pending.length) {
        mediaAt = undefined;
        mediaTries = 0;
      } else mediaAt ??= now + stepOf(mediaTries, MEDIA_STEPS_S);
      const poll = done ? undefined : pollDue ? Math.min(now + stepOf(tries, stepsOf(w)), idleAt ?? Infinity) : (w.poll ?? w.next);
      const next = Math.min(poll ?? Infinity, mediaAt ?? Infinity);
      store.put({ ...cur, media: pending, tries, errors: 0, poll, mediaAt, mediaTries, done, next });
    } catch (e) {
      const errors = w.errors + 1;
      if (errors >= MAX_ERRORS) {
        console.warn("桥接盯梢连续取不到, 停止:", e);
        await end();
      } else {
        // final 已到只差取最后几条: 按 1 分钟重取, 连续取不到就落定, 不按 5 分钟退避让卡转半小时
        const at = now + stepOf(w.tries + 1, w.final ? STEPS_S : stepsOf(w));
        const poll = w.done ? undefined : at;
        store.put({ ...cur, media: pending, errors, tries: w.tries + 1, poll, next: Math.min(poll ?? at, pending.length ? (cur.mediaAt ?? at) : at) });
      }
    }
  }
  await rearm(store, ctx, TIMER_BRIDGE);
}

/** 落定前 (#1350): 回合卡的中间版只在内存, 休眠丢了时按网关会话把这一回合的回复全部重新接上 (附件用卡上存好的, 没存的再存), 落定那一步写进库。 */
async function rebuildLost(svc: Svc, core: Core, w: BridgeWatch, scope: { accountId?: string; projectId?: string }): Promise<void> {
  const lost = await bridgeLost(core, w.gateway, w.mid);
  if (!lost) return;
  const list = await svc.messages(w.gateway, w.agentId, scope);
  const replies = turnReplies(list, listId(list, lost.from) || lost.from, listId(list, w.mid) || w.mid).filter((m) => !stillRunning(m));
  const parts: MsgCardPart[][] = [];
  for (const m of replies) {
    const media = m.media ?? [];
    const known = media.flatMap((x) => (lost.files[mediaKey(x)] ? [{ id: mediaKey(x), file: lost.files[mediaKey(x)]! }] : []));
    const kept = await keepTurnMedia(svc, core, w.gateway, w.mid, media.filter((x) => !lost.files[mediaKey(x)]));
    parts.push(fillMedia(turnParts([m]), [...known, ...kept]));
  }
  await bridgeRebuild(core, w.gateway, w.mid, parts);
}
