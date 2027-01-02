import { CTX_BRIDGE_TIMEOUT_MS, gatewayAlias, gatewayRunAt, type CloudMessage, type GatewayRunSrc } from "@hx-aioa/protocol";
import type { Core } from "../core";
import { turnSegs } from "../ctx/turn-seg";
import type { BridgeWatch } from "./bridge-watch";
import { fillMedia, keepTurnMedia, type MediaSvc } from "./media";
import { mediaKey, turnParts } from "./render";
import type { WatchStore } from "./watch";

// 盯梢接段与取不到 (#2350 P5, 切点 cloud-agent.bridge.watch 的 core 里): 接上卡才推游标, 每接一段推 ctx_turn; 连续取不到标疑似掉线, 不静默停
// 连续这么多次取不到写上 "疑似掉线" 并按兜底节奏再取; 从第一次取不到起过了回合时限 (31 分钟) 仍取不到才把回合写出错
export const UNREACH_AFTER = 5;
export const TURN_UNREACH = `疑似掉线: 连续 ${UNREACH_AFTER} 次取不到网关会话, 还在重试`;
type Pending = NonNullable<BridgeWatch["media"]>;

/**
 * 游标之后写完的回复按顺序接上卡: 附件先存好再连同正文接上, 暂时取不到的留占位记进 pending; 每接上一条才记游标 (写进盯梢行) 并推成段;
 * 没接上 (bridgeMore 抛错) 原样抛出, 游标停在上一条, 下一轮从它重接 (卡按上游消息 id 去重, 不重复); 回合已不在盯梢返回 gone。
 */
export async function appendReplies(svc: MediaSvc, store: WatchStore<BridgeWatch>, core: Core, w: BridgeWatch, cur: BridgeWatch, pending: Pending, replies: CloudMessage[], now: number): Promise<{ cur: BridgeWatch; gone: boolean }> {
  for (const m of replies) {
    const kept = await keepTurnMedia(svc, core, w.gateway, w.mid, m.media ?? []);
    for (const k of kept) if (k.retry && !pending.some((x) => mediaKey(x) === k.id)) pending.push({ ...(m.media ?? []).find((x) => mediaKey(x) === k.id)!, since: now });
    const parts = fillMedia(turnParts([m]), kept);
    if (parts.length && !(await core.ctx.bridgeMore(w.gateway, w.mid, { op: "append", parts, ids: [m.id] }))) return { cur, gone: true };
    cur = { ...cur, cur: m.id, seen: now, media: pending };
    store.put(cur);
    if (parts.length) await turnSegs(core, w.gateway, w.mid, [{ id: m.id, parts }], now).catch((e: unknown) => console.warn("回合段推送失败:", e));
  }
  return { cur, gone: false };
}

// 记回合事实; 记不上 (转发行没了) 不影响盯梢
const fact = (core: Core, w: Pick<BridgeWatch, "gateway" | "mid">, f: Parameters<Core["ctx"]["store"]["bm"]["fact"]>[1]): void => {
  const store = core.ctx.store as Core["ctx"]["store"] | undefined;
  const b = store?.bridgeByMid(w.gateway, w.mid);
  if (b) store!.bm.fact(b, f);
};

// 盯梢见网关仍在跑时隔多久推一帧在线状态续上心跳 (#2403): 两端在心跳后 31 + 2 分钟自己隐藏, 10 分钟一帧续得上;
// 只在盯梢本来就醒着的那一轮里推 (不多醒, 不多一次请求), 每个在跑回合每小时最多 6 帧
export const BEAT_PUSH_MS = 10 * 60_000;

/**
 * 取到了会话: 记心跳 (上游在跑时) 与这次问到了 (清掉疑似掉线); running 不知道 (没有进行中的块, 网关忙闲没问或问不清, #2403) 时不写, 免得把过渡消息后的回合读成已完成。
 * unsure 是这一轮问网关忙闲问不清 (#2403 三态 unknown), 问清了或没问 (刚接上新回复) 就清掉。
 * 进出问不清, 或网关说在跑而上次推帧已过 BEAT_PUSH_MS, 重算本群在线状态推一帧: 两端 "确认中" 与长任务的 "工作中" 跟着推送即时变, 不靠轮询。
 */
export async function watchHeard(core: Core, w: Pick<BridgeWatch, "gateway" | "mid">, running: boolean | undefined, now: number, unsure = false): Promise<void> {
  const store = core.ctx.store as Core["ctx"]["store"] | undefined;
  const b = store?.bridgeByMid(w.gateway, w.mid);
  if (!b) return;
  const was = store!.bm.factsOf(b);
  const push = !!was.unsure !== unsure || (!!running && now - Math.max(was.pushed ?? 0, b.done, b.at) >= BEAT_PUSH_MS);
  store!.bm.fact(b, { probe: { at: now, ok: true, ...(running === undefined ? {} : { running }) }, ...(running ? { beat: now } : {}), unsure: unsure ? (was.unsure ?? now) : undefined, ...(push ? { pushed: now } : {}) });
  if (!push) return;
  try {
    await core.ctx.refreshWork(b.room, now);
  } catch (e) {
    console.warn("桥接工作状态推帧失败:", e); // 状态显示出错不影响盯梢
  }
}

/**
 * 取不到: "done" 是网关已报 final 只差取最后几条, 照旧落定 (卡上已有的就是全部能拿到的); "end" 是过了回合时限要写出错;
 * "stale" 是该写上疑似掉线 (已记事实并改卡上动态, 不写库); 其余 "retry"。
 */
export async function watchMissed(core: Core, w: BridgeWatch, errors: number, failAt: number, now: number): Promise<"done" | "end" | "stale" | "retry"> {
  if (errors < UNREACH_AFTER) return "retry";
  if (w.final) return "done";
  if (now - failAt >= CTX_BRIDGE_TIMEOUT_MS) return "end";
  fact(core, w, { probe: { at: now, ok: false } });
  if (w.doing !== TURN_UNREACH) await core.ctx.bridgeDoing(w.gateway, w.mid, TURN_UNREACH).catch(() => false);
  return "stale";
}

/**
 * 冷行 (回收后推出, 还没取到过会话) 取不到时, 会话还在不在 (#2403 二): loai_* 别名只在 BotArk 进程内映射到真实会话, 网关重启后历史取不到, 列表里也没有 (三态 none);
 * 回收前已安静过回合时限的, 问一次会话列表, none 就按安静落定 (同 idle), 不再每次回收后从头退避 (取不到的次数与起点只在内存, 一直回收就永远到不了时限)。
 */
export async function coldGone(svc: GatewayRunSrc, w: Pick<BridgeWatch, "cold" | "gateway" | "accountId" | "projectId" | "seen">, now: number): Promise<boolean> {
  if (!w.cold || !gatewayAlias(w.projectId) || now - w.seen < CTX_BRIDGE_TIMEOUT_MS) return false;
  return (await gatewayRunAt(svc, w.gateway, w.accountId, w.projectId).catch(() => null))?.run === "none";
}
