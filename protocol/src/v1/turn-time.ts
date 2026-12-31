import type { MsgCardTimes } from "./chat-ext";

// 回合卡的用时与相对时间 (#712), 从 chat-ext.ts 拆出 (文件行数); chat-ext 原样转出这些名字
const TOOK_UNITS: [number, string][] = [[3_600_000, "小时"], [60_000, "分"], [1000, "秒"]];
/** 用时: "2 分 39 秒", 不到 1 秒写 "1 秒"。 */
export function turnTook(ms: number): string {
  let rest = Math.max(1000, ms);
  const out: string[] = [];
  for (const [unit, name] of TOOK_UNITS) {
    const n = Math.floor(rest / unit);
    if (n || out.length) out.push(`${n} ${name}`);
    rest -= n * unit;
    if (out.length === 2) break;
  }
  return out.filter((x) => !x.startsWith("0 ")).join(" ");
}

// 卡上的时间 (#712): 卡头 "更新于 <时间>", 每段左上角一个淡色时间; 1 分钟内写刚刚, 1 小时内写几分钟前, 再久由两端按本地时区写 HH:mm (同消息时间)
export const TURN_UPDATED = "更新于";
export const TURN_JUST = "刚刚";
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
/** 相对时间: 1 分钟内 "刚刚", 1 小时内 "N 分钟前"; 更久返回空串, 调用方写钟点。 */
export function turnAgo(at: number, now: number): string {
  const d = Math.max(0, now - at);
  return d < MINUTE ? TURN_JUST : d < HOUR ? `${Math.floor(d / MINUTE)} 分钟前` : "";
}
/** 写不写 "更新 X": 改动与出现不在同一分钟才写 (同一分钟里的 "更新" 是噪音); 两端每段左上角的时间都按它。 */
export const turnEdited = (t: MsgCardTimes): boolean => !!t.at && !!t.upd && Math.floor(t.upd / MINUTE) !== Math.floor(t.at / MINUTE);
/** 一项的时间: 改过的取 upd, 否则 at。 */
export const turnStamp = (t: MsgCardTimes): number | undefined => t.upd ?? t.at;
