import { useSyncExternalStore } from "react";

// 账号头像 (#187): 看板娘 (HXLoLi 的白大褂少女) 的 12 张 Q 版头像, 按 hx-project-cover 的参考图生成
// 每个账号按 id 固定一张; 用户在信息栏里换的只记在本机 (界面偏好, 不算业务数据)
// 状态叠在图上: 工作中是动图 (光环转, 人物晃, 三点跳), 出错右下红点, 离线变灰
export type AvatarMood = "idle" | "working" | "error" | "offline";

const FILES = import.meta.glob("./avatars/*.webp", { eager: true, query: "?url", import: "default" }) as Record<string, string>;
export const AVATARS: string[] = Object.keys(FILES)
  .sort()
  .map((k) => FILES[k]!);
const STORAGE = "aioa.cloudAgent.avatar.";

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

// 本机选过的头像 (存序号), 多个地方同时显示要一起变
const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => (listeners.add(fn), () => void listeners.delete(fn));
const read = (accountId: string): number => {
  const raw = localStorage.getItem(STORAGE + accountId);
  const v = raw === null ? NaN : Number(raw);
  return Number.isInteger(v) && v >= 0 && v < AVATARS.length ? v : hash(accountId) % AVATARS.length;
};
export function useAvatarIndex(accountId: string): number {
  return useSyncExternalStore(subscribe, () => read(accountId));
}
export function setAvatarIndex(accountId: string, index: number): void {
  if (index === hash(accountId) % AVATARS.length) localStorage.removeItem(STORAGE + accountId);
  else localStorage.setItem(STORAGE + accountId, String(index));
  for (const fn of listeners) fn();
}

// 工作中是动图: 外圈彩色光环转动, 人物轻轻上下晃, 右上角三个点一跳一跳; 系统开了 "减弱动效" 就都不动
const CSS_ID = "ca-avatar-motion";
const CSS = `@keyframes ca-bob{0%,100%{transform:translateY(0) rotate(0)}30%{transform:translateY(-7%) rotate(-4deg)}65%{transform:translateY(-3%) rotate(3deg)}}
@keyframes ca-spin{to{transform:rotate(360deg)}}
@keyframes ca-dot{0%,80%,100%{transform:translateY(0);opacity:.45}40%{transform:translateY(-35%);opacity:1}}
.ca-bob{animation:ca-bob 1.9s ease-in-out infinite;transform-origin:50% 90%}
.ca-ring{animation:ca-spin 2.6s linear infinite}
.ca-dot{animation:ca-dot 1.1s ease-in-out infinite}
@media (prefers-reduced-motion:reduce){.ca-bob,.ca-ring,.ca-dot{animation:none}}`;
if (typeof document !== "undefined" && !document.getElementById(CSS_ID)) {
  const el = document.createElement("style");
  el.id = CSS_ID;
  el.textContent = CSS;
  document.head.appendChild(el);
}

const RING: Record<AvatarMood, string> = {
  idle: "ring-1 ring-border",
  working: "ring-2 ring-background ca-bob",
  error: "ring-1 ring-border",
  offline: "ring-1 ring-border grayscale opacity-50",
};

/** 一张头像图 (圆形), 状态叠在上面 */
export function AvatarImage({ index, mood = "idle", size = 32 }: { index: number; mood?: AvatarMood; size?: number }) {
  return (
    <span className="relative inline-block shrink-0" style={{ width: size, height: size }}>
      {mood === "working" && <span aria-hidden className="ca-ring absolute -inset-[3px] rounded-full bg-[conic-gradient(from_0deg,#38bdf8,#a78bfa,#f472b6,#fbbf24,#38bdf8)] opacity-90" />}
      <img src={AVATARS[index]} alt="" draggable={false} loading="lazy" decoding="async" width={size} height={size} className={`relative size-full rounded-full object-cover ${RING[mood]}`} />
      {mood === "error" && <span aria-hidden className="absolute bottom-0 right-0 size-2.5 rounded-full bg-destructive ring-2 ring-background" />}
      {mood === "working" && size >= 36 && (
        <span aria-hidden className="absolute -right-1 -top-1 flex items-center gap-[2px] rounded-full bg-sky-500 px-1 py-[3px] shadow ring-2 ring-background">
          {[0, 1, 2].map((i) => (
            <span key={i} className="ca-dot block size-[3px] rounded-full bg-white" style={{ animationDelay: `${i * 0.15}s` }} />
          ))}
        </span>
      )}
    </span>
  );
}

/** 账号头像: 按本机选择或账号 id */
export function AccountAvatar({ accountId, mood, size }: { accountId: string; mood?: AvatarMood; size?: number }) {
  return <AvatarImage index={useAvatarIndex(accountId)} mood={mood} size={size} />;
}
