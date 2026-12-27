import { appearance, chatInfoLookOf, useAppearance, type ChatInfoLook } from "../../../core/appearance";

export { CHAT_INFO_LOOKS, CHAT_INFO_LOOK_DEFAULT, CHAT_INFO_LOOK_TEXT, type ChatInfoLook } from "../../../core/appearance";

// #25810 群聊信息版式 (外观 → 群聊信息, 存在本机外观里, 默认卡片)。
// "now" = 改前的旧画法, 只在 dev 截图对照 (?mock=ui25810&look=now) 时出现, 生产包里没有入口
export type ChatInfoView = ChatInfoLook | "now";
const devLook = (): ChatInfoView | null => {
  if (!import.meta.env.DEV) return null;
  const v = new URLSearchParams(location.search).get("look");
  return v === "now" || v === "card" || v === "compact" || v === "full" ? v : null;
};
const DEV = devLook();
export const useChatInfoLook = (): ChatInfoView => {
  const a = useAppearance();
  return DEV ?? chatInfoLookOf(a);
};
export const setChatInfoLook = (v: ChatInfoLook) => appearance.set({ chatInfo: v === "card" ? null : v });
// 给非组件处读一次 (不订阅)
export const chatInfoLookNow = (): ChatInfoView => DEV ?? chatInfoLookOf(appearance.get());
