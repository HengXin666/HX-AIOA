import { PATH_SETTINGS } from "@hx-aioa/protocol";
import { useSyncExternalStore } from "react";
import { api } from "../../core/auth";
import { link } from "../../core/link";
import { KitAvatar, KitWorkingRing, MASCOTS, mascotIndex } from "../kit";
import { SETTING_CA_FACES } from "./constants";

// 账号头像 (#187): 看板娘 (HXLoLi 的白大褂少女) 的 12 张 Q 版头像, 图在 ui/kit/mascot (与 KitAvatar 的兜底同一份)
// 每个账号按 id 固定一张; 用户在信息栏里换的只记在本机 (界面偏好, 不算业务数据)
// 状态叠在图上: 工作中外圈环转, 三点跳 (KitWorkingRing), 出错右下红点, 离线变灰
export type AvatarMood = "idle" | "working" | "error" | "offline";

export const AVATARS: string[] = MASCOTS;
const STORAGE = "aioa.cloudAgent.avatar.";


// 本机选过的头像 (存序号), 多个地方同时显示要一起变
const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => (listeners.add(fn), () => void listeners.delete(fn));
const read = (accountId: string): number => {
  const raw = localStorage.getItem(STORAGE + accountId);
  const v = raw === null ? NaN : Number(raw);
  return Number.isInteger(v) && v >= 0 && v < AVATARS.length ? v : mascotIndex(accountId);
};
export function useAvatarIndex(accountId: string): number {
  // 第三个参数给服务端渲染 (自测用 renderToStaticMarkup), 同客户端读法
  return useSyncExternalStore(subscribe, () => read(accountId), () => read(accountId));
}
export function setAvatarIndex(accountId: string, index: number): void {
  if (index === mascotIndex(accountId)) localStorage.removeItem(STORAGE + accountId);
  else localStorage.setItem(STORAGE + accountId, String(index));
  for (const fn of listeners) fn();
}

// 自选头像 (#745, 切点 ui.agent.face 的 core:): 上传的图存账号设置 caFaces, 所有端看到同一张; 没设回到看板娘
const FACES_CACHE = "aioa.cloudAgent.faces";
const readFaces = (v: unknown): Record<string, string> => (v && typeof v === "object" ? Object.fromEntries(Object.entries(v).filter((e): e is [string, string] => typeof e[1] === "string")) : {});
let faces: Record<string, string> = (() => {
  try {
    return readFaces(JSON.parse(localStorage.getItem(FACES_CACHE) ?? "null"));
  } catch {
    return {};
  }
})();
let facesOn = false;
const adoptFaces = (s: Record<string, unknown>) => {
  faces = readFaces(s[SETTING_CA_FACES]);
  localStorage.setItem(FACES_CACHE, JSON.stringify(faces));
  for (const fn of listeners) fn();
};
function startFaces(): void {
  if (facesOn) return;
  facesOn = true;
  void api<{ settings: Record<string, unknown> }>(PATH_SETTINGS).then((r) => adoptFaces(r?.settings ?? {}), () => undefined);
  link.frames.on((f) => {
    if (f.t === "settings" && f.settings && typeof f.settings === "object") adoptFaces(f.settings as Record<string, unknown>);
  });
}
export function useCaFace(accountId: string): string | undefined {
  startFaces();
  return useSyncExternalStore(subscribe, () => faces[accountId], () => faces[accountId]);
}
export function useCaFaces(): Record<string, string> {
  startFaces();
  return useSyncExternalStore(subscribe, () => faces, () => faces);
}
/** 换或清掉自选头像 (photo 为 null 回到看板娘), 写回账号设置。 */
export async function setCaFace(accountId: string, photo: string | null): Promise<void> {
  const { [accountId]: _old, ...rest } = faces;
  const next = photo ? { ...rest, [accountId]: photo } : rest;
  await api(PATH_SETTINGS, { method: "PATCH", body: JSON.stringify({ [SETTING_CA_FACES]: next }) });
  adoptFaces({ [SETTING_CA_FACES]: next });
}


// 工作中: 外圈令牌色环转动, 大头像右上角三个跳点, 都由组件库 KitWorkingRing 画 (#581); 人物不晃 (presence.md 头像不做 bob)
const RING: Record<AvatarMood, string> = {
  idle: "ring-1 ring-border",
  working: "ring-2 ring-background",
  error: "ring-1 ring-border",
  offline: "ring-1 ring-border grayscale opacity-50",
};

/** 一张头像图 (圆形), 状态叠在上面 */
export function AvatarImage({ index, mood = "idle", size = 32 }: { index: number; mood?: AvatarMood; size?: number }) {
  return (
    <KitWorkingRing active={mood === "working"} size={size}>
      <img src={AVATARS[index]} alt="" draggable={false} loading="lazy" decoding="async" width={size} height={size} className={`relative size-full rounded-full object-cover ${RING[mood]}`} />
      {mood === "error" && <span aria-hidden className="absolute bottom-0 right-0 size-2.5 rounded-full bg-destructive ring-2 ring-background" />}
    </KitWorkingRing>
  );
}

/** 账号头像: 自选图优先, 其次本机选的看板娘, 最后按账号 id */
export function AccountAvatar({ accountId, mood, size = 32 }: { accountId: string; mood?: AvatarMood; size?: number }) {
  const photo = useCaFace(accountId);
  const index = useAvatarIndex(accountId);
  if (photo) return <KitAvatar face={{ kind: "agent", brand: false, photo }} name="" size={size} className={mood === "offline" ? "grayscale opacity-50" : ""} />;
  return <AvatarImage index={index} mood={mood} size={size} />;
}
