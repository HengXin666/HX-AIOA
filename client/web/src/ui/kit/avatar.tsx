import { FACE_GLYPH, ICON_IMG_PREFIX, ICON_MONO_PREFIX, PLACE_GLYPH, POINT_AVATAR_FALLBACK, animeAvatarIndex, builtinAsset, fnv32, isGroupId, senderLook, type AvatarShown, type PlaceKind, type SenderLook } from "@hx-aioa/protocol";
import { Building2, Hash, Layers, MessagesSquare, User, type LucideIcon } from "lucide-react";
import { DynamicIcon, type IconName } from "lucide-react/dynamic";
import { useEffect, useState } from "react";
import { BRANDS, brandOf, type BrandId, type ClientLike } from "../../agentgui/brands";
import { customIcon } from "./agent-icon";
import { useAvatar, useAvatarImage } from "../../core/avatars";

// 头像件 (#394, 与安卓 kit KitAvatar 同名): 真头像 > Agent 品牌 > 兜底; 一律圆形。画什么由必填的 face 定 (#469)。
// 认不出品牌的 Agent 没图画按种子选的内置二次元头像 (#757, 切点 ui.avatar.fallback, 协议 animeAvatarIndex, 图与安卓 anime_avatar_01..61 同一份); 人与非账号来源 (推送来源, 邮件, 通知) 画 FACE_GLYPH (#462); 群与工作区 / 项目 / 域没设画 PLACE_GLYPH (#457)。
// 动图头像 (#2129): 默认画首帧, 右下角 "GIF" 标说明它会动 (列表, 消息, 成员行); play 时画原图在动 (资料卡等 KitAvatarEdit 入口与大图)。
// 系统发送者与 "系统通知" 群画琉璃圆 + 来源图形 (#859, 只经协议 senderLook 取, 切点 ui.sender.face), 不按来源上色, 两端画得一样。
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

// 内置二次元头像 61 张 (#757, 协议 ANIME_AVATAR_COUNT, 与安卓 anime_avatar_01..61 同一份), 只给没设头像的 Agent; 写法同 MASCOTS
export const ANIME_AVATARS: string[] = [
  new URL("./anime/01.webp", import.meta.url).href,
  new URL("./anime/02.webp", import.meta.url).href,
  new URL("./anime/03.webp", import.meta.url).href,
  new URL("./anime/04.webp", import.meta.url).href,
  new URL("./anime/05.webp", import.meta.url).href,
  new URL("./anime/06.webp", import.meta.url).href,
  new URL("./anime/07.webp", import.meta.url).href,
  new URL("./anime/08.webp", import.meta.url).href,
  new URL("./anime/09.webp", import.meta.url).href,
  new URL("./anime/10.webp", import.meta.url).href,
  new URL("./anime/11.webp", import.meta.url).href,
  new URL("./anime/12.webp", import.meta.url).href,
  new URL("./anime/13.webp", import.meta.url).href,
  new URL("./anime/14.webp", import.meta.url).href,
  new URL("./anime/15.webp", import.meta.url).href,
  new URL("./anime/16.webp", import.meta.url).href,
  new URL("./anime/17.webp", import.meta.url).href,
  new URL("./anime/18.webp", import.meta.url).href,
  new URL("./anime/19.webp", import.meta.url).href,
  new URL("./anime/20.webp", import.meta.url).href,
  new URL("./anime/21.webp", import.meta.url).href,
  new URL("./anime/22.webp", import.meta.url).href,
  new URL("./anime/23.webp", import.meta.url).href,
  new URL("./anime/24.webp", import.meta.url).href,
  new URL("./anime/25.webp", import.meta.url).href,
  new URL("./anime/26.webp", import.meta.url).href,
  new URL("./anime/27.webp", import.meta.url).href,
  new URL("./anime/28.webp", import.meta.url).href,
  new URL("./anime/29.webp", import.meta.url).href,
  new URL("./anime/30.webp", import.meta.url).href,
  new URL("./anime/31.webp", import.meta.url).href,
  new URL("./anime/32.webp", import.meta.url).href,
  new URL("./anime/33.webp", import.meta.url).href,
  new URL("./anime/34.webp", import.meta.url).href,
  new URL("./anime/35.webp", import.meta.url).href,
  new URL("./anime/36.webp", import.meta.url).href,
  new URL("./anime/37.webp", import.meta.url).href,
  new URL("./anime/38.webp", import.meta.url).href,
  new URL("./anime/39.webp", import.meta.url).href,
  new URL("./anime/40.webp", import.meta.url).href,
  new URL("./anime/41.webp", import.meta.url).href,
  new URL("./anime/42.webp", import.meta.url).href,
  new URL("./anime/43.webp", import.meta.url).href,
  new URL("./anime/44.webp", import.meta.url).href,
  new URL("./anime/45.webp", import.meta.url).href,
  new URL("./anime/46.webp", import.meta.url).href,
  new URL("./anime/47.webp", import.meta.url).href,
  new URL("./anime/48.webp", import.meta.url).href,
  new URL("./anime/49.webp", import.meta.url).href,
  new URL("./anime/50.webp", import.meta.url).href,
  new URL("./anime/51.webp", import.meta.url).href,
  new URL("./anime/52.webp", import.meta.url).href,
  new URL("./anime/53.webp", import.meta.url).href,
  new URL("./anime/54.webp", import.meta.url).href,
  new URL("./anime/55.webp", import.meta.url).href,
  new URL("./anime/56.webp", import.meta.url).href,
  new URL("./anime/57.webp", import.meta.url).href,
  new URL("./anime/58.webp", import.meta.url).href,
  new URL("./anime/59.webp", import.meta.url).href,
  new URL("./anime/60.webp", import.meta.url).href,
  new URL("./anime/61.webp", import.meta.url).href,
];

/** 云 Agent 账号的默认形象: 账号 id 固定选一张, 与安卓 mascotIndex 同一个哈希; 不当人与 Agent 的头像兜底。 */
export function mascotIndex(seed: string): number {
  return fnv32(seed) % MASCOTS.length;
}
export const mascotOf = (seed: string): string => MASCOTS[mascotIndex(seed)]!;

/** 内置包的一张 (协议 builtinAsset 的文件名 anime/07, mascot/03) 换成本端资源地址; 认不出给 null。 */
export function builtinSrc(item: string): string | null {
  const a = builtinAsset(item);
  return a ? ((a.dir === "anime" ? ANIME_AVATARS : MASCOTS)[a.index] ?? null) : null;
}

/** 服务端下发的 shown (#2123, 协议 AvatarShown) 拆成图 id 与内置图地址; 空的 ({}) 两个都没有, 交回原有兜底。 */
function shownParts(shown: AvatarShown | undefined): { id?: string; builtin?: string } {
  if (!shown) return {};
  if ("img" in shown && shown.img) return { id: shown.img };
  if ("builtin" in shown && shown.builtin) return { builtin: builtinSrc(shown.builtin) ?? undefined };
  return {};
}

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
  /** 本站账号的人: photo 是账号头像 id, 没设画人形 */
  | { kind: "person"; photo: string | undefined }
  /** Agent / 外接机器人: 服务端下发的 shown 优先 (#2123), 其次有图画图, 认得品牌画品牌, 否则按 seed (生成的种子或来源 id, 没给按名字) 画内置二次元头像; brand 为 false 时不认品牌 (归进 其他 的产品, 同安卓 Face.Agent(null)) */
  | { kind: "agent"; brand: ClientLike | string | boolean; photo?: string | null; seed?: string; shown?: AvatarShown }
  /** 工作区 / 项目 / 域 / 群: 有图画图 (icon 是自选图标引用, 协议 isIconRef), 没设画该类图形 */
  | { kind: "place"; place: PlaceKind; photo?: string | null; icon?: string | null }
  /** 会话: 数字群号按群, 其余 (单聊是服务端填的对方头像, 来源会话) 用会话资料上的头像, 没有画人形 */
  | { kind: "chat"; channel: string; photo: string | null | undefined }
  /** 系统发送者与系统会话 (#859): 主人设的图 photo > 认得的品牌 brand (名字提示, 如发件人) > 来源图形 glyph (协议 senderLook 给的图标名), 画在琉璃圆里 */
  | { kind: "system"; glyph: string; photo?: string | null; brand?: string; shown?: AvatarShown }
  /** 不是本站账号: 外站图片 src (GitHub 头像, 网站图标) 或主人给系统发送者设的图 photo; brand 是按名字认品牌 (邮件发件方); 都没有画人形, 不套二次元头像; shown 是服务端下发的 (头像包里的一张, #2123), 有就先画它 */
  | { kind: "other"; photo?: string | null; src?: string | null; brand?: string; shown?: AvatarShown };

/** 切点 ui.sender.face 的结果 (协议 senderLook) 转成 Face (shown 是服务端下发的那张, #2123, 有就先画): 来源图形画琉璃圆, 品牌画品牌, 认不出品牌的 Agent 按 seed 画二次元兜底 (#757), 认不出的来源画人形; 不在组件里按来源分支。hint 是认品牌用的名字 (发件人)。 */
export function lookFace(look: SenderLook, hint?: string, shown?: AvatarShown): Face {
  const s = shown ? { shown } : {};
  if (look.kind === "agent") return { kind: "agent", brand: look.brand ?? false, photo: look.image, ...(look.seed ? { seed: look.seed } : {}), ...s };
  if (look.kind === "system" && look.glyph) return { kind: "system", glyph: look.glyph, photo: look.image, ...(hint ? { brand: hint } : {}), ...s };
  return { kind: "other", photo: look.image, ...s };
}

type Props = {
  face: Face;
  /** 名字: 图片的 alt; Agent 时也用来认品牌 */
  name: string;
  size?: KitAvatarSize;
  online?: boolean;
  /** 动图头像在动: 资料卡与换头像入口 (KitAvatarEdit) 才给; 不给画首帧 + GIF 标 */
  play?: boolean;
  className?: string;
};

/** 动图标识小于这个尺寸不画 (xs 头像上糊成一点) */
const GIF_TAG_MIN_PX = 24;

type IconParts = { id?: string; mono?: boolean; glyph?: string };
function partsOf(icon?: string | null): IconParts {
  if (!icon) return {};
  if (icon.startsWith(ICON_IMG_PREFIX)) return { id: icon.slice(ICON_IMG_PREFIX.length) };
  if (icon.startsWith(ICON_MONO_PREFIX)) return { id: icon.slice(ICON_MONO_PREFIX.length), mono: true };
  return { glyph: icon };
}

const shownOf = (who: Face) => shownParts("shown" in who ? who.shown : undefined);

/** 头像现在画的那张图 (看大图用): 下发的 shown, 自选图或账号头像的地址, 外站图; 只有图形兜底时给 null。 */
export function useFaceSrc(who: Face): string | null {
  const parts = partsOf(who.kind === "place" ? who.icon : null);
  const shown = shownOf(who);
  const id = shown.id || (shown.builtin ? undefined : ("photo" in who ? who.photo : null) || parts.id) || undefined;
  return useAvatar(id) ?? shown.builtin ?? (who.kind === "other" ? (who.src ?? null) : null);
}

function brandFor(agent: ClientLike | string | boolean, name: string): BrandId | null {
  if (agent === false) return null;
  return brandOf(agent === true ? name : agent) ?? (agent === true ? null : brandOf(name));
}

const placeOf = (face: Face): PlaceKind | undefined => (face.kind === "place" ? face.place : face.kind === "chat" && isGroupId(face.channel) ? "group" : undefined);

/** 系统来源图形: 系统发送者自带, 会话按协议 senderLook 认 (如 "系统通知" 群)。 */
function systemOf(face: Face): string | undefined {
  if (face.kind === "system") return face.glyph;
  if (face.kind !== "chat") return undefined;
  const look = senderLook({ channel: face.channel });
  return look.kind === "system" ? look.glyph : undefined;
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

/** 系统发送者没设图: 琉璃圆里的来源图形, 单色取前景色; 自绘图标 (协议 CUSTOM_GLYPHS, 如 FN_ICON 的 agent / github) 先查, 本端没有这个图形时画人形。 */
function SystemGlyph({ glyph, px }: { glyph: string; px: number }) {
  const s = Math.round(px * GLYPH_RATIO);
  const Custom = customIcon(glyph);
  return (
    <span data-avatar="system" data-glyph={glyph} className={GLASS}>
      {Custom ? <Custom size={s} /> : <DynamicIcon name={glyph as IconName} size={s} fallback={() => <User size={s} />} />}
    </span>
  );
}

/**
 * Agent 没设头像的兜底 (#757, 切点 ui.avatar.fallback): 按种子选一张内置二次元头像, 撑满外层裁圆; 同一个种子两端是同一张。
 * P4 落地前插件的皮按 data-point 认这一处, 选法只调协议 animeAvatarIndex。
 */
export function AnimeFace({ seed }: { seed: string }) {
  const i = animeAvatarIndex(seed);
  return <img data-avatar="anime" data-seed={seed} data-index={i} data-point={POINT_AVATAR_FALLBACK} src={ANIME_AVATARS[i]} alt="" aria-hidden draggable={false} className="block size-full rounded-full object-cover" />;
}

/** 人与非账号来源没图: 琉璃圆里的人形, 撑满外层 (KitAvatar, Agent 客户端图标共用)。 */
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

export function KitAvatar({ face: who, name, size = "default", online, play = false, className = "" }: Props) {
  const px = typeof size === "number" ? size : KIT_AVATAR_PX[size];
  const parts = partsOf(who.kind === "place" ? who.icon : null);
  // 服务端下发的 shown 先画 (#2123: 两端只画不算); 是内置图就不再取资料上的旧图
  const shown = shownOf(who);
  const id = shown.id || (shown.builtin ? undefined : ("photo" in who ? who.photo : null) || parts.id) || undefined;
  const fetched = useAvatarImage(id);
  const real = fetched?.src ?? shown.builtin ?? (who.kind === "other" ? who.src : null) ?? null;
  const place = placeOf(who);
  const sys = place ? undefined : systemOf(who);
  const [broken, setBroken] = useState<string | null>(null);
  useEffect(() => setBroken(null), [real]);
  const photo = real && broken !== real ? real : null;
  const still = photo && !play ? (fetched?.still ?? null) : null;
  const brandKey = who.kind === "agent" || who.kind === "other" || who.kind === "system" ? who.brand : undefined;
  const brand = photo || place || brandKey === undefined ? null : brandFor(brandKey, name);
  const face = photo ? (
    parts.mono ? (
      <MonoFace url={photo} px={px} />
    ) : (
      <img data-avatar="photo" data-motion={fetched?.still ? (still ? "still" : "play") : undefined} src={still ?? photo} alt={name} draggable={false} onError={() => setBroken(photo)} className="size-full rounded-full object-cover" />
    )
  ) : place ? (
    <PlaceGlyph place={place} glyph={parts.glyph} px={px} />
  ) : brand ? (
    <BrandFace id={brand} px={px} />
  ) : sys ? (
    <SystemGlyph glyph={sys} px={px} />
  ) : who.kind === "agent" ? (
    <AnimeFace seed={who.seed || name} />
  ) : (
    <FaceGlyph />
  );
  return (
    <span data-slot="kit-avatar" data-photo={id} className={`relative inline-block shrink-0 rounded-full ${className}`} style={{ width: px, height: px }}>
      {face}
      {still && px >= GIF_TAG_MIN_PX && (
        <span data-avatar-tag="gif" aria-label="动图" className="absolute bottom-0 left-1/2 -translate-x-1/2 rounded-sm bg-sem-background/85 px-0.5 text-[8px] font-semibold leading-[10px] text-sem-text ring-1 ring-sem-text/15">
          GIF
        </span>
      )}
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
