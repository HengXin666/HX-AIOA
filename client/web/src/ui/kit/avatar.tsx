import { useEffect, useState } from "react";
import { BRANDS, brandOf, type BrandId, type ClientLike } from "../../agentgui/brands";
import { useAvatar } from "../../core/avatars";

// 头像件 (#394, 与安卓 kit KitAvatar 同名): 真头像 > Agent 品牌 > 仓库吉祥物图 (看板娘 12 张, 与安卓 ca_avatar_01..12 同一份); 一律圆形。
// 没有首字, 人形, 机器人, 灰圆分支, 也不留开关 (npm run check:kit 的头像核对守着)。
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
/** 种子 (账号 id, 群号, 名字) 固定选一张吉祥物, 与安卓 mascotIndex 同一个哈希。 */
export function mascotIndex(seed: string): number {
  let h = FNV_OFFSET;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), FNV_PRIME);
  return (h >>> 0) % MASCOTS.length;
}
export const mascotOf = (seed: string): string => MASCOTS[mascotIndex(seed)]!;

export const KIT_AVATAR_PX = { xs: 20, sm: 24, default: 32, lg: 40, xl: 56 } as const;
export type KitAvatarSize = keyof typeof KIT_AVATAR_PX | number;
const BRAND_RATIO = 0.56;

type Props = {
  /** 头像图 id (走 /api/v1/avatars, 带凭证); 没有或拉不到时退到品牌 / 吉祥物 */
  id?: string | null;
  /** 现成的图片地址 (网站图标, GitHub 头像); 加载失败同样退到吉祥物 */
  src?: string | null;
  /** 名字: 图片的 alt; agent 时也用来认品牌 */
  name: string;
  /** 选哪张吉祥物, 默认用 name */
  seed?: string;
  /** Agent: 没有图时先认品牌 (Claude, Codex ...) */
  agent?: ClientLike | string | boolean;
  size?: KitAvatarSize;
  online?: boolean;
  className?: string;
};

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

export function KitAvatar({ id, src, name, seed, agent, size = "default", online, className = "" }: Props) {
  const px = typeof size === "number" ? size : KIT_AVATAR_PX[size];
  const fetched = useAvatar(id ?? undefined);
  const real = fetched ?? src ?? null;
  const [broken, setBroken] = useState<string | null>(null);
  useEffect(() => setBroken(null), [real]);
  const photo = real && broken !== real ? real : null;
  const brand = photo ? null : brandFor(agent, name);
  return (
    <span data-slot="kit-avatar" className={`relative inline-block shrink-0 rounded-full ${className}`} style={{ width: px, height: px }}>
      {photo ? (
        <img data-avatar="photo" src={photo} alt={name} draggable={false} onError={() => setBroken(photo)} className="size-full rounded-full object-cover" />
      ) : brand ? (
        <BrandFace id={brand} px={px} />
      ) : (
        <img data-avatar="mascot" src={mascotOf(seed || name)} alt={name} draggable={false} loading="lazy" decoding="async" className="size-full rounded-full object-cover" />
      )}
      {online !== undefined && <span aria-hidden className={`absolute bottom-0 right-0 size-2.5 rounded-full ring-2 ring-background ${online ? "bg-success" : "bg-muted-foreground"}`} />}
    </span>
  );
}

/** 一排叠放的头像 (Issue 指派人等), 超过 max 显示 +n。 */
export function KitAvatarStack({ people, max = 3, size = "sm" }: { people: Props[]; max?: number; size?: KitAvatarSize }) {
  if (!people.length) return null;
  return (
    <span className="flex items-center -space-x-1.5" title={people.map((p) => p.name).join(", ")}>
      {people.slice(0, max).map((p) => (
        <KitAvatar key={p.seed ?? p.name} {...p} size={size} className="ring-2 ring-background" />
      ))}
      {people.length > max && <span className="pl-2.5 text-[10px] text-muted-foreground">+{people.length - max}</span>}
    </span>
  );
}
