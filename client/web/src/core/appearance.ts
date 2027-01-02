import { useSyncExternalStore } from "react";
import { APPEARANCE_DEFAULT, chatFlowOf, chatLookOf, hostLookOf, type HostLook, extLinkPrefsOf, type ExtLinkPrefs, parseAppearance, topicRefBodyOf, topicRefLookOf, turnLayoutPref, type Appearance, type ChatFlow, type ChatRowLook } from "./appearance-model";
import type { ThemeCatalog } from "./theme-root";
import { patchTweak, SHELL_LOOK_DEFAULT, type ShellLook } from "./theme-look";
import type { ThemeTweak, TopicRefBody, TopicRefLook, TurnLayout } from "@hx-aioa/protocol";
import { STORAGE_APPEARANCE } from "./constants";
import { Emitter } from "./emitter";

export * from "./appearance-model";

// 用户外观存本机, 同安卓 appearance.json; 明暗由 HX-UI ThemeProvider 自己存, 皮肤固定 seed
function load(): Appearance {
  try {
    return parseAppearance(JSON.parse(localStorage.getItem(STORAGE_APPEARANCE) ?? "null"));
  } catch {
    return APPEARANCE_DEFAULT;
  }
}

let user = load();
let catalog: ThemeCatalog = {};
let shellLook: ShellLook = SHELL_LOOK_DEFAULT;
const changed = new Emitter<void>();
const subscribe = (fn: () => void) => changed.on(fn);

export const appearance = {
  get: (): Appearance => user,
  set(patch: Partial<Appearance>): void {
    user = { ...user, ...patch };
    localStorage.setItem(STORAGE_APPEARANCE, JSON.stringify(user));
    changed.emit();
  },
  /** 改用户层 (切点 ui.theme.resolve 的 tweak 入参): patch 里 undefined 的键删掉。 */
  tweak(patch: Partial<ThemeTweak>): void {
    appearance.set({ tweak: patchTweak(user.tweak, patch) });
  },
  reset(): void {
    user = APPEARANCE_DEFAULT;
    localStorage.removeItem(STORAGE_APPEARANCE);
    changed.emit();
  },
};

// 已启用的主题 (扩展点 themes, 可多个插件), 由 PluginExtHost 登录后放进来
export const themeCatalog = {
  set(next: ThemeCatalog): void {
    catalog = next;
    changed.emit();
  },
};

// 合成后的材质档 (平面 / 嵌板 / 壁纸), ThemeHost 写根元素时放进来, 外壳按它铺壁纸层
export const shellLookState = {
  set(next: ShellLook): void {
    if (next === shellLook) return;
    shellLook = next;
    changed.emit();
  },
};
export const useShellLook = (): ShellLook => useSyncExternalStore(subscribe, () => shellLook);
export const useAppearance = (): Appearance => useSyncExternalStore(subscribe, () => user);
export const useThemeCatalog = (): ThemeCatalog => useSyncExternalStore(subscribe, () => catalog);
// 群聊与云 Agent 对话的消息行排法 (外观 → 聊天样式), ChatRow 按它画
// 第三个参数给服务端渲染 (自测用 renderToString) 同一份快照
const chatLookNow = (): ChatRowLook => chatLookOf(user);
export const useChatLook = (): ChatRowLook => useSyncExternalStore(subscribe, chatLookNow, chatLookNow);
// 主机墙排法 (#34257, 外观 → 主机墙样式), Hosts 按它画
const hostLookNow = (): HostLook => hostLookOf(user);
export const useHostLook = (): HostLook => useSyncExternalStore(subscribe, hostLookNow, hostLookNow);
// 正文里 议题#号 的版式 (外观 → 议题引用, #1782)
const topicRefLookNow = (): TopicRefLook => topicRefLookOf(user);
export const useTopicRefLook = (): TopicRefLook => useSyncExternalStore(subscribe, topicRefLookNow, topicRefLookNow);
// 悬浮卡显不显示议题内容 (外观 → 议题引用, #1838)
const topicRefBodyNow = (): TopicRefBody => topicRefBodyOf(user);
export const useTopicRefBody = (): TopicRefBody => useSyncExternalStore(subscribe, topicRefBodyNow, topicRefBodyNow);
// 云 Agent 群消息版式 (#1835, 外观 → 云 Agent 消息), 群流照它排 (切点 ui.chat.turn.layout)
const turnLayoutNow = (): TurnLayout => turnLayoutPref(user);
export const useTurnLayout = (): TurnLayout => useSyncExternalStore(subscribe, turnLayoutNow, turnLayoutNow);
// 群流排法 (#2340, 外观 → 群聊信息 → 群流): 逐条 / 一件事一张卡
const chatFlowNow = (): ChatFlow => chatFlowOf(user);
export const useChatFlow = (): ChatFlow => useSyncExternalStore(subscribe, chatFlowNow, chatFlowNow);
// 正文里外部链接的版式与三个开关 (#1852, 外观 → 外部链接); 引用不变才不重画
let extPrefs: ExtLinkPrefs = extLinkPrefsOf(user);
const extLinkPrefsNow = (): ExtLinkPrefs => {
  const next = extLinkPrefsOf(user);
  if (next.look !== extPrefs.look || next.title !== extPrefs.title || next.card !== extPrefs.card || next.site !== extPrefs.site) extPrefs = next;
  return extPrefs;
};
export const useExtLinkPrefs = (): ExtLinkPrefs => useSyncExternalStore(subscribe, extLinkPrefsNow, extLinkPrefsNow);
