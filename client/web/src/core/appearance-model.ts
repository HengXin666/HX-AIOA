import { AGENT_LAYOUT_DEFAULT, AGENT_LAYOUTS, composeTheme, TOPIC_REF_LOOK_DEFAULT, TOPIC_REF_LOOKS, type AgentLayout, type ThemeToken, type TopicRefLook } from "@hx-aioa/protocol";
import { APPEARANCE, THEME_VARS } from "./theme.gen";

/** 群聊消息行的排法 (安卓 AppearancePrefs.chat 同名同值): qq = 左右琉璃气泡 (#417, 默认, 主人要群聊氛围 #803), multica = 时间线 (头像 + 名字与时间一行, 正文不套气泡, 可选)。 */
export const CHAT_LOOKS = ["qq", "multica"] as const;
export type ChatLook = (typeof CHAT_LOOKS)[number];
export const CHAT_LOOK_DEFAULT: ChatLook = "qq";

/** 用户外观 (#230), 字段与安卓 AppearancePrefs 同名, 只存相对默认的覆盖: null / false = 用皮肤自己的; chat 为 null = 默认排法。 */
// topicRef: 正文里 议题#号 的版式 (#1782), null = 默认胶囊; agentLayout: 群里云 Agent 回合卡的版式 (#1859), null = 默认 A 顶到最新
export type Appearance = { accent: string | null; radius: number | null; compact: boolean; chat: ChatLook | null; topicRef: TopicRefLook | null; agentLayout: AgentLayout | null };
export const APPEARANCE_DEFAULT: Appearance = { accent: null, radius: null, compact: false, chat: null, topicRef: null, agentLayout: null };
/** 生效的主题插件 (core.theme.base): 亮暗各一份, 契约 1.0 令牌名 -> 颜色。 */
export type ThemePlugin = { light?: Partial<Record<string, string>>; dark?: Partial<Record<string, string>> };

const HEX = /^#[0-9a-fA-F]{6}$/;
const RADIUS: readonly number[] = APPEARANCE.radius;
// 基底 (HX-UI 皮肤 + AIOA 覆盖) 在 theme.gen.css 里, 合成只算其上的覆盖
const NO_BASE = { light: {}, dark: {} };

/** 本机存的外观来自 localStorage, 认不出的字段按默认。 */
export function parseAppearance(raw: unknown): Appearance {
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return {
    accent: typeof o.accent === "string" && HEX.test(o.accent) ? o.accent : null,
    radius: typeof o.radius === "number" && RADIUS.includes(o.radius) ? o.radius : null,
    compact: o.compact === true,
    chat: CHAT_LOOKS.includes(o.chat as ChatLook) ? (o.chat as ChatLook) : null,
    topicRef: TOPIC_REF_LOOKS.includes(o.topicRef as TopicRefLook) ? (o.topicRef as TopicRefLook) : null,
    agentLayout: AGENT_LAYOUTS.includes(o.agentLayout as AgentLayout) ? (o.agentLayout as AgentLayout) : null,
  };
}

/** 生效的消息行排法: 用户没选按默认。 */
export const chatLookOf = (a: Appearance): ChatLook => a.chat ?? CHAT_LOOK_DEFAULT;
/** 生效的 议题#号 版式: 用户没选按默认胶囊。 */
export const topicRefLookOf = (a: Appearance): TopicRefLook => a.topicRef ?? TOPIC_REF_LOOK_DEFAULT;
/** 生效的回合卡版式 (#1859): 用户没选按默认 A 顶到最新。 */
export const agentLayoutOf = (a: Appearance): AgentLayout => a.agentLayout ?? AGENT_LAYOUT_DEFAULT;

/**
 * 写在根元素上的变量: 颜色按协议 composeTheme (与安卓同一个合成顺序与字色规则), 再加圆角与紧凑。
 * 全是默认时为空, 画面与改动前一致。
 */
export function themeVars(plugin: ThemePlugin | undefined, dark: boolean, user: Appearance): Map<string, string> {
  const out = new Map<string, string>();
  const colors = composeTheme({ dark, base: NO_BASE, plugin, accent: user.accent ?? undefined });
  for (const [token, color] of Object.entries(colors)) if (color) THEME_VARS[token as ThemeToken].forEach((v) => out.set(v, color));
  if (user.radius !== null) out.set("--radius", `${user.radius}px`);
  if (user.compact) out.set("--spacing", APPEARANCE.compactSpacing);
  return out;
}
