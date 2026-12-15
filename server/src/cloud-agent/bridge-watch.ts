import { CTX_BRIDGE_QUIET_MS, type CloudMedia } from "@hx-aioa/protocol";
import type { Core } from "../core";
import type { PluginContext } from "../plugins/sdk/types";
import { fillMedia, keepTurnMedia } from "./media";
import { mediaKey, repliesAfter, turnParts } from "./render";
import type { CloudAgentService } from "./service";
import { WatchStore, rearm, stepOf } from "./watch";

export const TIMER_BRIDGE = "cloud-agent:bridge";
// 退避封顶 60 秒 (#685: 封顶 120 秒时回复写完后最多晚 2 分钟才进群): 30 分钟没新回复约查 32 次; 有新回复回到第一档
const STEPS_S = [15, 30, 60] as const;
const MAX_ERRORS = 5;
// 首段带着待存的附件时第一次很快就取, 回合卡上的占位尽快换成图
const MEDIA_SOON_MS = 1000;
// 附件暂时取不到 (上游还在生成时回 404, 超时): 占位留着 "正在取", 按这个节奏再取, 从第一次取算起 10 分钟还取不到才写没取到
const MEDIA_STEPS_S = [5, 10, 20, 30, 60] as const;
export const MEDIA_GIVE_UP_MS = 10 * 60_000;

// 一回合的盯梢 (#681 方案 A): mid 是那次转发的网关消息 id (对上 ctx_bridge), cur 是上次发回群的那条回复 (游标, 重启后从它续), seen 是最近一条新回复的时间, media 是还没存成群文件的附件 (since 第一次取的时间);
// next 是 poll (下次取会话, 没有时同 next) 与 mediaAt (下次再取附件) 里早的那个; done 是回复已盯完, 只等附件取完再定稿
type PendingMedia = CloudMedia & { since?: number };
export type BridgeWatch = { id: string; next: number; uid: string; gateway: string; mid: string; agentId: string; accountId?: string; projectId?: string; cur: string; seen: number; tries: number; errors: number; media?: PendingMedia[]; mediaAt?: number; mediaTries?: number; poll?: number; done?: boolean };
export type BridgeWatchInput = Omit<BridgeWatch, "id" | "next" | "tries" | "errors">;
type Svc = Pick<CloudAgentService, "messages" | "direct" | "fetch">;

/** 回调首段发回后登记: 一回合一行 (同一次转发再登记覆盖), 只在登记, 发回新回复, 退避, 结束时写。 */
export async function watchBridge(store: WatchStore<BridgeWatch>, ctx: PluginContext, w: BridgeWatchInput, now = Date.now()): Promise<void> {
  store.put({ ...w, id: `${w.gateway}:${w.mid}`, next: now + (w.media?.length ? MEDIA_SOON_MS : stepOf(0, STEPS_S)), tries: 0, errors: 0 });
  await rearm(store, ctx, TIMER_BRIDGE);
}

/**
 * 闹钟到点: 先把待存的附件存成群文件换掉回合卡上的占位 (暂时取不到的留着占位退避再取, 10 分钟取不到才写没取到), 再逐条取会话, 游标之后写完的回复经 ctx.bridgeMore 按顺序接上回合卡 (#687, 每接一条先记游标, 不重复);
 * 碰到下一条用户消息, 30 分钟没新回复或游标对不上就不再取会话, 附件都有结果后停 (ctx.bridgeEnd); 回合已不在盯梢 (令牌结束) 或连续取不到立即停, 否则退避。
 */
export async function fireBridge(svcOf: (uid: string) => Svc, store: WatchStore<BridgeWatch>, ctx: PluginContext, now = Date.now()): Promise<void> {
  const core = ctx.core() as Core;
  for (const w of store.list().filter((x) => x.next <= now)) {
    const end = async () => {
      store.remove(w.id);
      await core.ctx.bridgeEnd(w.gateway, w.mid);
    };
    let cur = w;
    let pending: PendingMedia[] = w.media ?? [];
    try {
      if (!core.ctx.bridgeLive(w.gateway, w.mid)) {
        await end();
        continue;
      }
      const scope = w.accountId && w.projectId ? { accountId: w.accountId, projectId: w.projectId } : {};
      const svc = svcOf(w.uid);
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
      if (pollDue && !gone) {
        const r = repliesAfter(await svc.messages(w.gateway, w.agentId, scope), w.cur);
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
        if (r.user || r.lost || now - cur.seen >= CTX_BRIDGE_QUIET_MS) done = true;
        tries = r.replies.length ? 0 : w.tries + 1;
      }
      if (gone || (done && !pending.length)) {
        await end();
        continue;
      }
      if (!pending.length) {
        mediaAt = undefined;
        mediaTries = 0;
      } else mediaAt ??= now + stepOf(mediaTries, MEDIA_STEPS_S);
      const poll = done ? undefined : pollDue ? now + stepOf(tries, STEPS_S) : (w.poll ?? w.next);
      const next = Math.min(poll ?? Infinity, mediaAt ?? Infinity);
      store.put({ ...cur, media: pending, tries, errors: 0, poll, mediaAt, mediaTries, done, next });
    } catch (e) {
      const errors = w.errors + 1;
      if (errors >= MAX_ERRORS) {
        console.warn("桥接盯梢连续取不到, 停止:", e);
        await end();
      } else {
        const next = now + stepOf(w.tries + 1, STEPS_S);
        store.put({ ...cur, media: pending, errors, tries: w.tries + 1, poll: w.done ? undefined : next, next: Math.min(next, pending.length ? (cur.mediaAt ?? next) : next) });
      }
    }
  }
  await rearm(store, ctx, TIMER_BRIDGE);
}
