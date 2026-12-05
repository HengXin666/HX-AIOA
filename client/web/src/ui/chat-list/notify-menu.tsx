import type { NotifyMode } from "@hx-aioa/protocol";
import { DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger } from "@hx/ui/ui/dropdown-menu";
import { Bell, BellOff, BellRing } from "lucide-react";
import { toast } from "sonner";
import { setNotify } from "../../core/notify";
import { NOTIFY_HINT, NOTIFY_INHERIT, NOTIFY_INHERIT_LABEL, NOTIFY_LABEL, NOTIFY_MODES } from "../chat/notify-labels";

// 群与域的提醒三态 + 跟随上一级 (#259, PUT /me/notify), 文案与群设置的 NotifyRow 同一份; 跟随上一级 = 删掉这一层

export function NotifyIcon({ mode, className }: { mode: NotifyMode; className?: string }) {
  if (mode === "mute") return <BellOff className={className} aria-label={NOTIFY_LABEL.mute} />;
  if (mode === "all") return <BellRing className={className} aria-label={NOTIFY_LABEL.all} />;
  return null;
}

/** 右键菜单里的 "提醒" 子菜单; target 为群 channel 或 domainTarget(域 id)。 */
export function NotifySub({ target, explicit, effective }: { target: string; explicit: NotifyMode | undefined; effective: NotifyMode }) {
  const pick = (v: string) => void setNotify(target, v === NOTIFY_INHERIT ? null : (v as NotifyMode)).catch((e: Error) => toast.error(e.message));
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger>
        <Bell />
        提醒 · {NOTIFY_LABEL[effective]}
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent>
        <DropdownMenuRadioGroup value={explicit ?? NOTIFY_INHERIT} onValueChange={pick}>
          {NOTIFY_MODES.map((m) => (
            <DropdownMenuRadioItem key={m} value={m} title={NOTIFY_HINT[m]}>
              {NOTIFY_LABEL[m]}
            </DropdownMenuRadioItem>
          ))}
          <DropdownMenuRadioItem value={NOTIFY_INHERIT}>{NOTIFY_INHERIT_LABEL}</DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  );
}
