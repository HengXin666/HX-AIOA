import { FEED_LABEL_TEXT, FEED_SIGNAL_STATES, FEED_STATE_TEXT, MAX_FEED_SIGNAL_NOTE, type FeedSignalLabel } from "@hx-aioa/protocol";
import { Field } from "@hx/ui/ui/field";
import { Input } from "@hx/ui/ui/input";
import { Ban, Check, Star, ThumbsDown, ThumbsUp } from "lucide-react";
import { useState, type MouseEvent, type ReactNode } from "react";
import { feedSignals, type FeedChange } from "../../../core/feed-signals";
import { restoreOf } from "../../../core/feed-signals-model";
import { KitOverlay, kitToast, useKitMenu, type KitMenuItem } from "../../kit";
import { SAVE_FAILED } from "../../kit/feedback-const";

const STATE_ICON = { fav: Star, used: Check, dead: Ban } as const;
const LABEL_ICON = { useful: ThumbsUp, noise: ThumbsDown } as const;
const NOISE_ITEM = `${FEED_LABEL_TEXT.noise} (可选理由)`;

export type FeedActions = {
  /** 右键在指针处, ⋯ 贴着按钮, 同一份菜单项 */
  open: (key: string) => (e: MouseEvent) => void;
  openFrom: (key: string) => (e: MouseEvent) => void;
  shown: boolean;
  /** 卡片上的快捷按钮 (星标, 用过, 失效) 走同一条路 */
  toggleState: (key: string, state: keyof typeof STATE_ICON) => void;
  /** 打开原帖, 链接或详情: 只记第一次, 不提示 */
  opened: (key: string) => void;
  node: ReactNode;
};

// 信息流条目的菜单 (#678, docs/design/ui-spec/patterns/context-menu.md): 收藏 / 用过 / 失效 三选一, 有用 / 噪音 二选一, 噪音可带一句理由;
// 改了先显示, 成功 toast 带撤销, 失败退回并 toast 原因 + 重试 (feedback.md)
export function useFeedActions(group: string): FeedActions {
  const menu = useKitMenu();
  const [ask, setAsk] = useState<{ key: string; note: string } | null>(null);

  const run = (key: string, change: FeedChange, ok: string): void => {
    const before = feedSignals.get(group, key);
    feedSignals.patch(group, key, change).then(
      (did) => did && kitToast.success(ok, { undo: () => run(key, restoreOf(before), "已撤销") }),
      (e: Error) => kitToast.error(`${SAVE_FAILED}: ${e.message}`, { retry: () => run(key, change, ok) }),
    );
  };
  const toggleState = (key: string, s: keyof typeof STATE_ICON): void => {
    const on = feedSignals.get(group, key).state === s;
    run(key, { state: on ? null : s }, `${on ? "已取消" : "已标"}${FEED_STATE_TEXT[s]}`);
  };
  const toggleLabel = (key: string, l: FeedSignalLabel): void => {
    const on = feedSignals.get(group, key).label === l;
    if (l === "noise" && !on) return setAsk({ key, note: "" });
    run(key, { label: on ? null : l }, `${on ? "已取消" : "已标"}${FEED_LABEL_TEXT[l]}`);
  };
  const items = (key: string) => (): KitMenuItem[] => {
    const f = feedSignals.get(group, key);
    return [
      ...FEED_SIGNAL_STATES.map((s) => ({ label: FEED_STATE_TEXT[s], icon: STATE_ICON[s], checked: f.state === s, onSelect: () => toggleState(key, s) })),
      "sep",
      { label: FEED_LABEL_TEXT.useful, icon: LABEL_ICON.useful, checked: f.label === "useful", onSelect: () => toggleLabel(key, "useful") },
      { label: f.label === "noise" ? FEED_LABEL_TEXT.noise : NOISE_ITEM, icon: LABEL_ICON.noise, checked: f.label === "noise", hint: f.note, onSelect: () => toggleLabel(key, "noise") },
    ];
  };
  const submit = () => {
    if (!ask) return;
    run(ask.key, { label: "noise", note: ask.note.trim() || null }, `已标${FEED_LABEL_TEXT.noise}`);
    setAsk(null);
  };
  const node = (
    <>
      {menu.node}
      <KitOverlay open={ask !== null} onClose={() => setAsk(null)} size="sm" title={`标为${FEED_LABEL_TEXT.noise}`} description="写一句为什么不想看 (可不写), 推送方下一轮按它少推这一类。" action={{ label: "标为噪音" }} onSubmit={submit}>
        <Field label="理由">
          <Input autoFocus value={ask?.note ?? ""} maxLength={MAX_FEED_SIGNAL_NOTE} placeholder="比如: 广告, 早就知道了, 不是我关心的方向" onChange={(e) => setAsk((a) => a && { ...a, note: e.target.value })} />
        </Field>
      </KitOverlay>
    </>
  );
  return { open: (key) => menu.open(items(key)), openFrom: (key) => menu.openFrom(items(key)), shown: menu.shown, toggleState, opened: (key) => void feedSignals.patch(group, key, { opened: true }).catch(() => undefined), node };
}
