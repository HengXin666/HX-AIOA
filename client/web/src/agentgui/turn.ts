// 一轮是否还在跑, 以及失败时给用户看的错误。ACP 的轮 (reduce.ts) 是主来源, 会话状态兜底:
// 探针已把会话记为 error / closed (回合报错, 进程退出, 探针重启) 而这一轮的回包丢了时, 不能一直显示 "工作中"
import { errorResetAt } from "./limits";
import type { Item, Turn } from "./reduce";
import { STOP_LOST, STOPPED_REASONS, TOOL_INTERRUPTED, TOOL_OPEN, TXT_AGENT_EXITED, TXT_CONN_LOST, TXT_STOPPING } from "./timeline-const";
import type { SessionInfo } from "./types";

const AUTH_PREFIX = "auth_required";
const USAGE_PREFIX = "usage_limit: ";
const ENDED = new Set(["error", "closed"]);

type Info = Pick<SessionInfo, "state" | "updated" | "err" | "stopping" | "errInfo"> | undefined;
// 连接层的状态: lost = 断线超过 CONN_LOST_MS 还没连回
export type Link = { lost?: boolean };

export function turnRunning(last: Turn | undefined, info: Info): boolean {
  if (!last) return info?.state === "running" || info?.state === "starting";
  if (!last.running) return false;
  // 会话在这一轮开始之后变成 error / closed: 这一轮已经结束
  return !(info && ENDED.has(info.state) && (info.updated ?? 0) >= (last.start ?? 0));
}

// resetAt: 额度用完时探针从错误文本解析出的恢复时间 (info.errInfo.resetAt, 毫秒)
export type TurnError = { title: string; msg: string; code?: string; resetAt?: number; usage?: boolean };

// 最后一轮失败的原因: 时间线里的 ACP 错误优先, 否则用会话的 err; 未登录交给登录卡, 不在这里报
export function turnError(last: Turn | undefined, info: Info): TurnError | null {
  if (last && turnRunning(last, info)) return null;
  if (last?.stop && STOPPED_REASONS.has(last.stop)) return null;
  const item = last ? [...last.items].reverse().find((i) => i.t === "error") : undefined;
  const fromItem = item?.t === "error" ? item : undefined;
  const raw = fromItem?.msg || (info?.state === "error" ? info.err : "") || "";
  if (!raw || raw.startsWith(AUTH_PREFIX)) return null;
  if (!fromItem && info?.state !== "error") return null;
  // 会话的错误只算给当时还在跑的一轮: 已结束的轮之后进程退出 (空闲超时等) 不报 "这一轮出错了"
  if (!fromItem && last && !last.running) return null;
  const usage = raw.startsWith(USAGE_PREFIX) || errorResetAt(fromItem?.data) !== undefined || /insufficient.?(balance|credit)|usage.?limit|quota|\b429\b|额度|限额/i.test(raw);
  const msg = raw.startsWith(USAGE_PREFIX) ? raw.slice(USAGE_PREFIX.length) : raw;
  // 恢复时间: 探针从错误文本解析的优先, 其次 Claude Code 错误 data 里的 rateLimit.resetsAt
  const resetAt = usage ? info?.errInfo?.resetAt ?? errorResetAt(fromItem?.data) : undefined;
  return { title: usage ? "额度不足, 这一轮没有完成" : "这一轮出错了", msg, code: fromItem?.code !== undefined ? String(fromItem.code) : undefined, ...(resetAt ? { resetAt } : {}), ...(usage ? { usage } : {}) };
}

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const pad = (n: number) => String(n).padStart(2, "0");

/** 额度恢复时间的说明: "预计 今天 18:00 恢复 (约 2 小时 30 分钟后)"; 已过就说可以重试 */
export function resetText(at: number, now = Date.now()): string {
  const left = at - now;
  if (left <= 0) return "额度应该已经恢复, 可以重试";
  const d = new Date(at);
  const n = new Date(now);
  const hm = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const same = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  const tomorrow = new Date(now + DAY);
  const day = same(d, n) ? "今天" : same(d, tomorrow) ? "明天" : `${d.getMonth() + 1}月${d.getDate()}日`;
  const h = Math.floor(left / HOUR);
  const m = Math.ceil((left % HOUR) / MIN);
  const rel = left >= 2 * DAY ? `${Math.round(left / DAY)} 天` : h > 0 ? `${h} 小时${m > 0 && m < 60 ? ` ${m} 分钟` : ""}` : `${Math.max(1, m)} 分钟`;
  return `预计 ${day} ${hm} 恢复 (约 ${rel}后)`;
}

// 已结束 (断线, 出错) 的轮里还开着的工具不再转圈: 标成中断。只改显示, 连回来后按探针补的帧照实
function closeOpen(items: Item[]): Item[] {
  return items.map((it) => (it.t === "tool" && TOOL_OPEN.has(it.tool.status) ? { ...it, tool: { ...it.tool, status: TOOL_INTERRUPTED } } : it));
}

// 给时间线用: 按会话状态已结束的最后一轮补上结束 (和会话的错误), 其余轮保持原引用;
// 还在跑的一轮: 断线时停掉计时并说明, 发了停止还没收尾时标 "正在停止"
export function settle(turns: Turn[], info: Info, link: Link = {}): Turn[] {
  const out = settleInfo(turns, info);
  const last = out[out.length - 1];
  if (!last?.running) return out;
  if (link.lost) return [...out.slice(0, -1), { ...last, running: false, stop: STOP_LOST, items: [...closeOpen(last.items), { t: "warn", key: `${last.key}-lost`, text: TXT_CONN_LOST }] }];
  if (info?.stopping) return [...out.slice(0, -1), { ...last, items: [...last.items, { t: "warn", key: `${last.key}-stopping`, text: TXT_STOPPING }] }];
  return out;
}

function settleInfo(turns: Turn[], info: Info): Turn[] {
  const last = turns[turns.length - 1];
  if (last && !last.running) return exited(turns, last, info);
  if (!last || turnRunning(last, info)) return turns;
  const err = info?.state === "error" && info.err && !info.err.startsWith(AUTH_PREFIX) && !last.items.some((i) => i.t === "error") ? info.err : "";
  const items = err ? [...closeOpen(last.items), { t: "error" as const, key: `${last.key}-session-error`, msg: err }] : closeOpen(last.items);
  return [...turns.slice(0, -1), { ...last, items, running: false, stop: info?.state === "error" ? "error" : last.stop, end: info?.updated }];
}

// 一轮结束之后 Agent 进程才退出 (空闲超时, 被杀): 只留一行中性说明, 不当成这一轮出错
function exited(turns: Turn[], last: Turn, info: Info): Turn[] {
  if (!info || !ENDED.has(info.state) || (info.updated ?? 0) <= (last.end ?? last.start ?? 0)) return turns;
  if (info.err?.startsWith(AUTH_PREFIX) || last.stop === "error" || last.items.some((i) => i.t === "error")) return turns;
  return [...turns.slice(0, -1), { ...last, items: [...last.items, { t: "note", key: `${last.key}-exited`, text: TXT_AGENT_EXITED }] }];
}
