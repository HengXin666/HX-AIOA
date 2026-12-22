import { API_V1, MAX_TITLE_LENGTH, type Priority, type Severity } from "./constants";

// 群推送机器人 (#718): 群设置里建, 一把只能往本群发的令牌, 脚本与 GitHub Actions 直接 POST
export const PUSH_BOT_SOURCE_TYPE = "pushbot";
export const PUSH_BOT_RATE_PER_MIN = 20;
export const PUSH_BOT_NAME_MAX = 24;
export const MAX_PUSH_BOTS = 10;
export const PUSH_BOT_TEXT_MAX = 8000;
export const PUSH_BOT_LINK_LABEL_MAX = 24;

export const PATH_CHAT_BOTS = `${API_V1}/chats/{channel}/bots`;
export const PATH_CHAT_BOT = `${API_V1}/chats/{channel}/bots/{bot}`;
export const PATH_CHAT_BOT_ROTATE = `${API_V1}/chats/{channel}/bots/{bot}/rotate`;
// 机器人自己发消息; 令牌放 Authorization: Bearer 或 ?token=
export const PATH_BOT_SEND = `${API_V1}/bots/{bot}/send`;

export const PUSH_BOT_LEVELS = ["info", "warning", "critical"] as const;
export type PushBotLevel = (typeof PUSH_BOT_LEVELS)[number];

export type PushBot = { id: string; name: string; channel: string; prefix: string; created: number; used?: number };
// 新建与轮换: 完整令牌只在这一次回应里
export type PushBotCreated = { bot: PushBot; token: string };
export type PushBotList = { bots: PushBot[] };

export type PushBotLink = { url: string; label?: string };
export type PushBotPayload = { text: string; markdown: boolean; title?: string; level: PushBotLevel; link?: PushBotLink };
export type PushBotSent = { id: string; seq?: number };

// level 映射到事件级别与提醒优先级: critical 走 "需要我"
export const PUSH_BOT_LEVEL_MAP: Record<PushBotLevel, { severity: Severity; priority: Priority }> = {
  info: { severity: "info", priority: "worth_reading" },
  warning: { severity: "warning", priority: "happening" },
  critical: { severity: "critical", priority: "need_me" },
};

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): v is string => typeof v === "string" && v.trim().length > 0;

/** 名字: 去首尾空白, 1 到 PUSH_BOT_NAME_MAX 字; 不合格返回错误文案。 */
export function pushBotNameError(name: unknown): string {
  if (!str(name)) return "需要名字";
  return name.trim().length > PUSH_BOT_NAME_MAX ? `名字最多 ${PUSH_BOT_NAME_MAX} 字` : "";
}

function parseLink(raw: unknown): PushBotLink | string | undefined {
  if (raw === undefined) return undefined;
  if (!isObj(raw) || !str(raw.url) || !/^https?:\/\//.test(raw.url)) return "link.url 需要 http(s) 地址";
  if (raw.label !== undefined && (!str(raw.label) || raw.label.length > PUSH_BOT_LINK_LABEL_MAX)) return `link.label 最多 ${PUSH_BOT_LINK_LABEL_MAX} 字`;
  return raw.label ? { url: raw.url, label: raw.label as string } : { url: raw.url };
}

/** 发送请求体: text 或 markdown 必有其一; title, level, link 可选。不合格返回错误文案。 */
export function parsePushBotPayload(raw: unknown): PushBotPayload | string {
  if (!isObj(raw)) return "请求体需要 JSON 对象";
  const md = str(raw.markdown);
  const text = md ? raw.markdown : raw.text;
  if (!str(text)) return "需要 text 或 markdown";
  if (text.length > PUSH_BOT_TEXT_MAX) return `正文最多 ${PUSH_BOT_TEXT_MAX} 字`;
  if (raw.title !== undefined && (!str(raw.title) || raw.title.length > MAX_TITLE_LENGTH)) return `title 最多 ${MAX_TITLE_LENGTH} 字`;
  const level = raw.level ?? "info";
  if (!(PUSH_BOT_LEVELS as readonly unknown[]).includes(level)) return "level 只能是 info, warning, critical";
  const link = parseLink(raw.link);
  if (typeof link === "string") return link;
  const out: PushBotPayload = { text, markdown: md, level: level as PushBotLevel };
  if (raw.title) out.title = raw.title as string;
  if (link) out.link = link;
  return out;
}
