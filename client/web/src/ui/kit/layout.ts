import type { CSSProperties } from "react";

// 视觉令牌 (#2625): 比例, 列宽, 间距, 字号只在这里定, Kit 件与插件渲染照取, 同一页的图与栅格才是一个尺寸体系; tools/check-kit-layout.ts 守
// tailwind 只认源码里的整段类名, 所以类名写全, 不拼接

/** 图框比例: poster 竖封面, square 方图, wide 横图 (截图); value 是宽 / 高。 */
export const KIT_RATIO = {
  poster: { value: 2 / 3, cls: "aspect-[2/3]" },
  square: { value: 1, cls: "aspect-square" },
  wide: { value: 16 / 9, cls: "aspect-video" },
} as const;
export type KitRatio = keyof typeof KIT_RATIO;

// 宽高差过 15% 才算竖图或横图, 差不多方的按方图, 免得 4:5 头像被当海报裁
const RATIO_SLACK = 1.15;
/** 按图的原始宽高分到三种框之一。 */
export const kitRatioOf = (w: number, h: number): KitRatio => (h > w * RATIO_SLACK ? "poster" : w > h * RATIO_SLACK ? "wide" : "square");

/** 栅格列宽 (rem): poster 海报墙一列, posterRow 横卡封面, hero 条目头封面, card 卡片栅格最小列, stat 数字格最小列, cell 格子最小边, media 详情竖图与方图, mediaWide 横图最大宽。 */
export const KIT_TRACK = { poster: "8rem", posterRow: "5rem", hero: "7rem", card: "20rem", stat: "8rem", cell: "2.75rem", media: "12rem", mediaWide: "40rem" } as const;

/** 同一组宽度的 tailwind 类 (与 KIT_TRACK 同值)。 */
export const KIT_W = { poster: "w-32", posterRow: "w-20", hero: "w-28", media: "w-48", mediaWide: "w-full max-w-[40rem]" } as const;

// 海报墙横向间距 0.75rem (gap-x-3), 列宽计算要减掉两道才能在窄容器里排下 3 列
const POSTER_GAP_X = "0.75rem";
const POSTER_MIN_COLS = 3;

/** 4px 网格上的间距档: 海报墙 x 12 / 卡间 y 20, 卡片栅格 12, 段内 8 / 10 / 12 / 16, 媒体对象图文之间 20。 */
export const KIT_GAP = {
  posterX: "gap-x-3",
  posterCardEnd: "pb-5",
  rail: "gap-3",
  rows: "gap-3",
  card: "gap-3",
  stat: "gap-x-8 gap-y-3",
  cell: "gap-1.5",
  tile: "gap-1.5",
  tight: "gap-2",
  section: "gap-2.5",
  loose: "gap-3",
  nodes: "gap-4",
  lead: "gap-5",
  block: "gap-4",
} as const;

/** 常用字样: 标题, 次行, 数字, 区块标题, 分组标题, 段标题。 */
export const KIT_TYPE = {
  title: "text-sm font-medium",
  sub: "text-xs text-sem-text-muted",
  num: "tabular-nums",
  stat: "text-lg font-semibold tabular-nums",
  block: "text-sm",
  group: "text-sm font-semibold",
  section: "text-sm font-medium",
} as const;

/** 海报墙: 固定列宽从左排, 任何容器里海报同尺寸; 窄到放不下 3 列时按 3 列均分。行高由每张海报的子网格对齐, 行间不留 gap (卡底 pb 给间距, 空行才能缩成 0)。 */
export const KIT_POSTER_GRID: CSSProperties = {
  gridTemplateColumns: `repeat(auto-fill, min(${KIT_TRACK.poster}, calc((100% - ${POSTER_MIN_COLS - 1} * ${POSTER_GAP_X}) / ${POSTER_MIN_COLS})))`,
  justifyContent: "start",
};

/** 一张海报在墙里占的五行: 封面, 标题, 次行, 进度, 快捷按钮; 每层包裹都要带, 子网格才接得上。 */
export const KIT_POSTER_SPAN = "grid min-w-0 grid-rows-subgrid row-span-5";

// 列最小宽不超过容器, 窄容器里退成一列而不溢出
const fill = (min: string): CSSProperties => ({ gridTemplateColumns: `repeat(auto-fill, minmax(min(${min}, 100%), 1fr))` });

/** 卡片栅格: 每列至少 KIT_TRACK.card。 */
export const KIT_CARD_GRID = fill(KIT_TRACK.card);
/** 数字格栅格: 每列至少 KIT_TRACK.stat, 多行也成列。 */
export const KIT_STAT_GRID = fill(KIT_TRACK.stat);
/** 格子栅格: 每格至少 KIT_TRACK.cell 见方 (手机 390 宽一排约 7 格)。 */
export const KIT_CELL_GRID: CSSProperties = { gridTemplateColumns: `repeat(auto-fill, minmax(${KIT_TRACK.cell}, 1fr))` };
/** 固定 n 列等分 (宫格)。 */
export const kitCols = (n: number): CSSProperties => ({ gridTemplateColumns: `repeat(${n}, minmax(0, 1fr))` });

/** 媒体对象 (段首图左图右文): 容器宽过 36rem (@xl) 才左右排, 图列宽同 KIT_W.media, 图文间距同 KIT_GAP.lead, 上下排时同 KIT_GAP.nodes。 */
export const KIT_LEAD = { row: "flex min-w-0 flex-col gap-4 @xl:flex-row @xl:items-start @xl:gap-5", media: "shrink-0 @xl:w-48", body: "min-w-0 flex-1" } as const;

/** 栅格类: fill 一列占满可收窄 (表单项), labelValue 窄标签列 + 值列 (小资料表)。 */
export const KIT_COLS = { fill: "grid-cols-[minmax(0,1fr)]", labelValue: "grid-cols-[2.5rem_minmax(0,1fr)]" } as const;
