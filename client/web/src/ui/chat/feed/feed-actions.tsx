import { FEED_LABEL_TEXT, FEED_REL_WRONG, FEED_STATE_TEXT, MAX_FEED_SIGNAL_NOTE, type FeedSignalLabel, type FeedSignalState } from "@hx-aioa/protocol";
import { Field } from "@hx/ui/ui/field";
import { Input } from "@hx/ui/ui/input";
import { Ban, Check, ExternalLink, Link, Star, ThumbsDown, ThumbsUp, Unlink } from "lucide-react";
import { useState, type MouseEvent, type ReactNode } from "react";
import type { FeedEntry } from "../../../core/feed-items";
import { feedSignals, type FeedChange } from "../../../core/feed-signals";
import { restoreOf } from "../../../core/feed-signals-model";
import { KitOverlay, kitCopy, kitToast, useKitMenu, type KitMenuItem } from "../../kit";
import { SAVE_FAILED } from "../../kit/feedback-const";

// Menu labels match the card buttons; the same text, icons and order live in Android FeedMenu.kt
const STATE_MENU: [FeedSignalState, string, typeof Star][] = [
  ["fav", "收藏", Star],
  ["used", "用过了", Check],
  ["dead", "标失效", Ban],
];
export const NOISE_ASK = `${FEED_LABEL_TEXT.noise}…`;
export const NOISE_TOAST = "会少推这类";
const NOISE_TITLE = `标为${FEED_LABEL_TEXT.noise}`;
const NOISE_DESC = "写一句为什么不想看 (可不写), 推送方下一轮按它少推这一类。";
const NOISE_HINT = "比如: 广告, 早就知道了, 不是我关心的方向";
// Card fade before a noise item leaves the list
const FADE_MS = 300;
const REL_WRONG_TOAST = `已标${FEED_REL_WRONG}, 下一轮不按这条关联`;
const still = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

type Target = Pick<FeedEntry, "key" | "url" | "rel">;

export type FeedActions = {
  /** 右键在指针处, ⋯ 贴着按钮, 同一份菜单项 */
  open: (e: Target) => (ev: MouseEvent) => void;
  openFrom: (e: Target) => (ev: MouseEvent) => void;
  shown: boolean;
  /** 卡片上的星标快捷与菜单走同一条路 */
  toggleState: (key: string, state: FeedSignalState) => void;
  /** 有用 / 噪音 (噪音先问一句理由, 详情里的 少推这类 走这里) */
  toggleLabel: (key: string, label: FeedSignalLabel) => void;
  /** 关联错了 (#732, feed.signal.rel): 再点一次撤回 */
  toggleRel: (key: string) => void;
  /** 这次打开里刚标了关联错了的: 原组留一行 "已移到关系不大的 · 撤销" */
  moved: (key: string) => boolean;
  /** 打开原帖, 链接或详情: 只记第一次, 不提示 */
  opened: (key: string) => void;
  /** 刚标噪音正在淡出的条目: 还留在列表里, 淡完才移走 */
  leaving: (key: string) => boolean;
  node: ReactNode;
};

// 信息流条目的菜单 (#678, docs/design/ui-spec/patterns/context-menu.md): 有用 / 噪音… / 关联错了 (带 rel 才有, #732) 在前, 再 收藏 / 用过了 / 标失效, 最后 打开原帖 / 复制链接;
// 改了先显示, 成功 toast 带撤销, 失败退回并 toast 原因 + 重试 (feedback.md); 标噪音后卡片淡出离开列表, toast "会少推这类" 可撤销
export function useFeedActions(group: string): FeedActions {
  const menu = useKitMenu();
  const [ask, setAsk] = useState<{ key: string; note: string } | null>(null);
  const [fading, setFading] = useState<ReadonlySet<string>>(new Set());
  const [moved, setMoved] = useState<ReadonlySet<string>>(new Set());

  const run = (key: string, change: FeedChange, ok: string): void => {
    const before = feedSignals.get(group, key);
    feedSignals.patch(group, key, change).then(
      (did) => did && kitToast.success(ok, { undo: () => run(key, restoreOf(before), "已撤销") }),
      (e: Error) => kitToast.error(`${SAVE_FAILED}: ${e.message}`, { retry: () => run(key, change, ok) }),
    );
  };
  const toggleState = (key: string, s: FeedSignalState): void => {
    const on = feedSignals.get(group, key).state === s;
    run(key, { state: on ? null : s }, `${on ? "已取消" : "已标"}${FEED_STATE_TEXT[s]}`);
  };
  const toggleLabel = (key: string, l: FeedSignalLabel): void => {
    const on = feedSignals.get(group, key).label === l;
    if (l === "noise" && !on) return setAsk({ key, note: "" });
    run(key, { label: on ? null : l }, `${on ? "已取消" : "已标"}${FEED_LABEL_TEXT[l]}`);
  };
  const toggleRel = (key: string): void => {
    const on = feedSignals.get(group, key).rel === "wrong";
    if (!on) setMoved((s) => new Set(s).add(key));
    run(key, { rel: on ? null : "wrong" }, on ? `已撤回${FEED_REL_WRONG}` : REL_WRONG_TOAST);
  };
  const browse = (e: Target, url: string): void => {
    window.open(url, "_blank", "noopener");
    opened(e.key);
  };
  const opened = (key: string): void => void feedSignals.patch(group, key, { opened: true }).catch(() => undefined);
  const items = (e: Target) => (): KitMenuItem[] => {
    const f = feedSignals.get(group, e.key);
    const noise = f.label === "noise";
    const url = e.url;
    return [
      { label: FEED_LABEL_TEXT.useful, icon: ThumbsUp, checked: f.label === "useful", onSelect: () => toggleLabel(e.key, "useful") },
      { label: noise ? FEED_LABEL_TEXT.noise : NOISE_ASK, icon: ThumbsDown, checked: noise, hint: f.note, onSelect: () => toggleLabel(e.key, "noise") },
      { label: FEED_REL_WRONG, icon: Unlink, checked: f.rel === "wrong", hidden: !e.rel, onSelect: () => toggleRel(e.key) },
      "sep",
      ...STATE_MENU.map(([s, label, icon]) => ({ label, icon, checked: f.state === s, onSelect: () => toggleState(e.key, s) })),
      "sep",
      { label: "打开原帖", icon: ExternalLink, hidden: !url, onSelect: () => url && browse(e, url) },
      { label: "复制链接", icon: Link, hidden: !url, onSelect: () => url && void kitCopy(url, "链接已复制") },
    ];
  };
  const submit = () => {
    if (!ask) return;
    const key = ask.key;
    setFading((s) => new Set(s).add(key));
    setTimeout(
      () =>
        setFading((s) => {
          const n = new Set(s);
          n.delete(key);
          return n;
        }),
      still() ? 0 : FADE_MS,
    );
    run(key, { label: "noise", note: ask.note.trim() || null }, NOISE_TOAST);
    setAsk(null);
  };
  const node = (
    <>
      {menu.node}
      <KitOverlay open={ask !== null} onClose={() => setAsk(null)} size="sm" title={NOISE_TITLE} description={NOISE_DESC} action={{ label: NOISE_TITLE }} onSubmit={submit}>
        <Field label="理由">
          <Input autoFocus value={ask?.note ?? ""} maxLength={MAX_FEED_SIGNAL_NOTE} placeholder={NOISE_HINT} onChange={(e) => setAsk((a) => a && { ...a, note: e.target.value })} />
        </Field>
      </KitOverlay>
    </>
  );
  return { open: (e) => menu.open(items(e)), openFrom: (e) => menu.openFrom(items(e)), shown: menu.shown, toggleState, toggleLabel, toggleRel, moved: (key) => moved.has(key), opened, leaving: (key) => fading.has(key), node };
}
