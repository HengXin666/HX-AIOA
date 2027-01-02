import { EXT_LINK_LOOK_DEFAULT, EXT_LINK_LOOKS, type ExtLinkLook, TOPIC_REF_BODIES, TOPIC_REF_BODY_DEFAULT, TOPIC_REF_LOOK_DEFAULT, TOPIC_REF_LOOKS, THEME_MODES, TURN_LAYOUT_DEFAULT, turnLayoutOf, parseThemeTweak, type ThemeMode, type ThemeTweak, type TopicRefBody, type TopicRefLook, type TurnLayout } from "@hx-aioa/protocol";
import { APPEARANCE } from "./theme.gen";

/**
 * 群聊消息行的排法 (安卓 AppearancePrefs.chat / HX-UI-KT ChatLook 同名同值同序): qq = 左右琉璃气泡 (#417, 默认, 主人要群聊氛围 #803),
 * multica = 时间线 (头像 + 名字与时间一行, 正文不套气泡, 可选), still = 静 (新稿 v5, 安卓群聊的静排法; Web 还没有, 按时间线画: 同样回答不套气泡)。
 */
export const CHAT_LOOKS = ["qq", "multica", "still"] as const;
export type ChatLook = (typeof CHAT_LOOKS)[number];
/** Web 真正会画的排法: 存的是 still 时按 multica 画。 */
export type ChatRowLook = Exclude<ChatLook, "still">;
export const CHAT_LOOK_DEFAULT: ChatLook = "qq";
/** 主机墙的排法 (#34257 按 dstatus 首页图重写, 与安卓 AppearancePrefs.hosts 同名同值): card = 卡片网格 (默认), list = 一台一行; 旧版存下的 rows / table 读成 list。 */
export const HOST_LOOKS = ["card", "list"] as const;
export type HostLook = (typeof HOST_LOOKS)[number];
export const HOST_LOOK_DEFAULT: HostLook = "card";
const LEGACY_HOST_LOOK: Record<string, HostLook> = { rows: "list", table: "list" };

/** 群聊信息版式 (#25810, 外观 → 群聊信息): 群头 / 议题卡 / Agent 状态条; card 卡片 (推荐, 默认) / compact 紧凑 / full 完整。 */
export const CHAT_INFO_LOOKS = ["card", "compact", "full"] as const;
export type ChatInfoLook = (typeof CHAT_INFO_LOOKS)[number];
export const CHAT_INFO_LOOK_DEFAULT: ChatInfoLook = "card";
export const CHAT_INFO_LOOK_TEXT: Record<ChatInfoLook, string> = { card: "卡片 (推荐)", compact: "紧凑", full: "完整" };
/** 群流排法 (#2340, 外观 → 群聊信息): card 一件事一张卡 (默认; 人的 @ 为锚, 回复 回执 送达 补充 接力收进卡) / event 逐条 (旧排法, 仍可选)。 */
export const CHAT_FLOWS = ["event", "card"] as const;
export type ChatFlow = (typeof CHAT_FLOWS)[number];
export const CHAT_FLOW_DEFAULT: ChatFlow = "card";
export const CHAT_FLOW_TEXT: Record<ChatFlow, string> = { event: "逐条", card: "一件事一张卡 (推荐)" };

/** 用户外观 (#230), 字段与安卓 AppearancePrefs 同名, 只存相对默认的覆盖: null / false = 用皮肤自己的; chat 为 null = 默认排法。 */
// topicRef: 正文里 议题#号 的版式 (#1782), null = 默认 (#1838 起是 分类 + 短标题); topicRefBody: 悬浮卡显不显示议题内容 (#1838), null = 默认只看标题与状态
// turn: 云 Agent 群消息的版式 (#1835, 安卓 AppearancePrefs.turn 同名同值 latest / locate), null = 默认 顶到最新; 读写是切点 ui.settings.turn-layout 的 core
// extLink: 正文里外部链接的版式 (#1852, 安卓 AppearancePrefs.extLink 同名同值 pill / compact / link / raw), null = 默认胶囊;
// extLinkTitle / extLinkCard / extLinkSite: 胶囊带本机标题, 悬浮显示详情, 本站链接画成站内胶囊三个开关, 默认都开, 只存关掉的 (false), null = 开
// theme: 深浅各选的主题 (运行时 id <插件 id>--<主题 id>, 来自 /plugin-contrib/themes), null = core: 默认主题; tweak: 基于当前主题的微调 (切点 ui.theme.resolve 的用户层), 主题升级不丢
export type ThemePick = Partial<Record<ThemeMode, string>>;
export type Appearance = { theme: ThemePick | null; tweak: ThemeTweak | null; accent: string | null; radius: number | null; compact: boolean; chat: ChatLook | null; topicRef: TopicRefLook | null; topicRefBody: TopicRefBody | null; turn: TurnLayout | null; extLink: ExtLinkLook | null; extLinkTitle: false | null; extLinkCard: false | null; extLinkSite: false | null; chatInfo: ChatInfoLook | null; hosts: HostLook | null; chatFlow: ChatFlow | null };
export const APPEARANCE_DEFAULT: Appearance = { theme: null, tweak: null, accent: null, radius: null, compact: false, chat: null, topicRef: null, topicRefBody: null, turn: null, extLink: null, extLinkTitle: null, extLinkCard: null, extLinkSite: null, chatInfo: null, hosts: null, chatFlow: null };

const HEX = /^#[0-9a-fA-F]{6}$/;
const RADIUS: readonly number[] = APPEARANCE.radius;
const THEME_ID = /^[a-z0-9][a-z0-9._-]{0,127}$/;

function themePickOf(v: unknown): ThemePick | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  const pick: ThemePick = {};
  for (const m of THEME_MODES) if (typeof o[m] === "string" && THEME_ID.test(o[m] as string)) pick[m] = o[m] as string;
  return Object.keys(pick).length ? pick : null;
}
const tweakOf = (v: unknown): ThemeTweak | null => {
  const { tweak } = parseThemeTweak(v);
  return Object.keys(tweak).length ? tweak : null;
};

/** 本机存的外观来自 localStorage, 认不出的字段按默认。 */
export function parseAppearance(raw: unknown): Appearance {
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return {
    theme: themePickOf(o.theme),
    tweak: tweakOf(o.tweak),
    accent: typeof o.accent === "string" && HEX.test(o.accent) ? o.accent : null,
    radius: typeof o.radius === "number" && RADIUS.includes(o.radius) ? o.radius : null,
    compact: o.compact === true,
    chat: CHAT_LOOKS.includes(o.chat as ChatLook) ? (o.chat as ChatLook) : null,
    topicRef: TOPIC_REF_LOOKS.includes(o.topicRef as TopicRefLook) ? (o.topicRef as TopicRefLook) : null,
    topicRefBody: TOPIC_REF_BODIES.includes(o.topicRefBody as TopicRefBody) ? (o.topicRefBody as TopicRefBody) : null,
    turn: turnLayoutOf(o.turn),
    extLink: EXT_LINK_LOOKS.includes(o.extLink as ExtLinkLook) ? (o.extLink as ExtLinkLook) : null,
    extLinkTitle: o.extLinkTitle === false ? false : null,
    extLinkCard: o.extLinkCard === false ? false : null,
    extLinkSite: o.extLinkSite === false ? false : null,
    chatInfo: CHAT_INFO_LOOKS.includes(o.chatInfo as ChatInfoLook) ? (o.chatInfo as ChatInfoLook) : null,
    hosts: HOST_LOOKS.includes(o.hosts as HostLook) ? (o.hosts as HostLook) : (LEGACY_HOST_LOOK[String(o.hosts)] ?? null),
    chatFlow: CHAT_FLOWS.includes(o.chatFlow as ChatFlow) ? (o.chatFlow as ChatFlow) : null,
  };
}

/** 外观里选中的聊天样式 (设置页显示它): 用户没选按默认。 */
export const chatLookPick = (a: Appearance): ChatLook => a.chat ?? CHAT_LOOK_DEFAULT;
/** 生效的消息行排法: 用户没选按默认; 静 (安卓专有) 在 Web 按时间线画。 */
export const chatLookOf = (a: Appearance): ChatRowLook => {
  const k = chatLookPick(a);
  return k === "still" ? "multica" : k;
};
/** 生效的 议题#号 版式: 用户没选按默认 (分类 + 短标题)。 */
export const topicRefLookOf = (a: Appearance): TopicRefLook => a.topicRef ?? TOPIC_REF_LOOK_DEFAULT;
/** 悬浮卡显不显示议题内容: 用户没选按默认 (只看标题与状态)。 */
export const topicRefBodyOf = (a: Appearance): TopicRefBody => a.topicRefBody ?? TOPIC_REF_BODY_DEFAULT;
/** 生效的外部链接版式与三个开关 (#1852): 用户没选按默认 (胶囊, 开关都开)。 */
export type ExtLinkPrefs = { look: ExtLinkLook; title: boolean; card: boolean; site: boolean };
export const extLinkPrefsOf = (a: Appearance): ExtLinkPrefs => ({ look: a.extLink ?? EXT_LINK_LOOK_DEFAULT, title: a.extLinkTitle !== false, card: a.extLinkCard !== false, site: a.extLinkSite !== false });
/** 生效的群聊信息版式 (#25810): 用户没选按默认 (卡片)。 */
/** 生效的主机墙排法 (#34257): 用户没选按默认 (行)。 */
export const hostLookOf = (a: Appearance): HostLook => a.hosts ?? HOST_LOOK_DEFAULT;
export const chatInfoLookOf = (a: Appearance): ChatInfoLook => a.chatInfo ?? CHAT_INFO_LOOK_DEFAULT;
/** 生效的群流排法 (#2340): 用户没选按默认 (一件事一张卡)。 */
export const chatFlowOf = (a: Appearance): ChatFlow => a.chatFlow ?? CHAT_FLOW_DEFAULT;
/** 生效的云 Agent 消息版式: 用户没选按默认 (顶到最新, 图例推荐)。 */
export const turnLayoutPref = (a: Appearance): TurnLayout => a.turn ?? TURN_LAYOUT_DEFAULT;
