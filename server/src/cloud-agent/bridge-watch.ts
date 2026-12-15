import { CTX_BRIDGE_QUIET_MS, type CloudMedia } from "@hx-aioa/protocol";
import type { Core } from "../core";
import type { PluginContext } from "../plugins/sdk/types";
import { keepMedia, replyParts } from "./media";
import { repliesAfter } from "./render";
import type { CloudAgentService } from "./service";
import { WatchStore, rearm, stepOf } from "./watch";

export const TIMER_BRIDGE = "cloud-agent:bridge";
// 退避封顶 60 秒 (#685: 封顶 120 秒时回复写完后最多晚 2 分钟才进群): 30 分钟没新回复约查 32 次; 有新回复回到第一档
const STEPS_S = [15, 30, 60] as const;
const MAX_ERRORS = 5;
// 首段带着待存的附件时第一次很快就取, 图片紧跟正文进群
const MEDIA_SOON_MS = 1000;

// 一回合的盯梢 (#681 方案 A): mid 是那次转发的网关消息 id (对上 ctx_bridge), cur 是上次发回群的那条回复 (游标, 重启后从它续), seen 是最近一条新回复的时间, media 是首段里还没存成群文件的附件
export type BridgeWatch = { id: string; next: number; uid: string; gateway: string; mid: string; agentId: string; accountId?: string; projectId?: string; cur: string; seen: number; tries: number; errors: number; media?: CloudMedia[] };
export type BridgeWatchInput = Omit<BridgeWatch, "id" | "next" | "tries" | "errors">;
type Svc = Pick<CloudAgentService, "messages" | "direct" | "fetch">;

/** 回调首段发回后登记: 一回合一行 (同一次转发再登记覆盖), 只在登记, 发回新回复, 退避, 结束时写。 */
export async function watchBridge(store: WatchStore<BridgeWatch>, ctx: PluginContext, w: BridgeWatchInput, now = Date.now()): Promise<void> {
  store.put({ ...w, id: `${w.gateway}:${w.mid}`, next: now + (w.media?.length ? MEDIA_SOON_MS : stepOf(0, STEPS_S)), tries: 0, errors: 0 });
  await rearm(store, ctx, TIMER_BRIDGE);
}

/**
 * 闹钟到点: 逐条取会话, 游标之后写完的回复经 ctx.bridgeMore 按顺序发回群 (附件存成群文件随后发, 每发一条先记游标, 不重复);
 * 碰到下一条用户消息, 30 分钟没新回复, 游标对不上, 回合已不在盯梢 (令牌结束) 或连续取不到就停 (ctx.bridgeEnd), 否则退避。
 */
export async function fireBridge(svcOf: (uid: string) => Svc, store: WatchStore<BridgeWatch>, ctx: PluginContext, now = Date.now()): Promise<void> {
  const core = ctx.core() as Core;
  for (const w of store.list().filter((x) => x.next <= now)) {
    const end = async () => {
      store.remove(w.id);
      await core.ctx.bridgeEnd(w.gateway, w.mid);
    };
    let cur = w;
    try {
      if (!core.ctx.bridgeLive(w.gateway, w.mid)) {
        await end();
        continue;
      }
      const scope = w.accountId && w.projectId ? { accountId: w.accountId, projectId: w.projectId } : {};
      const svc = svcOf(w.uid);
      if (w.media?.length) {
        // 先清掉再发: 中途断了宁可少一张, 不重复
        cur = { ...cur, media: [] };
        store.put(cur);
        const kept = await keepMedia(svc, core, w.gateway, w.mid, w.media);
        await core.ctx.bridgeMore(w.gateway, w.mid, kept.marks.join("\n"), kept.files);
      }
      const r = repliesAfter(await svc.messages(w.gateway, w.agentId, scope), w.cur);
      let gone = false;
      // 先记游标再发: 中途断了宁可少发一条, 不重复
      for (const m of r.replies) {
        cur = { ...cur, cur: m.id, seen: now };
        store.put(cur);
        const part = await replyParts(svc, core, w.gateway, w.mid, [m]);
        if (!(await core.ctx.bridgeMore(w.gateway, w.mid, part.text, part.files))) {
          gone = true;
          break;
        }
      }
      if (gone || r.user || r.lost || now - cur.seen >= CTX_BRIDGE_QUIET_MS) {
        await end();
        continue;
      }
      const tries = r.replies.length ? 0 : w.tries + 1;
      store.put({ ...cur, tries, errors: 0, next: now + stepOf(tries, STEPS_S) });
    } catch (e) {
      const errors = w.errors + 1;
      if (errors >= MAX_ERRORS) {
        console.warn("桥接盯梢连续取不到, 停止:", e);
        await end();
      } else store.put({ ...cur, errors, tries: w.tries + 1, next: now + stepOf(w.tries + 1, STEPS_S) });
    }
  }
  await rearm(store, ctx, TIMER_BRIDGE);
}
