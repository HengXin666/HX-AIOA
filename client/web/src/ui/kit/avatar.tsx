import { FACE_GLYPH, ICON_IMG_PREFIX, ICON_MONO_PREFIX, PLACE_GLYPH, POINT_AVATAR_FALLBACK, animeFace, isGroupId, type PlaceKind } from "@hx-aioa/protocol";
import { Building2, Hash, Layers, MessagesSquare, User, type LucideIcon } from "lucide-react";
import { DynamicIcon, type IconName } from "lucide-react/dynamic";
import { useEffect, useMemo, useState } from "react";
import { BRANDS, brandOf, type BrandId, type ClientLike } from "../../agentgui/brands";
import { useAvatar } from "../../core/avatars";

// 头像件 (#394, 与安卓 kit KitAvatar 同名): 真头像 > Agent 品牌 > 兜底; 一律圆形。画什么由必填的 face 定 (#469)。
// 人, 认不出的 Agent, 非账号来源没图画按种子组合出的二次元头像 (#757, 切点 ui.avatar.fallback, 协议 animeFace, 两端同一套部件与挑法); 群与工作区 / 项目 / 域没设画 PLACE_GLYPH (#457)。
// 没有首字, 别的人形 / 机器人, 灰圆分支, 也不留开关 (pnpm run check:kit 的头像核对守着)。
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
const GLASS = "grid size-full place-items-center rounded-full bg-sem-text/[0.07] text-sem-text/75 ring-1 ring-inset ring-sem-text/10";

/**
 * 头像画什么 (#469): 调用方必须说明对象是什么, 没有默认值, 漏传编译不过。
 * 人只经 PersonAvatar (src/ui/people/PersonAvatar.tsx, 按 uid 取账号头像) 造, 别处写 kind: "person" 头像核对会报。
 */
export type Face =
  /** 本站账号的人: photo 是账号头像 id, 没设画二次元头像; seed 是兜底的种子 (账号 uid, 没给按名字) */
  | { kind: "person"; photo: string | undefined; seed?: string }
  /** Agent / 外接机器人: 有图画图, 认得品牌画品牌, 否则二次元头像; brand 为 false 时不认品牌 (归进 其他 的产品, 同安卓 Face.Agent(null)) */
  | { kind: "agent"; brand: ClientLike | string | boolean; photo?: string | null; seed?: string }
  /** 工作区 / 项目 / 域 / 群: 有图画图 (icon 是自选图标引用, 协议 isIconRef), 没设画该类图形 */
  | { kind: "place"; place: PlaceKind; photo?: string | null; icon?: string | null }
  /** 会话: 数字群号按群, 其余 (单聊是服务端填的对方头像, 来源会话) 用会话资料上的头像, 没有画二次元头像 (种子是会话 id) */
  | { kind: "chat"; channel: string; photo: string | null | undefined }
  /** 不是本站账号: 外站图片 src (GitHub 头像, 网站图标) 或主人给系统发送者设的图 photo; 没有画二次元头像 */
  | { kind: "other"; photo?: string | null; src?: string | null; seed?: string };

/** 兜底的种子: 调用方给的 (账号 uid, Agent 生成的种子或来源 id), 会话用会话 id, 都没有用名字。 */
const seedOf = (who: Face, name: string): string => ("seed" in who && who.seed) || (who.kind === "chat" ? who.channel : "") || name;

type Props = {
  face: Face;
  /** 名字: 图片的 alt; Agent 时也用来认品牌 */
  name: string;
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

/** 头像现在画的那张图 (看大图用): 自选图或账号头像的地址, 外站图; 只有图形兜底时给 null。 */
export function useFaceSrc(who: Face): string | null {
  const parts = partsOf(who.kind === "place" ? who.icon : null);
  const id = ("photo" in who ? who.photo : null) || parts.id || undefined;
  return useAvatar(id) ?? (who.kind === "other" ? (who.src ?? null) : null);
}

function brandFor(agent: ClientLike | string | boolean, name: string): BrandId | null {
  if (agent === false) return null;
  return brandOf(agent === true ? name : agent) ?? (agent === true ? null : brandOf(name));
}

const placeOf = (face: Face): PlaceKind | undefined => (face.kind === "place" ? face.place : face.kind === "chat" && isGroupId(face.channel) ? "group" : undefined);

/** 圆形品牌头像: 有品牌色铺品牌色 + 白字形, 没有的铺白 + 黑字形 (同安卓 BrandAvatar)。 */
function BrandFace({ id, px }: { id: BrandId; px: number }) {
  const b = BRANDS[id];
  const bg = "color" in b ? b.color : "white";
  const ink = "color" in b ? "white" : "black";
  return (
    <span data-avatar="brand" data-brand={id} className="grid size-full place-items-center rounded-full" style={{ background: bg }}>
      <svg viewBox="0 0 24 24" aria-hidden width={px * BRAND_RATIO} height={px * BRAND_RATIO} fill={ink}>
        <title>{b.title}</title>
        <path d={b.d} fillRule={"evenodd" in b ? "evenodd" : undefined} />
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

/**
 * 没设头像的兜底 (#757, 切点 ui.avatar.fallback): 协议 animeFace 按种子组合出的二次元头像, 撑满外层; 同一个种子两端画得一样。
 * P4 落地前插件的皮按 data-point 认这一处, 画法只调协议同一个函数。
 */
export function AnimeFace({ seed }: { seed: string }) {
  const layers = useMemo(() => animeFace(seed), [seed]);
  return (
    <svg data-avatar="anime" data-seed={seed} data-point={POINT_AVATAR_FALLBACK} viewBox="0 0 100 100" aria-hidden className="block size-full rounded-full">
      {layers.map((l, i) => (
        <path key={i} d={l.d} fill={l.fill ?? "none"} stroke={l.stroke} strokeWidth={l.stroke ? (l.w ?? 1) : undefined} strokeLinecap={l.stroke ? "round" : undefined} strokeLinejoin={l.stroke ? "round" : undefined} opacity={l.o} />
      ))}
    </svg>
  );
}

/** 琉璃圆里的人形, 撑满外层 (Agent 客户端图标等非头像处用; 头像的兜底是 AnimeFace)。 */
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

export function KitAvatar({ face: who, name, size = "default", online, className = "" }: Props) {
  const px = typeof size === "number" ? size : KIT_AVATAR_PX[size];
  const parts = partsOf(who.kind === "place" ? who.icon : null);
  const id = ("photo" in who ? who.photo : null) || parts.id || undefined;
  const fetched = useAvatar(id);
  const real = fetched ?? (who.kind === "other" ? who.src : null) ?? null;
  const place = placeOf(who);
  const [broken, setBroken] = useState<string | null>(null);
  useEffect(() => setBroken(null), [real]);
  const photo = real && broken !== real ? real : null;
  const brand = photo || place || who.kind !== "agent" ? null : brandFor(who.brand, name);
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
    <AnimeFace seed={seedOf(who, name)} />
  );
  return (
    <span data-slot="kit-avatar" data-photo={id} className={`relative inline-block shrink-0 rounded-full ${className}`} style={{ width: px, height: px }}>
      {face}
      {online !== undefined && <span aria-hidden className={`absolute bottom-0 right-0 size-2.5 rounded-full ring-2 ring-sem-background ${online ? "bg-sem-success" : "bg-sem-text-muted"}`} />}
    </span>
  );
}

/** 一排叠放的头像 (Issue 指派人等), 超过 max 显示 +n。 */
export function KitAvatarStack({ people, max = 3, size = "sm" }: { people: { face: Face; name: string }[]; max?: number; size?: KitAvatarSize }) {
  if (!people.length) return null;
  return (
    <span className="flex items-center -space-x-1.5" title={people.map((p) => p.name).join(", ")}>
      {people.slice(0, max).map((p, i) => (
        <KitAvatar key={`${i}:${p.name}`} face={p.face} name={p.name} size={size} className="ring-2 ring-sem-background" />
      ))}
      {people.length > max && <span className="pl-2.5 text-[10px] text-sem-text-muted">+{people.length - max}</span>}
    </span>
  );
}
