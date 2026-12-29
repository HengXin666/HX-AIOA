import type { AvatarShown } from "./avatar";
import type { CloudAgentGroup, CloudQuotaAccount, CloudQuotaMeter } from "./plugin-cloud-agent";
import { PATH_CLOUD_AGENT_GATEWAY, PATH_CLOUD_AGENT_PROJECTS } from "./plugin-cloud-agent";

// 云 Agent 按账号组织 (#187): 一个账号 = 唯一 id + 邮箱 + 名称, 下面分聊天对话 (kind main) 与项目对话。
// 名称与分组都存在云端 (按邮箱匹配), AIOA 只做引用, 不另存。账号只开放两种操作: 查额度, 随机换一个可用 IP
export const PATH_CLOUD_AGENT_ACCOUNTS = `${PATH_CLOUD_AGENT_GATEWAY}/accounts`;
export const PATH_CLOUD_AGENT_ACCOUNT = `${PATH_CLOUD_AGENT_ACCOUNTS}/{accountId}`;
export const PATH_CLOUD_AGENT_ACCOUNT_QUOTA = `${PATH_CLOUD_AGENT_ACCOUNT}/quota`;
// 一批账号的额度 (#1571): ?ids=a,b 最多 CLOUD_QUOTA_BATCH_MAX 个; 服务端照单个接口逐个取 (同一份 Hub 缓存, 同时最多 CLOUD_QUOTA_BATCH_CONCURRENCY 个打网关),
// 每个账号给读数或 failed (单个接口会回的错误文字); 侧栏补齐过期额度时一批一个请求, 不再一个账号一个 DO 请求
export const PATH_CLOUD_AGENT_ACCOUNT_QUOTAS = `${PATH_CLOUD_AGENT_GATEWAY}/account-quotas`;
export const QUERY_CLOUD_AGENT_ACCOUNT_IDS = "ids";
export const CLOUD_QUOTA_BATCH_MAX = 8;
export const CLOUD_QUOTA_BATCH_CONCURRENCY = 2;
export type CloudAccountQuotaItem = CloudAccountQuota & { failed?: string };
export type CloudAccountQuotas = { quotas: CloudAccountQuotaItem[] };
export const PATH_CLOUD_AGENT_ACCOUNT_PROXY = `${PATH_CLOUD_AGENT_ACCOUNT}/proxy`;
export const PATH_CLOUD_AGENT_ACCOUNT_PROXY_ROTATE = `${PATH_CLOUD_AGENT_ACCOUNT_PROXY}/rotate`;
// 新建项目对话: POST 到账号的项目列表
export const PATH_CLOUD_AGENT_ACCOUNT_PROJECTS = PATH_CLOUD_AGENT_PROJECTS;
// 删除一个项目对话 (云端不可恢复)
export const PATH_CLOUD_AGENT_ACCOUNT_PROJECT = `${PATH_CLOUD_AGENT_PROJECTS}/{projectId}`;
// 让云端盯一个会话的实时动态 (思考 / 调用工具等), 结果走事件流 snapshot 的 activity; 不给 projectId 时盯正在工作的那个
export const PATH_CLOUD_AGENT_ACCOUNT_WATCH = `${PATH_CLOUD_AGENT_ACCOUNT}/watch`;
// 发出去的消息与完成情况 (由云端回调更新), 页面拿它显示 "进行中"
export const PATH_CLOUD_AGENT_RUNS = `${PATH_CLOUD_AGENT_GATEWAY}/runs`;

// 没有分组或分组在云端已不存在的账号归到这里; 云端分组 id 必填, 这个分组按需在云端建
export const CLOUD_AGENT_UNGROUPED = "ungrouped";
export const CLOUD_AGENT_UNGROUPED_NAME = "未分组";
// 项目对话里 kind 为 main 的那条就是账号的聊天对话
export const CLOUD_AGENT_MAIN_KIND = "main";
// 发出后这么久还没收到回调就当超时显示 (云端最长等 30 分钟)
export const CLOUD_AGENT_RUN_TIMEOUT_MS = 30 * 60_000;
// runs 接口只给最近这么久内的
export const CLOUD_AGENT_RUN_WINDOW_MS = 24 * 60 * 60_000;
export const CLOUD_AGENT_RUN_LIMIT = 50;

export type CloudAccount = {
  id: string;
  // 登录邮箱 (云端的 handle), 区分账号用; 没有时只有 id
  email: string;
  name: string;
  status: string;
  groupId: string;
  pinned?: boolean;
  lastActivityAt?: number;
  // 云端侧栏里对应的那一项, 直连事件流按它对回账号
  botId?: string;
  // 当前会话与实时动态 (正在工作中), 来自云端快照
  sessionId?: string;
  sessionTitle?: string;
  busy?: boolean;
  activity?: string;
  avatarShape?: string;
  avatarColor?: string;
  // 网关给的平台 (如 hark), 原样透传 (#906)
  platform?: string;
  // 服务端经 avatar.resolve 算好的头像 (#2123, holder acct:<网关>/<id>), 新版两端只画它
  face?: AvatarShown;
};
export type CloudAccountList = { groups: CloudAgentGroup[]; accounts: CloudAccount[] };

export type CloudProxy = { mode: string; host?: string; port?: number | null };
export type CloudProxyRotated = { proxy: CloudProxy; probed: number; removed: number };
// 按账号调上游被拒 (403, 多半出口 IP 被拦) 时服务端自动换 IP 重试的上限 (#861, 切点 cloud-agent.forbidden.retry)
export const CLOUD_AGENT_ROTATE_MAX = 3;
// 换 IP 后新出口要几秒才通 (#1053): 第 n 次换完先等 WAIT * 2^(n-1) 毫秒 (封顶 WAIT_MAX) 再重发; 切点结果的 waitMs 可改
export const CLOUD_AGENT_ROTATE_WAIT_MS = 3000;
export const CLOUD_AGENT_ROTATE_WAIT_MAX_MS = 30_000;
// 换完后这段时间内连不上 / 超时 / 5xx 算新 IP 还没稳: 同一 IP 退避重试 (SETTLE_RETRY 起翻倍, 封顶 SETTLE_RETRY_MAX), 不再换也不计次
export const CLOUD_AGENT_SETTLE_GRACE_MS = 30_000;
export const CLOUD_AGENT_SETTLE_RETRY_MS = 2000;
export const CLOUD_AGENT_SETTLE_RETRY_MAX_MS = 10_000;
// 一次发送连换 IP 带等待的总预算, 用完判失败 (原因 ip, 带换过几次)
export const CLOUD_AGENT_ROTATE_BUDGET_MS = 120_000;
export const cloudAgentRotateWait = (attempt: number): number => Math.min(CLOUD_AGENT_ROTATE_WAIT_MAX_MS, CLOUD_AGENT_ROTATE_WAIT_MS * 2 ** Math.max(0, attempt - 1));
export const cloudAgentSettleWait = (tries: number): number => Math.min(CLOUD_AGENT_SETTLE_RETRY_MAX_MS, CLOUD_AGENT_SETTLE_RETRY_MS * 2 ** Math.max(0, tries - 1));
// 自动换过仍被拒时追加在上游原话后面; 客户端据此不再叫人先手动换 IP
export const CLOUD_AGENT_ROTATED_MARK = "自动换 IP";
export const cloudAgentRotatedNote = (n: number, rotateError?: string): string =>
  ` (${n ? `已${CLOUD_AGENT_ROTATED_MARK} ${n} 次${rotateError ? `, 再换失败: ${rotateError}` : ""}` : `${CLOUD_AGENT_ROTATED_MARK} 失败: ${rotateError ?? ""}`})`;
export const cloudAgentAutoRotated = (message: string): boolean => message.includes(CLOUD_AGENT_ROTATED_MARK);
export const CLOUD_AGENT_FORBIDDEN_ROTATED = "已自动换过 IP 仍被拒";
export type CloudAccountQuota = CloudQuotaAccount;

// 账号额度徽标 (#653, 切点 ui.connect.quota): 云 Agent 插件的侧栏 / 对话头与群里接入窗口同一算法, 安卓 proto ConnectQuota 同表
export const CLOUD_QUOTA_WARN = 30;
export const CLOUD_QUOTA_CRIT = 10;
const QUOTA_FULL = 100;
export type CloudQuotaTone = "success" | "warning" | "danger" | "muted";
// loading: 还没取到; missing: 取不到 (请求失败, 或没绑账号); error: 云端回了错; empty: 云端没给额度; ok: 有剩余
export type CloudQuotaChip = { state: "loading" | "missing" | "error" | "empty" | "ok"; text: string; tone: CloudQuotaTone; left?: number; title?: string };
export const CLOUD_QUOTA_TEXT = { loading: "读额度", missing: "额度取不到", error: "额度出错", empty: "无额度数据" } as const;

// 网关或出口代理出错时额度可能是 {} / null / meters 不是数组 / error 是对象 (p12): 进算法前整理成合法形状, 渲染不再读到 undefined.length 整页崩
type QuotaRaw = Record<string, unknown>;
const isRec = (v: unknown): v is QuotaRaw => typeof v === "object" && v !== null && !Array.isArray(v);
const finite = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
// 项名缺了时的兜底
const CLOUD_QUOTA_LABEL = "额度";
const QUOTA_UNITS: readonly CloudQuotaMeter["unit"][] = ["token", "count", "percent"];
// 兜底的原因, 云端 error 给了但读不出字时用
export const CLOUD_QUOTA_BAD_ERROR = "额度查询失败";
function quotaErrorOf(v: unknown): string | undefined {
  if (v === undefined || v === null || v === false || v === "") return undefined;
  if (typeof v === "string") return v.trim() || CLOUD_QUOTA_BAD_ERROR;
  if (isRec(v) && typeof v.message === "string" && v.message.trim()) return v.message.trim();
  return CLOUD_QUOTA_BAD_ERROR;
}
function quotaMeterOf(v: unknown, i: number): CloudQuotaMeter | undefined {
  if (!isRec(v)) return undefined;
  const used = finite(v.used);
  const percent = finite(v.percent);
  if (used === undefined && percent === undefined) return undefined;
  const label = typeof v.label === "string" && v.label.trim() ? v.label : CLOUD_QUOTA_LABEL;
  const unit = QUOTA_UNITS.includes(v.unit as CloudQuotaMeter["unit"]) ? (v.unit as CloudQuotaMeter["unit"]) : "count";
  const resetAt = finite(v.resetAt);
  return { id: typeof v.id === "string" && v.id ? v.id : `m${i}`, label, used: used ?? percent ?? 0, limit: finite(v.limit) ?? 0, unit, ...(percent !== undefined ? { percent } : {}), ...(resetAt !== undefined ? { resetAt } : {}) };
}
/** 额度整理成合法形状: 不是对象 (null, 字符串, 数组) 是取不到 (null); 坏掉的项跳过, error 读成字。合法的原样等价返回。 */
export function cloudQuotaOf(raw: unknown): CloudAccountQuota | null {
  if (!isRec(raw)) return null;
  const meters = Array.isArray(raw.meters) ? raw.meters.flatMap((m, i) => quotaMeterOf(m, i) ?? []) : [];
  const error = quotaErrorOf(raw.error);
  const name = typeof raw.name === "string" && raw.name ? { name: raw.name } : {};
  return { accountId: typeof raw.accountId === "string" ? raw.accountId : "", ...name, meters, ...(error ? { error } : {}) };
}

const quotaUsed = (m: CloudQuotaMeter) => Math.min(QUOTA_FULL, Math.max(0, m.percent ?? (m.limit > 0 ? (m.used / m.limit) * QUOTA_FULL : 0)));

/** 一个账号最紧的那项还剩多少 (%); 没有额度数据时 undefined。 */
export function cloudQuotaLeft(raw?: CloudAccountQuota | null): number | undefined {
  const q = cloudQuotaOf(raw);
  if (!q || q.error || !q.meters.length) return undefined;
  return Math.round(Math.min(...q.meters.map((m) => QUOTA_FULL - quotaUsed(m))));
}

export const cloudQuotaTone = (left: number): CloudQuotaTone => (left <= CLOUD_QUOTA_CRIT ? "danger" : left <= CLOUD_QUOTA_WARN ? "warning" : "success");

/** 徽标的态, 字与语气: q 为 undefined 是还在读, null 是取不到。 */
export function cloudQuotaChip(raw: CloudAccountQuota | null | undefined): CloudQuotaChip {
  if (raw === undefined) return { state: "loading", text: CLOUD_QUOTA_TEXT.loading, tone: "muted" };
  const q = cloudQuotaOf(raw);
  if (q === null) return { state: "missing", text: CLOUD_QUOTA_TEXT.missing, tone: "muted" };
  if (q.error) return { state: "error", text: CLOUD_QUOTA_TEXT.error, tone: "danger", title: q.error };
  const left = cloudQuotaLeft(q);
  if (left === undefined) return { state: "empty", text: CLOUD_QUOTA_TEXT.empty, tone: "muted" };
  return { state: "ok", text: `剩 ${left}%`, tone: cloudQuotaTone(left), left };
}

// 切点 ui.chat.rail.agent.quota 的 core (#688, 安卓 proto CloudQuotaLines 同表): 群右栏 / 成员页 Agent 行下面每项额度一段
export const POINT_RAIL_AGENT_QUOTA = "ui.chat.rail.agent.quota";
// reset 是 "00:00 刷新" 这类刷新时刻, 窄处 (Web 右栏) 放进 title, 宽处接在 value 后面
export type CloudQuotaLine = { id: string; label: string; value: string; tone: CloudQuotaTone; reset?: string; title?: string };
const DAY_MS = 86_400_000;
const pad2 = (n: number) => String(n).padStart(2, "0");
/** 项名去掉 "额度" 尾巴 (今日额度 -> 今日), 剩不到两个字时留原样。 */
export const cloudQuotaShort = (label: string): string => {
  const s = label.replace(/\s*额度$/, "").trim();
  return s.length >= 2 ? s : label;
};
/** 重置时刻: 一天内写 时:分, 再远写 月-日 (本机时区)。 */
export function cloudQuotaReset(at: number, now: number): string {
  const d = new Date(at);
  return at - now < DAY_MS ? `${pad2(d.getHours())}:${pad2(d.getMinutes())}` : `${d.getMonth() + 1}-${d.getDate()}`;
}
/** 每项一段 "今日" + "剩 72%" (+ "00:00 刷新"); 还在读 (undefined) 与取不到 (null) 给空, 云端回错给一段 "额度出错"。 */
export function cloudQuotaLines(raw: CloudAccountQuota | null | undefined, now: number): CloudQuotaLine[] {
  const q = cloudQuotaOf(raw);
  if (!q) return [];
  if (q.error) return [{ id: "error", label: "", value: CLOUD_QUOTA_TEXT.error, tone: "danger", title: q.error }];
  return q.meters.map((m) => {
    const left = Math.round(QUOTA_FULL - quotaUsed(m));
    const reset = m.resetAt && m.resetAt > now ? `${cloudQuotaReset(m.resetAt, now)} 刷新` : undefined;
    const usage = m.unit === "percent" ? `${m.label} 已用 ${Math.round(quotaUsed(m))}%` : `${m.label} ${m.used} / ${m.limit}`;
    return { id: m.id, label: cloudQuotaShort(m.label), value: `剩 ${left}%`, tone: cloudQuotaTone(left), ...(reset ? { reset } : {}), title: reset ? `${usage}, ${reset}` : usage };
  });
}

export type CloudRunStatus = "running" | "done" | "error" | "interrupted" | "timeout";
export type CloudRun = {
  messageId: string;
  accountId?: string;
  projectId?: string;
  agentId?: string;
  // 发出的话的前 80 字
  text: string;
  at: number;
  status: CloudRunStatus;
  doneAt?: number;
  error?: string;
  replyId?: string;
};

// 额度什么时候重取 (#861, #1495 降频, #23241 再降, 两端同表, 安卓 proto QuotaLines.kt): 有界面在看的账号 (插件里选中的, 右栏我接入的) 每 20 分钟, 其余 30 分钟补一次;
// 回合落定后再取一次 (上游记账有延迟, 至少等 3 秒), 离上次读数不足 20 分钟就顺延到满 20 分钟; 只在页面在前台时取
export const CLOUD_QUOTA_WATCH_MS = 20 * 60_000;
export const CLOUD_QUOTA_STALE_MS = 30 * 60_000;
export const CLOUD_QUOTA_SETTLE_MS = 3_000;
// 服务端 Hub 内存里同一账号读数复用这么久, 多个界面与派活候选共用一次网关请求 (#1495)
export const CLOUD_QUOTA_SERVE_MS = 60_000;
/** 这条额度该不该重取: 从没取过, 或上次取到的超过在看 / 不在看各自的间隔。 */
export const cloudQuotaDue = (at: number | undefined, now: number, watched: boolean): boolean => now - (at ?? 0) >= (watched ? CLOUD_QUOTA_WATCH_MS : CLOUD_QUOTA_STALE_MS);
/** 落定后多久重取: 至少 CLOUD_QUOTA_SETTLE_MS, 且离上次读数满 CLOUD_QUOTA_WATCH_MS (#1495, #23241: 满载时每账号每界面每小时最多 3 次)。 */
export const cloudQuotaSettleDelay = (at: number | undefined, now: number): number => Math.max(CLOUD_QUOTA_SETTLE_MS, (at ?? 0) + CLOUD_QUOTA_WATCH_MS - now);
/** 两次在线状态之间停止工作 (回合落定) 的 Agent: 它们的额度要失效重取; 回合开始还没花额度, 不算 (#1495)。 */
export function cloudQuotaStopped(before: readonly string[], after: readonly string[]): string[] {
  const b = new Set(after);
  return before.filter((id) => !b.has(id));
}
