import { useSyncExternalStore } from "react";

// Q 版头像 (#187): 按账号 id 生成, 每个账号固定一个; 用户在信息栏里换的只记在本机 (界面偏好, 不算业务数据)
// 形状 x 耳朵 x 眼睛 x 嘴 x 颜色组合出上千种; 工作中眼睛上看并冒点, 出错是 ><, 离线闭眼变淡
export type AvatarMood = "idle" | "working" | "error" | "offline";

const INK_SOFT = "#5c5470";
const COLORS = ["#ff8a80", "#ffb74d", "#ffd54f", "#aed581", "#4dd0b1", "#4fc3f7", "#7986cb", "#b39ddb", "#f48fb1", "#a1887f", "#90a4ae"];
// 云端头像的颜色名 -> 这里的色板 (原样引用云端选的颜色)
const CLOUD_COLOR: Record<string, string> = { red: COLORS[0]!, orange: COLORS[1]!, yellow: COLORS[2]!, green: COLORS[3]!, cyan: COLORS[4]!, blue: COLORS[5]!, violet: COLORS[7]!, magenta: COLORS[8]!, brown: COLORS[9]!, gray: COLORS[10]!, black: INK_SOFT };
const BODIES = ["round", "squircle", "egg", "bean", "cloud", "drop"] as const;
const EARS = ["none", "cat", "bunny", "bear", "antenna", "sprout", "horns"] as const;
const EYES = ["dot", "shiny", "happy", "oval"] as const;
const MOUTHS = ["smile", "cat", "o", "grin"] as const;
const STORAGE = "aioa.cloudAgent.avatar.";
// 画在 64 的画布上, 显示时裁掉四周空白, 小尺寸也看得清脸
const VIEW = "6 2 52 52";
const INK = "#3b3346";
// 选头像时一次给多少个候选
export const AVATAR_CHOICES = 12;

export type AvatarLook = { color: string; body: (typeof BODIES)[number]; ears: (typeof EARS)[number]; eyes: (typeof EYES)[number]; mouth: (typeof MOUTHS)[number]; blush: boolean };

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}
// 每一项单独加盐再哈希, 相近的种子 (如 id#1, id#2) 也能各不相同
const pick = <T,>(list: readonly T[], seed: string, part: string): T => list[hash(`${part}:${seed}`) % list.length]!;

/** 种子 -> 一套固定的样子 */
export function lookOf(seed: string): AvatarLook {
  return { color: pick(COLORS, seed, "c"), body: pick(BODIES, seed, "b"), ears: pick(EARS, seed, "e"), eyes: pick(EYES, seed, "y"), mouth: pick(MOUTHS, seed, "m"), blush: pick([true, false], seed, "k") };
}

const BODY_PATH: Record<AvatarLook["body"], string> = {
  round: "M32 12a20 20 0 1 1 0 40a20 20 0 1 1 0-40z",
  squircle: "M32 13c15 0 19 4 19 19s-4 19-19 19s-19-4-19-19s4-19 19-19z",
  egg: "M32 11c11 0 18 12 18 23c0 11-8 18-18 18s-18-7-18-18c0-11 7-23 18-23z",
  bean: "M20 18c6-6 18-7 25-1c8 7 7 18 3 25c-5 9-19 12-27 6c-9-6-9-22-1-30z",
  cloud: "M18 30a9 9 0 0 1 8-12a10 10 0 0 1 17 2a9 9 0 0 1 5 16a8 8 0 0 1-6 13H22a9 9 0 0 1-4-19z",
  drop: "M32 10c8 9 19 17 19 27a19 19 0 0 1-38 0c0-10 11-18 19-27z",
};

function Ears({ kind, color }: { kind: AvatarLook["ears"]; color: string }) {
  switch (kind) {
    case "cat":
      return <path d="M17 22l2-13l10 7zM47 22l-2-13l-10 7z" fill={color} />;
    case "bunny":
      return <path d="M23 18c-3-6-3-13 1-14s6 7 5 14zM41 18c3-6 3-13-1-14s-6 7-5 14z" fill={color} />;
    case "bear":
      return <path d="M18 19a6 6 0 1 1 9-6zM46 19a6 6 0 1 0-9-6z" fill={color} />;
    case "antenna":
      return (
        <g stroke={INK} strokeWidth="1.6" strokeLinecap="round">
          <path d="M32 12V5" />
          <circle cx="32" cy="4.5" r="2.3" fill={color} />
        </g>
      );
    case "sprout":
      return <path d="M32 13c0-4 2-7 7-8c-1 5-3 7-7 8zM32 13c0-3-2-6-6-6c1 4 3 5 6 6z" fill="#7cc576" />;
    case "horns":
      return <path d="M21 17l-3-8l7 5zM43 17l3-8l-7 5z" fill="#f6e3b4" />;
    default:
      return null;
  }
}

function Eyes({ kind, mood }: { kind: AvatarLook["eyes"]; mood: AvatarMood }) {
  const y = mood === "working" ? 29 : 31;
  if (mood === "offline") return <path d="M22 32h6M36 32h6" stroke={INK} strokeWidth="2" strokeLinecap="round" />;
  if (mood === "error") return <path d="M22 29l5 3l-5 3M42 29l-5 3l5 3" stroke={INK} strokeWidth="2" fill="none" strokeLinecap="round" strokeLinejoin="round" />;
  if (kind === "happy") return <path d={`M22 ${y + 1}q3-4 6 0M36 ${y + 1}q3-4 6 0`} stroke={INK} strokeWidth="2" fill="none" strokeLinecap="round" />;
  const rx = kind === "oval" ? 2.4 : kind === "shiny" ? 3.4 : 2.6;
  const ry = kind === "oval" ? 3.6 : kind === "shiny" ? 3.8 : 2.6;
  return (
    <g>
      <ellipse cx="25" cy={y} rx={rx} ry={ry} fill={INK} />
      <ellipse cx="39" cy={y} rx={rx} ry={ry} fill={INK} />
      {kind === "shiny" && (
        <g fill="#fff">
          <circle cx="26.2" cy={y - 1.4} r="1.2" />
          <circle cx="40.2" cy={y - 1.4} r="1.2" />
        </g>
      )}
    </g>
  );
}

function Mouth({ kind, mood }: { kind: AvatarLook["mouth"]; mood: AvatarMood }) {
  if (mood === "error") return <path d="M28 41q4-3 8 0" stroke={INK} strokeWidth="1.8" fill="none" strokeLinecap="round" />;
  if (mood === "working" || kind === "o") return <ellipse cx="32" cy="40" rx="2" ry="2.4" fill={INK} />;
  if (kind === "cat") return <path d="M28 38.5q2 3 4 0q2 3 4 0" stroke={INK} strokeWidth="1.6" fill="none" strokeLinecap="round" />;
  if (kind === "grin") return <path d="M27 38h10q-1 5-5 5t-5-5z" fill={INK} />;
  return <path d="M28 38.5q4 4 8 0" stroke={INK} strokeWidth="1.8" fill="none" strokeLinecap="round" />;
}

/** 纯 SVG, 不跑动画循环 (工作中的点用 CSS animate), 侧栏几十个也不费 CPU。 */
export function AvatarFace({ look, mood = "idle", size = 32, className }: { look: AvatarLook; mood?: AvatarMood; size?: number; className?: string }) {
  return (
    <svg viewBox={VIEW} width={size} height={size} aria-hidden className={`shrink-0 ${mood === "offline" ? "opacity-45 grayscale" : ""} ${className ?? ""}`}>
      <Ears kind={look.ears} color={look.color} />
      <path d={BODY_PATH[look.body]} fill={look.color} />
      <path d={BODY_PATH[look.body]} fill="#fff" opacity="0.18" transform="translate(-3 -3) scale(0.9) translate(6 6)" />
      {look.blush && mood !== "offline" && (
        <g fill="#ff6f91" opacity="0.35">
          <ellipse cx="20" cy="37" rx="3.4" ry="2" />
          <ellipse cx="44" cy="37" rx="3.4" ry="2" />
        </g>
      )}
      <Eyes kind={look.eyes} mood={mood} />
      <Mouth kind={look.mouth} mood={mood} />
      {mood === "working" && (
        <g fill={INK}>
          {[46, 51, 56].map((x, i) => (
            <circle key={x} cx={x} cy={14 - i * 2} r="1.8" className="animate-pulse" style={{ animationDelay: `${i * 200}ms` }} />
          ))}
        </g>
      )}
    </svg>
  );
}

// 本机选过的头像 (存的是种子), 多个地方同时显示要一起变
const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => (listeners.add(fn), () => void listeners.delete(fn));
export function useAvatarSeed(accountId: string): string {
  return useSyncExternalStore(subscribe, () => localStorage.getItem(STORAGE + accountId) ?? accountId);
}
export function setAvatarSeed(accountId: string, seed: string): void {
  if (seed === accountId) localStorage.removeItem(STORAGE + accountId);
  else localStorage.setItem(STORAGE + accountId, seed);
  for (const fn of listeners) fn();
}

/** 账号头像: 按本机选择或账号 id 生成 */
export function AccountAvatar({ accountId, cloudColor, mood, size }: { accountId: string; cloudColor?: string; mood?: AvatarMood; size?: number }) {
  const seed = useAvatarSeed(accountId);
  const look = lookOf(seed);
  // 本机没换过时, 颜色跟云端选的走
  const color = seed === accountId && cloudColor && CLOUD_COLOR[cloudColor] ? CLOUD_COLOR[cloudColor] : look.color;
  return <AvatarFace look={{ ...look, color }} mood={mood} size={size} />;
}
