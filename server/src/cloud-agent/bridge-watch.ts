import { CTX_BRIDGE_QUIET_MS, type CloudAgent, type CloudMedia } from "@hx-aioa/protocol";
import type { Core } from "../core";
import type { PluginContext } from "../plugins/sdk/types";
import { fillMedia, keepTurnMedia } from "./media";
import { liveOf, repliesAfter, turnParts } from "./render";
import type { CloudAgentService } from "./service";
import { WatchStore, rearm, stepOf } from "./watch";

export const TIMER_BRIDGE = "cloud-agent:bridge";
// 退避封顶 60 秒 (#685: 封顶 120 秒时回复写完后最多晚 2 分钟才进群): 30 分钟没新回复约查 32 次; 有新回复回到第一档
const STEPS_S = [15, 30, 60] as const;
const MAX_ERRORS = 5;
// 首段带着待存的附件时第一次很快就取, 回合卡上的占位尽快换成图
const MEDIA_SOON_MS = 1000;
// 上游此刻在做什么 (#712): 回合没落定时每隔这么久问一次网关的 Agent 动态 (一次 GET), 变了才改卡与在线状态
export const BRIDGE_LIVE_MS = 5000;

// 一回合的盯梢 (#681 方案 A): mid 是那次转发的网关消息 id (对上 ctx_bridge), cur 是上次发回群的那条回复 (游标, 重启后从它续), seen 是最近一条新回复的时间, media 是首段里还没存成群文件的附件
// pre (#712): 转发后回调前只看动态, 不取回复; due 是下次取回复的时间 (next 取它与下次看动态的较早者); doing 是上次写上去的动态
export type BridgeWatch = { id: string; next: number; uid: string; gateway: string; mid: string; agentId: string; accountId?: string; projectId?: string; cur: string; seen: number; tries: number; errors: number; media?: CloudMedia[]; pre?: boolean; due?: number; doing?: string };
export type BridgeWatchInput = Omit<BridgeWatch, "id" | "next" | "tries" | "errors" | "pre" | "due" | "doing">;
export type BridgePreInput = Pick<BridgeWatch, "uid" | "gateway" | "mid" | "agentId" | "accountId" | "projectId">;
type Svc = Pick<CloudAgentService, "messages" | "direct" | "fetch"> & Partial<Pick<CloudAgentService, "agent">>;

const idOf = (gateway: string, mid: string) => `${gateway}:${mid}`;
const nextOf = (due: number, now: number) => Math.min(due, now + BRIDGE_LIVE_MS);

/** 回调首段发回后登记: 一回合一行 (同一次转发再登记覆盖, 转发时登记的 pre 行升成盯梢, 动态接着用), 只在登记, 发回新回复, 退避, 结束时写。 */
export async function watchBridge(store: WatchStore<BridgeWatch>, ctx: PluginContext, w: BridgeWatchInput, now = Date.now()): Promise<void> {
  const id = idOf(w.gateway, w.mid);
  const doing = store.list().find((x) => x.id === id)?.doing;
  const due = now + (w.media?.length ? MEDIA_SOON_MS : stepOf(0, STEPS_S));
  store.put({ ...w, id, due, next: nextOf(due, now), tries: 0, errors: 0, ...(doing ? { doing } : {}) });
  await rearm(store, ctx, TIMER_BRIDGE);
}

/** 桥接转发发出后登记 (#712): 回调前也每隔 BRIDGE_LIVE_MS 看一次上游动态; 不是桥接的发送第一次到点就丢掉。 */
export async function preWatchBridge(store: WatchStore<BridgeWatch>, ctx: PluginContext, w: BridgePreInput, now = Date.now()): Promise<void> {
  const id = idOf(w.gateway, w.mid);
  if (store.list().some((x) => x.id === id)) return;
  store.put({ ...w, id, cur: "", seen: now, tries: 0, errors: 0, pre: true, due: Number.MAX_SAFE_INTEGER, next: now + BRIDGE_LIVE_MS });
  await rearm(store, ctx, TIMER_BRIDGE);
}

/** 网关的 Agent 动态是不是这一回合的: 忙, 有动态, 账号与对话 (给了的) 对得上。 */
export function agentDoing(a: CloudAgent | null, w: Pick<BridgeWatch, "accountId" | "projectId">): string {
  if (!a || a.status !== "busy" || !a.activity) return "";
  if (w.accountId && a.accountId && a.accountId !== w.accountId) return "";
  if (w.projectId && a.sessionId && a.sessionId !== w.projectId) return "";
  return a.activity;
}

/**
 * 闹钟到点: 先看上游动态 (#712, 变了经 ctx.bridgeDoing 写到回合卡与在线状态); 盯梢中且到了取回复的点, 先把首段附件存成群文件换掉占位, 再逐条取会话, 游标之后写完的回复经 ctx.bridgeMore 按顺序接上回合卡 (#687, 每接一条先记游标, 不重复);
 * 碰到下一条用户消息, 30 分钟没新回复, 游标对不上, 回合已不在盯梢 (令牌结束) 或连续取不到就停 (ctx.bridgeEnd), 否则退避。pre 行回合落定或超时就停。
 */
export async function fireBridge(svcOf: (uid: string) => Svc, store: WatchStore<BridgeWatch>, ctx: PluginContext, now = Date.now()): Promise<void> {
  const core = ctx.core() as Core;
  for (const w of store.list().filter((x) => x.next <= now)) {
    const end = async (state: "done" | "error" = "done") => {
      store.remove(w.id);
      await core.ctx.bridgeEnd(w.gateway, w.mid, state);
    };
    let cur = w;
    const due = w.due ?? w.next;
    try {
      if (w.pre) {
        // 回调已到 (盯梢接手前的空隙) 或失败: 只丢 pre 行; 转发记录还开着却过了时限: 回合卡写出错
        if (!core.ctx.bridgeOpen(w.gateway, w.mid)) {
          if (core.ctx.bridgeStale(w.gateway, w.mid, now)) await end("error");
          else store.remove(w.id);
          continue;
        }
      } else if (!core.ctx.bridgeLive(w.gateway, w.mid)) {
        await end();
        continue;
      }
      const scope = w.accountId && w.projectId ? { accountId: w.accountId, projectId: w.projectId } : {};
      const svc = svcOf(w.uid);
      let doing = agentDoing(svc.agent ? await svc.agent(w.gateway, w.agentId).catch(() => null) : null, w);
      if (!w.pre && due <= now) {
        if (w.media?.length) {
          // 先清掉再换: 中途断了占位留着 (定稿时写取不到), 不重复存
          cur = { ...cur, media: [] };
          store.put(cur);
          for (const k of await keepTurnMedia(svc, core, w.gateway, w.mid, w.media)) await core.ctx.bridgeMore(w.gateway, w.mid, { op: "media", id: k.id, ...(k.file ? { file: k.file } : {}) });
        }
        const list = await svc.messages(w.gateway, w.agentId, scope);
        const r = repliesAfter(list, w.cur);
        let gone = false;
        // 先记游标再发: 中途断了宁可少发一条, 不重复; 附件先存好再连同正文按原顺序接上卡
        for (const m of r.replies) {
          cur = { ...cur, cur: m.id, seen: now };
          store.put(cur);
          const parts = fillMedia(turnParts([m]), await keepTurnMedia(svc, core, w.gateway, w.mid, m.media ?? []));
          if (!(await core.ctx.bridgeMore(w.gateway, w.mid, { op: "append", parts }))) {
            gone = true;
            break;
          }
        }
        if (gone || r.user || r.lost || now - cur.seen >= CTX_BRIDGE_QUIET_MS) {
          await end();
          continue;
        }
        doing ||= liveOf(list, cur.cur);
        const tries = r.replies.length ? 0 : w.tries + 1;
        const at = now + stepOf(tries, STEPS_S);
        cur = { ...cur, tries, errors: 0, due: at };
      }
      if (doing !== (w.doing ?? "") && (await core.ctx.bridgeDoing(w.gateway, w.mid, doing))) cur = { ...cur, doing };
      store.put({ ...cur, next: nextOf(cur.due ?? due, now) });
    } catch (e) {
      const errors = w.errors + 1;
      if (errors >= MAX_ERRORS) {
        console.warn("桥接盯梢连续取不到, 停止:", e);
        await end();
      } else {
        const at = w.pre ? due : now + stepOf(w.tries + 1, STEPS_S);
        store.put({ ...cur, errors, tries: w.tries + 1, due: at, next: nextOf(at, now) });
      }
    }
  }
  await rearm(store, ctx, TIMER_BRIDGE);
}
