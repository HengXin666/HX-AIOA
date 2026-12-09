import { kitToast } from "../kit/feedback";

const FORBIDDEN = /hark_forbidden|Hark API error 403|Hark 拒绝了请求/i;
// Hark 的 403 多半是出口 IP 被拦, 提示里直接说怎么办
export const err = (e: unknown) => {
  const m = e instanceof Error ? e.message : String(e);
  kitToast.error(FORBIDDEN.test(m) ? 'Hark 拒绝了请求 (403), 多半是出口 IP 被拦了, 到右栏点 "随机换一个可用 IP" 再试' : m);
};

const pad = (n: number) => String(n).padStart(2, "0");
/** 时间戳 -> "11-29 18:30"; 今天只显示时分。 */
export function when(ms?: number): string {
  if (!ms) return "";
  const d = new Date(ms);
  const now = new Date();
  const hm = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  return d.toDateString() === now.toDateString() ? hm : `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${hm}`;
}

const UNITS: Array<[number, string]> = [
  [1e9, "B"],
  [1e6, "M"],
  [1e3, "K"],
];
/** 额度数值缩写: 1234567 -> 1.2M。 */
export function short(n: number): string {
  for (const [v, u] of UNITS) if (Math.abs(n) >= v) return `${(n / v).toFixed(1).replace(/\.0$/, "")}${u}`;
  return String(Math.round(n * 10) / 10);
}

// Agent 状态的显示: 远端的状态字符串不固定, 只认几类常见词
export type Tone = "success" | "warning" | "destructive" | "muted" | "info";
export function statusTone(s?: string): Tone {
  const v = (s ?? "").toLowerCase();
  if (/run|work|busy|think|生成|执行/.test(v)) return "info";
  if (/err|fail|错误|失败/.test(v)) return "destructive";
  if (/wait|pend|queue|等待/.test(v)) return "warning";
  if (/idle|online|ready|空闲|在线|done/.test(v)) return "success";
  return "muted";
}

/** 去掉一项, 返回新集合 (状态不原地改)。 */
export function without(s: Set<string>, id: string): Set<string> {
  const next = new Set(s);
  next.delete(id);
  return next;
}
