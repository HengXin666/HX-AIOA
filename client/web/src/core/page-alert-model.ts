import type { NotifyMode } from "@hx-aioa/protocol";

// 页面开着时的新消息提醒 (#416), 对齐安卓 MessageBanner / Notifier 的纯逻辑; 自测 page-alert.check.ts
export const BANNER_SHOW_MS = 4000;
// 补拉的旧消息不提醒 (同安卓 BANNER_FRESH_MS)
export const ALERT_FRESH_MS = 60_000;
export const BANNER_ID = "page-alert-banner";
const PREVIEW_MAX = 80;

export type AlertKind = "none" | "banner" | "system";
export type AlertInput = {
  channel: string;
  /** 自己发的 (by 是我) */
  mine: boolean;
  deleted: boolean;
  /** core/notify 的 alerts(channel, msg): 协议 notifyOf 的结果 */
  alerts: boolean;
  /** 群生效的提醒模式与是否 @ 了我 (或 @全体) */
  mode: NotifyMode;
  mentioned: boolean;
  ts: number;
  now: number;
  /** 正在看的群 (路由 #/chat/<群>), 不在聊天页为 null */
  open: string | null;
  /** 页面在前台: 标签页可见且窗口有焦点 */
  front: boolean;
  /** 用户开了 "页面开着时弹系统通知" 且浏览器已授权 */
  system: boolean;
};

/** 一条新消息怎么提醒: 前台在别的会话出横幅, 后台弹系统通知, 其余不提醒。 */
export function alertKind(a: AlertInput): AlertKind {
  if (a.mine || a.deleted || !a.alerts) return "none";
  // 告警与数据类来源不走 notifyOf, 免打扰的群也只放 @ 我
  if (a.mode === "mute" && !a.mentioned) return "none";
  if (a.now - a.ts > ALERT_FRESH_MS) return "none";
  if (a.front) return a.open === a.channel ? "none" : "banner";
  return a.system ? "system" : "none";
}

const COUNT_PREFIX = /^\(\d+\)\s*/;
export const baseTitle = (t: string): string => t.replace(COUNT_PREFIX, "");
/** 标签页标题前加 (n), n 为 0 时去掉。 */
export const countTitle = (base: string, n: number): string =>
  n > 0 ? `(${n}) ${baseTitle(base)}` : baseTitle(base);

/** 正文第一行非空的, 截到 80 字。 */
export function previewLine(text: string): string {
  const line = text.split("\n").find((l) => l.trim()) ?? "";
  const g = Array.from(line.trim());
  return g.length > PREVIEW_MAX
    ? g.slice(0, PREVIEW_MAX).join("") + "…"
    : g.join("");
}

/** 系统通知的标题与正文: 标题是会话名, 群里正文前加 "发送者: " (同安卓 Notifier)。 */
export function alertText(
  chat: string,
  sender: string,
  text: string,
  dm: boolean,
): { title: string; body: string } {
  const p = previewLine(text);
  return {
    title: chat,
    body: dm || !sender || sender === chat ? p : `${sender}: ${p}`,
  };
}

export type PushClaim = { channel?: unknown; url?: unknown; seq?: unknown };
/** SW 收到推送时问页面: 页面已经收到这条且自己会弹系统通知, 就由页面负责, SW 不再弹。 */
export function claimPush(
  p: PushClaim,
  page: { system: boolean; seen: number },
): boolean {
  if (
    !page.system ||
    typeof p.channel !== "string" ||
    !p.channel ||
    typeof p.url === "string"
  )
    return false;
  return typeof p.seq === "number" && p.seq > 0 && page.seen >= p.seq;
}

export const PUSH_ACTION = "push-action";
export const ACT_REPLY = "reply";
export const ACT_READ = "read";
// 同 public/sw.js 的 CHAT_ACTIONS: 页面在后台时自己弹的通知也带这两个键, 点了经 SW 回到页面
export const CHAT_ACTIONS = [
  { action: ACT_REPLY, type: "text", title: "回复", placeholder: "回复..." },
  { action: ACT_READ, title: "标为已读" },
];
export type PushAction =
  | { act: typeof ACT_READ; channel: string; seq: number }
  | { act: typeof ACT_REPLY; channel: string; seq: number; text: string };
/** SW 转来的通知按钮 (public/sw.js): 回复带正文, 标为已读带这条的 seq; 缺字段或空回复不认。 */
export function pushAction(d: unknown): PushAction | null {
  const o = (d ?? {}) as Record<string, unknown>;
  if (o.t !== PUSH_ACTION || typeof o.channel !== "string" || !o.channel)
    return null;
  const seq = typeof o.seq === "number" && o.seq > 0 ? o.seq : 0;
  if (o.act === ACT_READ) return seq ? { act: ACT_READ, channel: o.channel, seq } : null;
  const text = typeof o.text === "string" ? o.text.trim() : "";
  if (o.act === ACT_REPLY && text)
    return { act: ACT_REPLY, channel: o.channel, seq, text };
  return null;
}
