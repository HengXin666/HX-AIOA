// 由 tools/gen-theme.mjs 从 design/theme.json 生成, 请勿手改
import type { ThemeToken } from "@hx-aioa/protocol";

/** 语义令牌 -> HX-UI CSS 变量; 第一个是 --sem-* 的来源, 主题插件覆盖时全都写。 */
export const THEME_VARS = {
  background: ["--background"],
  card: ["--card"],
  popover: ["--popover"],
  sidebar: ["--sidebar"],
  muted: ["--muted", "--secondary"],
  border: ["--border"],
  text: ["--foreground", "--card-foreground"],
  textMuted: ["--muted-foreground"],
  accent: ["--primary", "--brand"],
  onAccent: ["--primary-foreground"],
  success: ["--success"],
  warning: ["--warning"],
  danger: ["--destructive"],
  info: ["--info"],
  chart1: ["--chart-1"],
  chart2: ["--chart-2"],
  chart3: ["--chart-3"],
  chart4: ["--chart-4"],
  chart5: ["--chart-5"],
} as const satisfies Record<ThemeToken, readonly string[]>;
