import { OTHER_PRODUCT, shownProduct, type AgentFamily, type AgentFeatured } from "./agent-kinds";
import type { AgentProduct } from "./ctx";
import ANIME_FILE from "./anime-face.json";

// 接入 Agent 的头像 (#711): 服务端经切点 agent.face 算好随本群在读下发, 两端所有画它的地方 (@ 候选与胶囊, 消息, 回合卡头, 成员与 Agent 列表) 只画这个字段
// avatar: 接入人设的图 id (GET /avatars/{id}); seed: 它第一次接入时给自己生成的二次元头像种子 (切点 agent.face.generate); product: 单独展示的产品, 两端按它画品牌
// 画法: avatar > seed > product > 两端同一个兜底 (按来源 id 组合出的二次元头像, 切点 ui.avatar.fallback)
export type AgentFace = { avatar?: string; seed?: string; product?: AgentProduct };
export const POINT_AGENT_FACE = "agent.face";
// 第一次接入时给自己生成头像 (服务端切点): core 按令牌 id 与接入时间出一个种子存进令牌; 用户设过图的不生成
export const POINT_AGENT_FACE_GENERATE = "agent.face.generate";
// 谁能改接入 Agent 的名字与头像 (服务端切点): core 只有颁发令牌的人 (创建者); 两端入口照服务端下发的 canEdit 出
export const POINT_AGENT_PROFILE = "agent.grant.profile";
// 没设头像时的兜底画法 (界面切点): core 是 animeFace(seed); 插件可换整套部件或在上面再盖一层
export const POINT_AVATAR_FALLBACK = "ui.avatar.fallback";
export type AgentFaceInput = { avatar?: string; seed?: string; product?: AgentProduct; family: AgentFamily; featured: AgentFeatured };

/** 切点 agent.face 的 core: 主人设的图 > 自己生成的头像 (有图时不给 seed) > 单独展示的产品 > 空 (兜底); product 照旧随附, 两端有 avatar 或 seed 时不画品牌。 */
export function agentFace({ avatar, seed, product, family, featured }: AgentFaceInput): AgentFace {
  const shown = shownProduct(family, product, featured);
  return { ...(avatar ? { avatar } : seed ? { seed } : {}), ...(shown !== OTHER_PRODUCT ? { product: shown } : {}) };
}

// ---- 二次元默认头像 (组合生成) ----
// 部件与调色板在 anime-face.json (100x100 坐标, 颜色写调色板键), 两端同一份; 安卓的 AnimeFaceParts.kt 由 pnpm run gen:anime-face 从它生成, 挑法照抄本文件
export type AnimeLayer = { d: string; fill?: string; stroke?: string; w?: number; o?: number };
type Palette = Record<string, string>;
export type AnimePaletteKind = "bg" | "hair" | "skin" | "eye" | "cloth" | "acc";
export type AnimePartKind = "deco" | "back" | "neck" | "cloth" | "face" | "blush" | "eyes" | "mouth" | "front" | "acc";
export type AnimeParts = { fixed: Palette; palettes: Record<AnimePaletteKind, Palette[]>; bg: string; parts: Record<AnimePartKind, AnimeLayer[][]>; accAvoid: Record<string, { back?: number[] }> };
export const ANIME_PARTS = ANIME_FILE as unknown as AnimeParts;

// 挑选顺序 (两端一致, 改了要同步安卓并重新生成): 每一项从同一个随机序列里取一个数取模
export const ANIME_SLOTS = ["deco", "back", "cloth", "clothColor", "face", "skin", "blush", "eyes", "eyeColor", "mouth", "front", "hairColor", "bgColor", "acc", "accColor"] as const;
export type AnimeSlot = (typeof ANIME_SLOTS)[number];
export type AnimePick = Record<AnimeSlot, number>;
// 槽位 -> 它从哪张表里挑
const SLOT_SOURCE: Record<AnimeSlot, { part: AnimePartKind } | { palette: AnimePaletteKind }> = {
  deco: { part: "deco" },
  back: { part: "back" },
  cloth: { part: "cloth" },
  clothColor: { palette: "cloth" },
  face: { part: "face" },
  skin: { palette: "skin" },
  blush: { part: "blush" },
  eyes: { part: "eyes" },
  eyeColor: { palette: "eye" },
  mouth: { part: "mouth" },
  front: { part: "front" },
  hairColor: { palette: "hair" },
  bgColor: { palette: "bg" },
  acc: { part: "acc" },
  accColor: { palette: "acc" },
};
// 从下往上画 (背景, 后发, 脖子, 衣服, 脸, 腮红, 眼, 嘴, 刘海, 配饰)
const DRAW_ORDER: readonly (AnimePartKind | "bgFill")[] = ["bgFill", "deco", "back", "neck", "cloth", "face", "blush", "eyes", "mouth", "front", "acc"];
const TONE = "tone";

const FNV_OFFSET = 2166136261;
const FNV_PRIME = 16777619;
/** FNV-1a 32 位 (与两端 mascotIndex 同一个哈希)。 */
export function fnv32(s: string): number {
  let h = FNV_OFFSET;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), FNV_PRIME);
  return h >>> 0;
}

const MULBERRY = 0x6d2b79f5;
/** mulberry32: 种子定了序列就定了, 安卓 AnimeFace.kt 逐位照抄。 */
function rng(seed: string): () => number {
  let a = fnv32(seed) | 0;
  return () => {
    a = (a + MULBERRY) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return (t ^ (t >>> 14)) >>> 0;
  };
}

const sizeOf = (p: AnimeParts, s: AnimeSlot): number => {
  const src = SLOT_SOURCE[s];
  return "part" in src ? p.parts[src.part].length : p.palettes[src.palette].length;
};
// 撞了就顺延到下一个, 一圈都撞就保持原样
const shift = (i: number, n: number, bad: (i: number) => boolean): number => {
  let x = i;
  for (let k = 0; k < n && bad(x); k++) x = (x + 1) % n;
  return x;
};

/** 按种子挑部件: 同一个种子两端挑得一样; 配色约束: 背景不与发色同色系, 衣服不与背景同色系, 配饰不与发色同色系, 配饰避开冲突的后发。 */
export function animePick(seed: string, p: AnimeParts = ANIME_PARTS): AnimePick {
  const next = rng(seed);
  const pick = {} as AnimePick;
  for (const s of ANIME_SLOTS) pick[s] = next() % sizeOf(p, s);
  const hairTone = p.palettes.hair[pick.hairColor]![TONE];
  pick.bgColor = shift(pick.bgColor, sizeOf(p, "bgColor"), (i) => p.palettes.bg[i]![TONE] === hairTone);
  const bgTone = p.palettes.bg[pick.bgColor]![TONE];
  pick.clothColor = shift(pick.clothColor, sizeOf(p, "clothColor"), (i) => p.palettes.cloth[i]![TONE] === bgTone);
  pick.accColor = shift(pick.accColor, sizeOf(p, "accColor"), (i) => p.palettes.acc[i]![TONE] === hairTone);
  pick.acc = shift(pick.acc, sizeOf(p, "acc"), (i) => (p.accAvoid[String(i)]?.back ?? []).includes(pick.back));
  return pick;
}

/** 一个种子的全部图层 (颜色已换成色值), 从下往上画; Web 拼成 SVG, 安卓在 Canvas 上画同一份。 */
export function animeFace(seed: string, p: AnimeParts = ANIME_PARTS): AnimeLayer[] {
  const k = animePick(seed, p);
  const ink: Palette = { ...p.fixed, ...p.palettes.bg[k.bgColor], ...p.palettes.hair[k.hairColor], ...p.palettes.skin[k.skin], ...p.palettes.eye[k.eyeColor], ...p.palettes.cloth[k.clothColor], ...p.palettes.acc[k.accColor] };
  const idx: Record<AnimePartKind, number> = { deco: k.deco, back: k.back, neck: 0, cloth: k.cloth, face: k.face, blush: k.blush, eyes: k.eyes, mouth: k.mouth, front: k.front, acc: k.acc };
  const color = (c?: string) => (c === undefined ? undefined : (ink[c] ?? c));
  return DRAW_ORDER.flatMap((part) => (part === "bgFill" ? [{ d: p.bg, fill: "bg" }] : (p.parts[part][idx[part]] ?? []))).map((l) => {
    const out: AnimeLayer = { d: l.d };
    const fill = color(l.fill);
    const stroke = color(l.stroke);
    if (fill) out.fill = fill;
    if (stroke) out.stroke = stroke;
    if (l.w !== undefined) out.w = l.w;
    if (l.o !== undefined) out.o = l.o;
    return out;
  });
}

/** 整张 SVG 文本 (预览图, 通知图标等不能直接画图层的地方); 方形, 显示处自己裁圆。 */
export function animeFaceSvg(seed: string, px = 100, p: AnimeParts = ANIME_PARTS): string {
  const body = animeFace(seed, p)
    .map((l) => `<path d="${l.d}" fill="${l.fill ?? "none"}"${l.stroke ? ` stroke="${l.stroke}" stroke-width="${l.w ?? 1}" stroke-linecap="round" stroke-linejoin="round"` : ""}${l.o !== undefined ? ` opacity="${l.o}"` : ""}/>`)
    .join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="${px}" height="${px}">${body}</svg>`;
}

/** 组合总数 (不计配色约束), 预览与单测用。 */
export const animeCombos = (p: AnimeParts = ANIME_PARTS): number => ANIME_SLOTS.reduce((n, s) => n * sizeOf(p, s), 1);

/** 第一次接入时生成头像的 core 种子: 令牌 id + 接入时间, 同一把令牌每次接入重来也不会撞上同一张兜底图。 */
export const animeSeedOf = (id: string, now: number): string => `${id}.${now.toString(36)}`;
