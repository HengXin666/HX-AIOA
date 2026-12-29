import type { AvatarShown } from "@hx-aioa/protocol";
import { useAccountShown } from "../../core/avatar-state";
import { KitAvatar, KitWorkingRing, MASCOTS } from "../kit";

// 云网关账号头像 (#187 #745 #2123): 画服务端统一解析的那张 (avatar-state 里 acct:<网关>/<账号> 那一行的 shown, 或列表项随带的 face.shown),
// 与群里接这个账号的 Agent 是同一张 (迁移定 A: 统一成群里那张); 两端不再各算看板娘序号, 本机选的看板娘由 core/avatar-state.ts 上报一次后删掉。
// 换头像只经换头像窗口 (ui/people/AvatarPickDialog.tsx)。状态叠在图上: 工作中外圈环转, 三点跳 (KitWorkingRing), 出错右下红点, 离线变灰
export type AvatarMood = "idle" | "working" | "error" | "offline";

/** 看板娘 12 张 (内置包 builtin.mascot 的图), 只给截图与动效样例用 */
export const AVATARS: string[] = MASCOTS;

// 工作中: 外圈令牌色环转动, 大头像右上角三个跳点, 都由组件库 KitWorkingRing 画 (#581); 人物不晃 (presence.md 头像不做 bob)
const RING: Record<AvatarMood, string> = {
  idle: "ring-1 ring-border",
  working: "ring-2 ring-background",
  error: "ring-1 ring-border",
  offline: "ring-1 ring-border grayscale opacity-50",
};

/** 一张看板娘图 (圆形), 状态叠在上面; 只给动效样例 (working-ring.harness) 用 */
export function AvatarImage({ index, mood = "idle", size = 32 }: { index: number; mood?: AvatarMood; size?: number }) {
  return (
    <KitWorkingRing active={mood === "working"} size={size}>
      <img src={AVATARS[index]} alt="" draggable={false} loading="lazy" decoding="async" width={size} height={size} className={`relative size-full rounded-full object-cover ${RING[mood]}`} />
      {mood === "error" && <span aria-hidden className="absolute bottom-0 right-0 size-2.5 rounded-full bg-destructive ring-2 ring-background" />}
    </KitWorkingRing>
  );
}

/**
 * 账号头像: 调用方手上有列表项随带的 shown 就先用它, 否则查 avatar-state (给了网关按 网关/账号, 没给按账号 id);
 * 还没读到时 KitAvatar 按账号 id 画 Agent 的兜底, 读到后换成服务端那张。
 */
export function AccountAvatar({ accountId, gateway, shown: given, mood = "idle", size = 32 }: { accountId: string; gateway?: string; shown?: AvatarShown; mood?: AvatarMood; size?: number }) {
  const known = useAccountShown(accountId, gateway);
  const shown = given ?? known;
  return (
    <KitWorkingRing active={mood === "working"} size={size}>
      <KitAvatar face={{ kind: "agent", brand: false, seed: accountId, ...(shown ? { shown } : {}) }} name="" size={size} className={`${RING[mood]} ${mood === "offline" ? "grayscale opacity-50" : ""}`} />
      {mood === "error" && <span aria-hidden className="absolute bottom-0 right-0 size-2.5 rounded-full bg-destructive ring-2 ring-background" />}
    </KitWorkingRing>
  );
}
