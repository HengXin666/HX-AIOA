import { useSyncExternalStore } from "react";
import { Emitter } from "../core/emitter";
import { STORAGE_AG_PREFS, STORAGE_AG_DRAFTS, DRAFT_MAX } from "./constants";
import { applyOverrides, setActiveRules } from "./keybindings";
import { hiddenWhy } from "./snooze";

// 发送键 (同 t3code sendShortcut): enter 回车发送; mod-enter 一律 Ctrl/⌘+回车; mod-enter-multiline 有多行时才要 Ctrl/⌘+回车
export type SendKey = "enter" | "mod-enter" | "mod-enter-multiline";
// 工具调用怎么显示 (同 t3code toolCallVisibility, 取值即 HX-UI AgentProvider 的 mode)
export type ToolMode = "grouped" | "flat" | "hide-success" | "zen";

// 只存在这台设备上的工作台偏好 (同 t3code 的本地 UI 状态): 置顶, 归档, 已读, 折叠的项目, 左栏开关, 草稿与暂存
type Prefs = {
  pinned: string[];
  settled: string[];
  seen: Record<string, number>;
  folded: string[];
  sidebarOff: boolean;
  showSettled: boolean;
  stash: Record<string, string[]>;
  // 第一次用工作台的时间: 之前就完成的会话不算未读
  since: number;
  // 左栏同级会话排序 (照 DSH): recent 最近活动在前, stable 按创建时间不跳
  sort?: "recent" | "stable";
  // 过程展开策略 (照 DSH): 生成中展开, 完成后收起, 思考链常开; 传给 HX-UI AgentProvider 的 display
  display?: { openWhileStreaming?: boolean; collapseWhenDone?: boolean; keepReasoningOpen?: boolean };
  // 改过的快捷键 { 行 id (命令|默认键): 新按键, 空串 = 取消 } (同 t3code keybindings.json, 先存本机)
  keys?: Record<string, string>;
  sendKey?: SendKey;
  toolMode?: ToolMode;
  // 界面字号 px (同 t3code fontSizeInterface), 不设用浏览器默认
  fontSize?: number;
  // 暂停的会话 { 键: 到点时间 } (t3code snooze), 到点后回来并标未读
  snoozed?: Record<string, number>;
  // 超过 n 天不活跃自动收进归档 (t3code 自动归档), 不设 = 关
  autoArchiveDays?: number;
};
const EMPTY: Prefs = { pinned: [], settled: [], seen: {}, folded: [], sidebarOff: false, showSettled: false, stash: {}, since: 0 };

const load = <T,>(k: string, d: T): T => {
  try {
    const v = localStorage.getItem(k);
    return v ? { ...d, ...(JSON.parse(v) as T) } : d;
  } catch {
    return d;
  }
};

let prefs: Prefs = load(STORAGE_AG_PREFS, EMPTY);
if (!prefs.since) {
  prefs = { ...prefs, since: Date.now() };
  try {
    localStorage.setItem(STORAGE_AG_PREFS, JSON.stringify(prefs));
  } catch {
    // 存不下就每次打开重算
  }
}
setActiveRules(applyOverrides(prefs.keys));
let drafts: Record<string, string> = load<Record<string, string>>(STORAGE_AG_DRAFTS, {});
const changed = new Emitter<void>();
let version = 0;

function save(next: Partial<Prefs>): void {
  prefs = { ...prefs, ...next };
  if ("keys" in next) setActiveRules(applyOverrides(prefs.keys));
  version++;
  try {
    localStorage.setItem(STORAGE_AG_PREFS, JSON.stringify(prefs));
  } catch {
    // 存满了就只留在内存
  }
  changed.emit();
}

// 别的标签页改了也跟上
window.addEventListener("storage", (e) => {
  if (e.key === STORAGE_AG_PREFS) {
    prefs = load(STORAGE_AG_PREFS, EMPTY);
    setActiveRules(applyOverrides(prefs.keys));
    version++;
    changed.emit();
  }
});

export const key = (host: string, sid: string): string => `${host}/${sid}`;
const toggle = (list: string[], k: string): string[] => (list.includes(k) ? list.filter((x) => x !== k) : [...list, k]);

export const agPrefs = {
  get: (): Prefs => prefs,
  pinned: (k: string) => prefs.pinned.includes(k),
  settled: (k: string) => prefs.settled.includes(k),
  togglePin: (k: string) => save({ pinned: toggle(prefs.pinned, k) }),
  toggleSettle: (k: string) => save({ settled: toggle(prefs.settled, k), pinned: prefs.pinned.filter((x) => x !== k) }),
  unsettle: (k: string) => prefs.settled.includes(k) && save({ settled: prefs.settled.filter((x) => x !== k) }),
  forget: (k: string) => save({ pinned: prefs.pinned.filter((x) => x !== k), settled: prefs.settled.filter((x) => x !== k), seen: omit(prefs.seen, k), stash: omit(prefs.stash, k), snoozed: omit(prefs.snoozed ?? {}, k) }),
  snooze: (k: string, until: number) => save({ snoozed: { ...prefs.snoozed, [k]: until } }),
  unsnooze: (k: string) => k in (prefs.snoozed ?? {}) && save({ snoozed: omit(prefs.snoozed ?? {}, k) }),
  // 到点的暂停: 去掉并标未读
  wake: (now = Date.now()) => {
    const due = Object.entries(prefs.snoozed ?? {}).filter(([, t]) => t <= now).map(([x]) => x);
    if (!due.length) return;
    const seen = { ...prefs.seen };
    for (const x of due) seen[x] = 0;
    save({ snoozed: Object.fromEntries(Object.entries(prefs.snoozed ?? {}).filter(([x]) => !due.includes(x))), seen });
  },
  setAutoArchive: (autoArchiveDays: number | undefined) => save({ autoArchiveDays }),
  // 左栏要不要藏这个会话 (手动归档 / 暂停中 / 自动归档)
  hidden: (k: string, r: { updated: number; state: string }, now = Date.now()) =>
    hiddenWhy({ settled: prefs.settled.includes(k), pinned: prefs.pinned.includes(k), snoozedUntil: prefs.snoozed?.[k], autoDays: prefs.autoArchiveDays, updated: r.updated, state: r.state }, now),
  // 看过这个会话到 updated 为止; 之后又有新完成的就算未读
  markSeen: (k: string, at: number) => (prefs.seen[k] ?? 0) < at && save({ seen: { ...prefs.seen, [k]: at } }),
  unread: (k: string, updated: number) => updated > (prefs.seen[k] ?? prefs.since),
  toggleFold: (g: string) => save({ folded: toggle(prefs.folded, g) }),
  setFold: (g: string, folded: boolean) => prefs.folded.includes(g) !== folded && save({ folded: toggle(prefs.folded, g) }),
  // 标为未读: 看过的时间清零, 之后按 updated 算就是未读
  markUnread: (k: string) => save({ seen: { ...prefs.seen, [k]: 0 } }),
  toggleSidebar: () => save({ sidebarOff: !prefs.sidebarOff }),
  toggleShowSettled: () => save({ showSettled: !prefs.showSettled }),
  setSort: (sort: "recent" | "stable") => save({ sort }),
  setDisplay: (d: NonNullable<Prefs["display"]>) => save({ display: { ...prefs.display, ...d } }),
  setSendKey: (sendKey: SendKey) => save({ sendKey }),
  setToolMode: (toolMode: ToolMode) => save({ toolMode }),
  setFontSize: (fontSize: number | undefined) => save({ fontSize }),
  // 改一个键: key 为 undefined 恢复默认, "" 取消
  setKey: (id: string, key: string | undefined) => {
    const keys = { ...prefs.keys };
    if (key === undefined) delete keys[id];
    else keys[id] = key;
    save({ keys });
  },
  resetKeys: () => save({ keys: {} }),
  stash: (k: string): string[] => prefs.stash[k] ?? [],
  push: (k: string, text: string) => save({ stash: { ...prefs.stash, [k]: [text, ...(prefs.stash[k] ?? [])].slice(0, DRAFT_MAX) } }),
  pop: (k: string): string | undefined => {
    const [head, ...rest] = prefs.stash[k] ?? [];
    if (head !== undefined) save({ stash: { ...prefs.stash, [k]: rest } });
    return head;
  },
};

function omit<T>(o: Record<string, T>, k: string): Record<string, T> {
  const n = { ...o };
  delete n[k];
  return n;
}

let draftTimer: ReturnType<typeof setTimeout> | undefined;
export const agDrafts = {
  get: (k: string): string => drafts[k] ?? "",
  // 每次输入都更新内存, 落盘合并成 300 ms 一次
  set: (k: string, text: string) => {
    if (text) drafts[k] = text;
    else delete drafts[k];
    clearTimeout(draftTimer);
    draftTimer = setTimeout(() => {
      try {
        localStorage.setItem(STORAGE_AG_DRAFTS, JSON.stringify(drafts));
      } catch {
        // 存满了就只留在内存
      }
    }, 300);
  },
  has: (k: string): boolean => Boolean(drafts[k]),
};

export const useAgPrefs = (): Prefs => {
  useSyncExternalStore(
    (fn) => changed.on(fn),
    () => version,
  );
  return prefs;
};
