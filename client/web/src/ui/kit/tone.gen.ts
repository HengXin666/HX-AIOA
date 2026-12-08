// 由 tools/gen-theme.mjs 从 design/theme.json 生成, 请勿手改

/** 颜色只表状态; 多个对象按序取色对照安卓 chartPalette (#142)。 */
export const TONE = {
  primary: "var(--sem-info)",
  accent: "var(--sem-chart-4)",
  teal: "var(--sem-chart-2)",
  amber: "var(--sem-chart-3)",
  green: "var(--sem-chart-5)",
  success: "var(--sem-success)",
  warning: "var(--sem-warning)",
  danger: "var(--sem-danger)",
  info: "var(--sem-info)",
  muted: "var(--sem-text-muted)",
} as const;
export type Tone = keyof typeof TONE;
/** 多个对象 (群, 主机, Agent) 按序取色: 蓝, 琥珀, 青, 品红, 绿, 冷暖交替。 */
export const SERIES = [TONE.primary, TONE.amber, TONE.teal, TONE.accent, TONE.green] as const;

/** 语义档 (与插件界面 ViewTone 同名): text 是文字的语义令牌 (null 不着色), dot 取 palette, alert / badge / bar 是 HX-UI 件的变体。 */
export type KitTone = "default" | "muted" | "primary" | "success" | "warning" | "danger";
export const KIT_TEXT: Record<KitTone, string> = { default: "", muted: "text-sem-text-muted", primary: "text-sem-info", success: "text-sem-success", warning: "text-sem-warning", danger: "text-sem-danger" };
export const KIT_DOT: Record<KitTone, string> = { default: TONE.muted, muted: TONE.muted, primary: TONE.primary, success: TONE.success, warning: TONE.warning, danger: TONE.danger };
export const KIT_ALERT = { default: "default", muted: "default", primary: "info", success: "success", warning: "warning", danger: "destructive" } as const satisfies Record<KitTone, string>;
export const KIT_BADGE = { default: "muted", muted: "muted", primary: "info", success: "success", warning: "warning", danger: "destructive" } as const satisfies Record<KitTone, string>;
export const KIT_BAR = { default: "default", muted: "default", primary: "default", success: "success", warning: "warning", danger: "destructive" } as const satisfies Record<KitTone, string>;
