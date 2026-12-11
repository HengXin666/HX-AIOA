// 配色 (#214 起归 AIOA Kit): tone 到语义令牌的表由 design/theme.json 生成 (tone.gen.ts, #230), 这里只放取色函数
import { SERIES } from "./tone.gen";

export * from "./tone.gen";
export const seriesOf = (i: number): string => SERIES[i % SERIES.length]!;
// 颜色的淡底: 图标方块, 指标块, 选中行都用它
export const tint = (color: string, pct = 14) => `color-mix(in oklab, ${color} ${pct}%, transparent)`;
