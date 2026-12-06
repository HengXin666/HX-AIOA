import { FACE_GLYPH, ICON_IMG_PREFIX, ICON_MONO_PREFIX, PLACE_GLYPH, isGroupId, type PlaceKind } from "@hx-aioa/protocol";
import { Building2, Hash, Layers, MessagesSquare, User, type LucideIcon } from "lucide-react";
import { DynamicIcon, type IconName } from "lucide-react/dynamic";
import { useEffect, useState } from "react";
import { BRANDS, brandOf, type BrandId, type ClientLike } from "../../agentgui/brands";
import { useAvatar } from "../../core/avatars";

// 头像件 (#394, 与安卓 kit KitAvatar 同名): 真头像 > Agent 品牌 > 琉璃圆里的中性图形; 一律圆形。
// 人与认不出的 Agent 没图画 FACE_GLYPH (#462), 群与工作区 / 项目 / 域没设画 PLACE_GLYPH (#457); 不按哈希配吉祥物, 两端画得一样。
// 没有首字, 别的人形 / 机器人, 灰圆分支, 也不留开关 (npm run check:kit 的头像核对守着)。
// 看板娘 12 张 (与安卓 ca_avatar_01..12 同一份) 只给云 Agent 账号形象 (#187) 与截图假头像用
// 写成静态 new URL: Vite 照样打包成资源地址, 插件界面在 node 里静态渲染 (render.check) 也能加载这个模块
export const MASCOTS: string[] = [
  new URL("./mascot/01.webp", import.meta.url).href,
  new URL("./mascot/02.webp", import.meta.url).href,
  new URL("./mascot/03.webp", import.meta.url).href,
  new URL("./mascot/04.webp", import.meta.url).href,
  new URL("./mascot/05.webp", import.meta.url).href,
  new URL("./mascot/06.webp", import.meta.url).href,
  new URL("./mascot/07.webp", import.meta.url).href,
  new URL("./mascot/08.webp", import.meta.url).href,
  new URL("./mascot/09.webp", import.meta.url).href,
  new URL("./mascot/10.webp", import.meta.url).href,
  new URL("./mascot/11.webp", import.meta.url).href,
  new URL("./mascot/12.webp", import.meta.url).href,
];

const FNV_OFFSET = 2166136261;
const FNV_PRIME = 16777619;
/** 云 Agent 账号的默认形象: 账号 id 固定选一张, 与安卓 mascotIndex 同一个哈希; 不当人与 Agent 的头像兜底。 */
export function mascotIndex(seed: string): number {
  let h = FNV_OFFSET;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), FNV_PRIME);
  return (h >>> 0) % MASCOTS.length;
}
export const mascotOf = (seed: string): string => MASCOTS[mascotIndex(seed)]!;

export const KIT_AVATAR_PX = { xs: 20, sm: 24, default: 32, lg: 40, xl: 56 } as const;
export type KitAvatarSize = keyof typeof KIT_AVATAR_PX | number;
const BRAND_RATIO = 0.56;
const GLYPH_RATIO = 0.5;
const MONO_RATIO = 0.6;
// 与协议 PLACE_GLYPH 同名 (avatar.check 核对)
const PLACE_ICONS: Record<PlaceKind, LucideIcon> = { workspace: Building2, project: Layers, domain: Hash, group: MessagesSquare };
// 琉璃圆: 白 7% 底 + 白 10% 细边, 图形取前景色
const GLASS = "grid size-full place-items-center rounded-full bg-foreground/[0.07] text-foreground/75 ring-1 ring-inset ring-foreground/10";

type Props = {
  /** 头像图 id (走 /api/v1/avatars, 带凭证); 没有或拉不到时退到品牌 / 中性图形 */
  id?: string | null;
  /** 现成的图片地址 (网站图标, GitHub 头像); 加载失败同样退回 */
  src?: string | null;
  /** 自选图标引用 (协议 isIconRef): img: / svg: 加头像 id, 或图标库名字; 工作区 / 项目 / 域用 */
  icon?: string | null;
  /** 群与工作区 / 项目 / 域: 没设头像时画该类的中性图形, 不配吉祥物 */
  place?: PlaceKind;
  /** 名字: 图片的 alt; agent 时也用来认品牌 */
  name: string;
  /** Agent: 没有图时先认品牌 (Claude, Codex ...) */
  agent?: ClientLike | string | boolean;
  size?: KitAvatarSize;
  online?: boolean;
  className?: string;
};

type IconParts = { id?: string; mono?: boolean; glyph?: string };
function partsOf(icon?: string | null): IconParts {
  if (!icon) return {};
  if (icon.startsWith(ICON_IMG_PREFIX)) return { id: icon.slice(ICON_IMG_PREFIX.length) };
  if (icon.startsWith(ICON_MONO_PREFIX)) return { id: icon.slice(ICON_MONO_PREFIX.length), mono: true };
  return { glyph: icon };
}

function brandFor(agent: Props["agent"], name: string): BrandId | null {
  if (!agent) return null;
  return brandOf(agent === true ? name : agent) ?? (agent === true ? null : brandOf(name));
}

/** 圆形品牌头像: 有品牌色铺品牌色 + 白字形, 没有的铺白 + 黑字形 (同安卓 BrandAvatar)。 */
function BrandFace({ id, px }: { id: BrandId; px: number }) {
  const b = BRANDS[id];
  const bg = "color" in b ? b.color : "white";
  const ink = "color" in b ? "white" : "black";
  return (
    <span data-avatar="brand" data-brand={id} className="grid size-full place-items-center rounded-full" style={{ background: bg }}>
      <svg viewBox="0 0 24 24" aria-hidden width={px * BRAND_RATIO} height={px * BRAND_RATIO} fill={ink}>
        <title>{b.title}</title>
        <path d={b.d} />
      </svg>
    </span>
  );
}

/** 群与工作区 / 项目 / 域没设头像: 琉璃圆里画该类的图形; 自选了图标库名字就画那个名字。 */
function PlaceGlyph({ place, glyph, px }: { place: PlaceKind; glyph?: string; px: number }) {
  const Fallback = PLACE_ICONS[place];
  const s = Math.round(px * GLYPH_RATIO);
  return (
    <span data-avatar="place" data-place={place} data-glyph={glyph ?? PLACE_GLYPH[place]} className={GLASS}>
      {glyph ? <DynamicIcon name={glyph as IconName} size={s} fallback={() => <Fallback size={s} />} /> : <Fallback size={s} />}
    </span>
  );
}

/** 人与认不出的 Agent 没图: 琉璃圆里的人形, 撑满外层 (KitAvatar, Agent 客户端图标共用)。 */
export function FaceGlyph() {
  return (
    <span data-avatar="face" data-glyph={FACE_GLYPH} className={GLASS}>
      <User className="size-1/2" />
    </span>
  );
}

/** 单色上传图 (svg:): 琉璃圆里按前景色着色。 */
function MonoFace({ url, px }: { url: string; px: number }) {
  const s = Math.round(px * MONO_RATIO);
  const mask = `url(${url}) center / contain no-repeat`;
  return (
    <span data-avatar="photo" className={GLASS}>
      <span aria-hidden className="bg-current" style={{ width: s, height: s, mask, WebkitMask: mask }} />
    </span>
  );
}

export function KitAvatar({ id, src, icon, place, name, agent, size = "default", online, className = "" }: Props) {
  const px = typeof size === "number" ? size : KIT_AVATAR_PX[size];
  const parts = partsOf(icon);
  const fetched = useAvatar((id ?? parts.id) || undefined);
  const real = fetched ?? src ?? null;
  const [broken, setBroken] = useState<string | null>(null);
  useEffect(() => setBroken(null), [real]);
  const photo = real && broken !== real ? real : null;
  const brand = photo || place ? null : brandFor(agent, name);
  const face = photo ? (
    parts.mono ? (
      <MonoFace url={photo} px={px} />
    ) : (
      <img data-avatar="photo" src={photo} alt={name} draggable={false} onError={() => setBroken(photo)} className="size-full rounded-full object-cover" />
    )
  ) : place ? (
    <PlaceGlyph place={place} glyph={parts.glyph} px={px} />
  ) : brand ? (
    <BrandFace id={brand} px={px} />
  ) : (
    <FaceGlyph />
  );
  return (
    <span data-slot="kit-avatar" className={`relative inline-block shrink-0 rounded-full ${className}`} style={{ width: px, height: px }}>
      {face}
      {online !== undefined && <span aria-hidden className={`absolute bottom-0 right-0 size-2.5 rounded-full ring-2 ring-background ${online ? "bg-success" : "bg-muted-foreground"}`} />}
    </span>
  );
}

/** 一排叠放的头像 (Issue 指派人等), 超过 max 显示 +n。 */
export function KitAvatarStack({ people, max = 3, size = "sm" }: { people: Props[]; max?: number; size?: KitAvatarSize }) {
  if (!people.length) return null;
  return (
    <span className="flex items-center -space-x-1.5" title={people.map((p) => p.name).join(", ")}>
      {people.slice(0, max).map((p, i) => (
        <KitAvatar key={`${i}:${p.name}`} {...p} size={size} className="ring-2 ring-background" />
      ))}
      {people.length > max && <span className="pl-2.5 text-[10px] text-muted-foreground">+{people.length - max}</span>}
    </span>
  );
}

/** 会话头像的 place: 群 (服务端分配的数字群号) 没设头像画群图形; 单聊, 系统与来源会话照旧 (对方头像 / 品牌 / 人形)。 */
export const chatPlace = (channel: string): PlaceKind | undefined => (isGroupId(channel) ? "group" : undefined);
