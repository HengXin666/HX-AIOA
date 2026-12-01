// 配色 (#214 起归 AIOA Kit): 颜色只表状态; 多个对象按序取色对照安卓 chartPalette (#142)
export const TONE = {
  primary: "var(--info)",
  accent: "var(--chart-4)",
  teal: "var(--chart-2)",
  amber: "var(--chart-3)",
  green: "var(--chart-5)",
  success: "var(--success)",
  warning: "var(--warning)",
  danger: "var(--destructive)",
  info: "var(--info)",
  muted: "var(--muted-foreground)",
} as const;
export type Tone = keyof typeof TONE;
/** 多个对象 (群, 主机, Agent) 按序取色: 蓝, 琥珀, 青, 品红, 绿, 冷暖交替 */
export const SERIES = [TONE.primary, TONE.amber, TONE.teal, TONE.accent, TONE.green] as const;
export const seriesOf = (i: number): string => SERIES[i % SERIES.length]!;
// 颜色的淡底: 图标方块, 指标块, 选中行都用它
export const tint = (color: string, pct = 14) => `color-mix(in oklab, ${color} ${pct}%, transparent)`;

// 语义档 (与插件界面 ViewTone 同名): 文字类与 HX-UI 件的取值
export type KitTone = "default" | "muted" | "primary" | "success" | "warning" | "danger";
export const KIT_TEXT: Record<KitTone, string> = { default: "", muted: "text-muted-foreground", primary: "text-info", success: "text-success", warning: "text-warning", danger: "text-destructive" };
export const KIT_DOT: Record<KitTone, string> = { default: TONE.muted, muted: TONE.muted, primary: TONE.primary, success: TONE.success, warning: TONE.warning, danger: TONE.danger };
export const KIT_ALERT = { default: "default", muted: "default", primary: "info", success: "success", warning: "warning", danger: "destructive" } as const satisfies Record<KitTone, string>;
export const KIT_BADGE = { default: "muted", muted: "muted", primary: "info", success: "success", warning: "warning", danger: "destructive" } as const satisfies Record<KitTone, string>;
export const KIT_BAR = { default: "default", muted: "default", primary: "default", success: "success", warning: "warning", danger: "destructive" } as const satisfies Record<KitTone, string>;
