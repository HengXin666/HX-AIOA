import { SYSTEM_CHANNEL } from "./chat";
import { MAIL_SOURCE_PREFIX } from "./mail";
import { HOOK_ADAPTERS } from "./source";
import { FACE_GLYPH, FN_ICON, PLACE_GLYPH, isUiIcon, type PlaceKind } from "./ui-kit";

// 切点 ui.sender.face (#859): 发送者 / 会话头像画什么; 默认实现 core:sender-look 就是下面的 senderLook, 两端都只经它取结果
export const SENDER_FACE_POINT = "ui.sender.face";
export const SENDER_FACE_CORE = "core:sender-look";

const WEBHOOK = "webhook";
const MAIL = "mail";

// 系统发送者按来源的图形 (琉璃圆 + 单色 lucide, 不按来源上色); 安卓 proto/SenderLook.kt 同值, check:kit 核对
// 来源对应一个功能时用功能图标表 FN_ICON (#846, 一个功能一个图标): 待办, GitHub, Agent; 其余是来源自己的图形, 不与 FN_ICON 的值撞
export const SENDER_GLYPH: Readonly<Record<string, string>> = {
  system: "inbox",
  "system:cf": "cloud",
  "system:gh-auth": "key-round",
  "system:gh": FN_ICON.github,
  "system:guide": "compass",
  "system:share": "share-2",
  "system:todo": FN_ICON.todo,
  "system:plugin-trust": "shield-check",
  "system:project-approval": "stamp",
  "system:cloud-agent": FN_ICON.agent,
  终端: "square-terminal",
  api: "plug",
};
// 按来源 id 前缀兜底, 先到先得: 插件通知是 system:<插件>, 脚本令牌是 key:<id>
export const SENDER_GLYPH_PREFIX: readonly (readonly [string, string])[] = [
  ["key:", "file-code"],
  [MAIL_SOURCE_PREFIX, MAIL],
  ["system:", "puzzle"],
];
// 按来源类型兜底: Webhook 与 CI 类适配器, 邮件
export const SENDER_TYPE_GLYPH: Readonly<Record<string, string>> = {
  ...Object.fromEntries(HOOK_ADAPTERS.map((a) => [a, WEBHOOK])),
  webhook: WEBHOOK,
  mail: MAIL,
  email: MAIL,
};
// 会话本身的图形: "系统通知" 群
export const CHANNEL_GLYPH: Readonly<Record<string, string>> = { [SYSTEM_CHANNEL]: "bell" };
// 来源自带的这些图形不当头像 (主人: 别用机器人当 Agent; 人形只给人), 退回兜底表
export const AVATAR_BANNED_GLYPHS: readonly string[] = ["bot", "user", "users", "settings", "folder"];

export type SenderLookKind = "person" | "agent" | "system" | "place";
export type SenderLookInput = {
  /** 来源 id (SourceRef.id / SenderMeta.sid) */
  sid?: string | null;
  /** 来源自带的图形 (SenderMeta.icon / SourceRef.icon) */
  icon?: string | null;
  /** 来源类型 (SourceRef.type) */
  type?: string | null;
  /** 画的是会话: 会话 id */
  channel?: string | null;
  /** 群与工作区 / 项目 / 域 */
  place?: PlaceKind | null;
  /** 主人设的图 / 账号头像 / 外站图 */
  image?: string | null;
  /** 端上认出的 Agent 品牌 id */
  brand?: string | null;
  agent?: boolean;
  /** Agent 生成的头像种子 (切点 agent.face); 没给用来源 id */
  seed?: string | null;
};
/**
 * glyph 是没有图与品牌时画的图形, 有图时也给 (图加载失败退回它)。
 * Agent 不给 glyph: 认不出品牌时按 seed 画内置二次元头像 (#757, 切点 ui.avatar.fallback, 由 KitAvatar 画)。
 */
export type SenderLook = { kind: SenderLookKind; glyph?: string; image?: string; brand?: string; seed?: string };

// 兜底表里的图形不进插件可用图标 (UI_ICONS), 但服务端给来源写的也认; 两端都内置 (安卓 LucideIcons.kt)
export const SENDER_ICONS: readonly string[] = [...new Set([...Object.values(SENDER_GLYPH), ...SENDER_GLYPH_PREFIX.map(([, g]) => g), ...Object.values(SENDER_TYPE_GLYPH), ...Object.values(CHANNEL_GLYPH)])];

const usable = (icon?: string | null): icon is string => !!icon && (isUiIcon(icon) || SENDER_ICONS.includes(icon)) && !AVATAR_BANNED_GLYPHS.includes(icon);

/** 来源图形: 自带的合法图形 > 来源 id > 前缀 > 来源类型; 都没有给 undefined (不是系统来源)。 */
export function sourceGlyph(sid?: string | null, icon?: string | null, type?: string | null): string | undefined {
  if (usable(icon)) return icon;
  if (sid && SENDER_GLYPH[sid]) return SENDER_GLYPH[sid];
  const hit = sid ? SENDER_GLYPH_PREFIX.find(([p]) => sid.startsWith(p)) : undefined;
  if (hit) return hit[1];
  return type ? SENDER_TYPE_GLYPH[type] : undefined;
}

/** 头像画什么: 主人设的图 > Agent 品牌 > 来源图形 > (Agent: 二次元兜底的 seed; 其余: 人形 FACE_GLYPH); 不按来源上色, 不写首字。 */
export function senderLook(i: SenderLookInput): SenderLook {
  const own = i.place ? PLACE_GLYPH[i.place] : i.channel ? CHANNEL_GLYPH[i.channel] : undefined;
  const sys = i.place || i.agent ? undefined : (own ?? sourceGlyph(i.sid, i.icon, i.type));
  const kind: SenderLookKind = i.place ? "place" : i.agent ? "agent" : sys ? "system" : "person";
  const seed = kind === "agent" ? (i.seed || i.sid || undefined) : undefined;
  const face = kind === "agent" ? (seed ? { seed } : {}) : { glyph: own ?? sys ?? FACE_GLYPH };
  if (i.image) return { kind, ...face, image: i.image };
  if (i.brand && !i.place) return { kind: "agent", brand: i.brand };
  return { kind, ...face };
}
