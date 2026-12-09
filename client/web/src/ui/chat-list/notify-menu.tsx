import type { NotifyMode } from "@hx-aioa/protocol";
import { Bell, BellOff, BellRing } from "lucide-react";
import { kitToast } from "../kit/feedback";
import { setNotify } from "../../core/notify";
import type { KitMenuItem } from "../kit";
import { NOTIFY_HINT, NOTIFY_INHERIT_LABEL, NOTIFY_LABEL, NOTIFY_MODES } from "../chat/notify-labels";

// 群与域的提醒三态 + 跟随上一级 (#259, PUT /me/notify), 文案与群设置的 NotifyRow 同一份; 跟随上一级 = 删掉这一层

export function NotifyIcon({ mode, className }: { mode: NotifyMode; className?: string }) {
  if (mode === "mute") return <BellOff className={className} aria-label={NOTIFY_LABEL.mute} />;
  if (mode === "all") return <BellRing className={className} aria-label={NOTIFY_LABEL.all} />;
  return null;
}

/** 菜单里的 "提醒" 子菜单 (KitMenu 条目); target 为群 channel 或 domainTarget(域 id)。 */
export function notifyItem(target: string, explicit: NotifyMode | undefined, effective: NotifyMode): Extract<KitMenuItem, { items: KitMenuItem[] }> {
  const pick = (v: NotifyMode | null) => () => void setNotify(target, v).catch((e: Error) => kitToast.error(e.message));
  return {
    label: `提醒 · ${NOTIFY_LABEL[effective]}`,
    icon: Bell,
    items: [
      ...NOTIFY_MODES.map((m) => ({ label: NOTIFY_LABEL[m], hint: NOTIFY_HINT[m], checked: explicit === m, onSelect: pick(m) })),
      { label: NOTIFY_INHERIT_LABEL, checked: explicit === undefined, onSelect: pick(null) },
    ],
  };
}
