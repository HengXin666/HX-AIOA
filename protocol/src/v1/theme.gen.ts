// 由 tools/gen-theme.mjs 从 design/theme.json 生成, 请勿手改

/** AIOA 语义令牌 (#230): 底, 卡片, 浮层, 侧栏, 次要底, 边框, 文字, 次要文字, 强调, 强调上的字, 成功, 警告, 危险, 信息, 图表系列 1, 图表系列 2, 图表系列 3, 图表系列 4, 图表系列 5。 */
export const THEME_SEMANTIC = ["background", "card", "popover", "sidebar", "muted", "border", "text", "textMuted", "accent", "onAccent", "success", "warning", "danger", "info", "chart1", "chart2", "chart3", "chart4", "chart5"] as const;
export type ThemeToken = (typeof THEME_SEMANTIC)[number];

/** 品牌锁定 (#214): 语义色全局同义, 主题插件不能改。 */
export const THEME_LOCKED = ["success", "warning", "danger"] as const satisfies readonly ThemeToken[];

/** 多个对象 (群, 主机, Agent) 按序取色: 蓝, 琥珀, 青, 品红, 绿, 冷暖交替; 两端的 series 色条按这个顺序取 (Web SERIES, 安卓 THEME_SERIES)。 */
export const THEME_SERIES = ["info", "chart3", "chart2", "chart4", "chart5"] as const satisfies readonly ThemeToken[];

/** 强调色上的字: 主题给了强调色没给字色时, 取这两个里对比度更高的那个 (安卓 MatColor.onAccent / light)。 */
export const THEME_ON_ACCENT = ["#0D0D0D", "#FFFFFF"] as const;

/** 主题插件契约 1.0 的令牌名 -> 语义令牌; 契约 1.1 起是别名, 不是语义令牌名的 (surface, surfaceAlt, textSecondary) 保留一个版本后废弃。 */
export const THEME_LEGACY = {
  background: ["background"],
  surface: ["card", "popover"],
  surfaceAlt: ["muted"],
  border: ["border"],
  text: ["text"],
  textSecondary: ["textMuted"],
  accent: ["accent"],
  onAccent: ["onAccent"],
  success: ["success"],
  warning: ["warning"],
  danger: ["danger"],
} as const satisfies Record<string, readonly ThemeToken[]>;
export type ThemeLegacyToken = keyof typeof THEME_LEGACY;
