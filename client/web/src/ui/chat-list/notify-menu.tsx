import type { NotifyMode } from "@hx-aioa/protocol";
import { DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger } from "@hx/ui/ui/dropdown-menu";
import { Bell, BellOff, BellRing } from "lucide-react";
import { toast } from "sonner";
import { setNotify } from "../../core/notify";

// 群与域的提醒三态 (#259, PUT /me/notify): 跟随默认 = 删掉这一层; 显式 default ("只提醒 @ 我") 只能来自别的端, 菜单里不勾
const FOLLOW = "follow";
const CHOICES: { value: string; label: string }[] = [
  { value: FOLLOW, label: "跟随默认" },
  { value: "all", label: "全部提醒" },
  { value: "mute", label: "免打扰" },
];
export const NOTIFY_LABEL: Record<NotifyMode, string> = { mute: "免打扰", all: "全部提醒", default: "只提醒 @ 我" };

export function NotifyIcon({ mode, className }: { mode: NotifyMode; className?: string }) {
  if (mode === "mute") return <BellOff className={className} aria-label="免打扰" />;
  if (mode === "all") return <BellRing className={className} aria-label="全部提醒" />;
  return null;
}

/** 右键菜单里的 "提醒" 子菜单; target 为群 channel 或 domainTarget(域 id)。 */
export function NotifySub({ target, explicit, effective }: { target: string; explicit: NotifyMode | undefined; effective: NotifyMode }) {
  const pick = (v: string) => void setNotify(target, v === FOLLOW ? null : (v as NotifyMode)).catch((e: Error) => toast.error(e.message));
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger>
        <Bell />
        提醒 · {NOTIFY_LABEL[effective]}
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent>
        <DropdownMenuRadioGroup value={explicit ?? FOLLOW} onValueChange={pick}>
          {CHOICES.map((c) => (
            <DropdownMenuRadioItem key={c.value} value={c.value}>
              {c.label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  );
}
