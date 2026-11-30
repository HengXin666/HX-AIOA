import { useSyncExternalStore } from "react";

// 账号头像 (#187): 看板娘 (HXLoLi 的白大褂少女) 的 12 张 Q 版头像, 按 hx-project-cover 的参考图生成
// 每个账号按 id 固定一张; 用户在信息栏里换的只记在本机 (界面偏好, 不算业务数据)
// 状态叠在图上: 工作中外圈蓝色呼吸光, 出错右下红点, 离线变灰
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

const RING: Record<AvatarMood, string> = {
  idle: "ring-1 ring-border",
  working: "ring-2 ring-sky-400",
  error: "ring-1 ring-border",
  offline: "ring-1 ring-border grayscale opacity-50",
};

/** 一张头像图 (圆形), 状态叠在上面 */
export function AvatarImage({ index, mood = "idle", size = 32 }: { index: number; mood?: AvatarMood; size?: number }) {
  return (
    <span className="relative inline-block shrink-0" style={{ width: size, height: size }}>
      <img src={AVATARS[index]} alt="" draggable={false} loading="lazy" decoding="async" width={size} height={size} className={`size-full rounded-full object-cover ${RING[mood]}`} />
      {mood === "error" && <span aria-hidden className="absolute bottom-0 right-0 size-2.5 rounded-full bg-destructive ring-2 ring-background" />}
      {mood === "working" && <span aria-hidden className="absolute bottom-0 right-0 size-2.5 rounded-full bg-sky-500 ring-2 ring-background" />}
    </span>
  );
}

/** 账号头像: 按本机选择或账号 id */
export function AccountAvatar({ accountId, mood, size }: { accountId: string; mood?: AvatarMood; size?: number }) {
  return <AvatarImage index={useAvatarIndex(accountId)} mood={mood} size={size} />;
}
