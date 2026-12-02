import type { ViewScalar } from "./plugin-view";

/**
 * 实时通知 (#223): 带 data.live 的事件按 dedupeKey 原地更新同一条系统通知 (进度, 倒计时, 常驻)。
 * 只由服务端填写 (插件 ctx.notify), 外部写入 /events 不解析它。
 */
export type LiveInfo = {
  // 还在进行: 安卓常驻 (划不掉); 结束时同一个 key 再发一条 ongoing 为 false 的
  ongoing: boolean;
  progress?: { value: number; max: number };
  // 倒计时到这个时刻 (毫秒), 安卓状态栏读秒
  until?: number;
  // 这次更新不响铃不弹横幅, 也不走离线推送, 只经长连更新已有通知
  silent?: boolean;
};

/** 通知按钮直接调插件界面动作 (POST plugin-view/{plugin}/{view}, call 为按钮 id); 只由服务端填写。 */
export type ActTarget = { plugin: string; view: string; args?: Record<string, ViewScalar> };

// 一条通知最多几个按钮 (安卓系统上限是 3)
export const MAX_LIVE_ACTIONS = 3;
export const MAX_LIVE_LABEL = 20;
const MAX_PROGRESS = 1_000_000;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const int = (v: unknown, max: number): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= max;

/** 校验插件给的 live; 合法返回 null。 */
export function checkLive(v: unknown): string | null {
  if (!isObj(v) || typeof v.ongoing !== "boolean") return "live 要有 ongoing (布尔)";
  if (v.progress !== undefined) {
    const p = v.progress;
    if (!isObj(p) || !int(p.max, MAX_PROGRESS) || p.max === 0 || !int(p.value, p.max)) return "live.progress 要是 { value, max } 整数, 0 <= value <= max, max > 0";
  }
  if (v.until !== undefined && !int(v.until, Number.MAX_SAFE_INTEGER)) return "live.until 要是毫秒时刻";
  if (v.silent !== undefined && typeof v.silent !== "boolean") return "live.silent 要是布尔";
  return null;
}
