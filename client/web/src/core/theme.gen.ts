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

/** 用户外观 (#230 合成顺序的最后一层), 字段与安卓 AppearancePrefs 同名: 强调色 (两端唯一的一组颜色选择, #780; 不选 = 皮肤自己的), 圆角, 紧凑。 */
export const APPEARANCE = {
  accents: ["#10A37F", "#3A7BF6", "#D97757", "#A86BFF"],
  radius: [8, 12, 16, 20, 24],
  compactSpacing: "0.21875rem",
} as const;

/** HX-UI 的 data-theme 固定成这一个 (#780): 颜色只在 外观 → 强调色 选, 不再有第二处。 */
export const HX_ACCENT = "ink" as const;
