// 主题令牌 (#230): 语义令牌表由 design/theme.json 生成到 theme.gen.ts, 这里是主题插件契约 1.0 的旧名
export { THEME_SEMANTIC, THEME_LEGACY, type ThemeToken } from "./theme.gen";

// 主题插件能覆盖的颜色令牌 (契约 1.0), 每个旧名经 THEME_LEGACY 落到语义令牌
export const THEME_TOKENS = ["background", "surface", "surfaceAlt", "border", "text", "textSecondary", "accent", "onAccent", "success", "warning", "danger"] as const;
export type ThemeLegacyToken = (typeof THEME_TOKENS)[number];
// 品牌锁定 (#214): 语义色全局同义 (成功, 警告, 危险), 主题插件不能改; 只换中性色与强调色
export const THEME_LOCKED: readonly string[] = ["success", "warning", "danger"];
