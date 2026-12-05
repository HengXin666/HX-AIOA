import { effectiveNotify, type NotifyMode } from "@hx-aioa/protocol";
import { DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem } from "@hx/ui/ui/dropdown-menu";
import { toast } from "sonner";
import { MEMO_GROUP } from "../../core/constants";
import { setNotify, useNotifyAll, useNotifyView } from "../../core/notify";
import { domainOfChat, findProject, projectKeyOf, useProjects } from "../../core/projects";
import { MenuRow } from "./MenuRow";

// 提醒三态 + 跟随上一级 (#259), 文案与安卓 NotifyRules.kt / NotifySheet.kt 同
export const NOTIFY_LABEL: Record<NotifyMode, string> = { all: "全部提醒", default: "默认", mute: "免打扰" };
const NOTIFY_HINT: Record<NotifyMode, string> = { all: "每条消息都提醒", default: "只提醒 @我 与自己的 Agent", mute: "只提醒 @我 与 @全体" };
const MODES: NotifyMode[] = ["all", "default", "mute"];
const INHERIT = "inherit";
const INHERIT_LABEL = "跟随上一级";

type Upper = { mode: NotifyMode; from: string };

/** 上一级 (域, 再上是全局) 生效的模式与来源; 不自己判定, 只读服务端下发的域设置与 notifyAll。 */
function useUpper(channel: string): Upper {
  const { view } = useProjects();
  const all = useNotifyAll();
  const domain = domainOfChat(view, channel);
  const d = domain ? findProject(view, projectKeyOf(view, channel))?.domains.find((x) => x.id === domain) : undefined;
  const mode = effectiveNotify(undefined, d?.notify, all);
  if (d?.notify) return { mode, from: `跟随域 ${d.name}` };
  return { mode, from: all ? "跟随 \"所有消息都提醒\"" : "跟随默认" };
}

/** 能不能设: 备忘不能; 群在项目里时要是项目成员 (服务端 403)。 */
export function useCanNotify(channel: string): boolean {
  const { view } = useProjects();
  if (channel === MEMO_GROUP) return false;
  const p = findProject(view, projectKeyOf(view, channel));
  return !p || p.role !== undefined;
}

export function NotifyRow({ channel }: { channel: string }) {
  const nv = useNotifyView();
  const upper = useUpper(channel);
  const explicit = nv.explicitOf(channel);
  const sub = explicit ? `本群单独设置: ${NOTIFY_HINT[explicit]}` : `${upper.from}: ${NOTIFY_LABEL[upper.mode]}`;
  const pick = (v: string) => {
    const mode = v === INHERIT ? null : (v as NotifyMode);
    if (mode === (explicit ?? null)) return;
    setNotify(channel, mode).catch((e: unknown) => toast.error(e instanceof Error ? e.message : String(e)));
  };
  return (
    <MenuRow title="提醒" sub={sub} value={NOTIFY_LABEL[nv.modeOf(channel)]} mark="notify-menu">
      <DropdownMenuLabel>本群的提醒</DropdownMenuLabel>
      <DropdownMenuRadioGroup value={explicit ?? INHERIT} onValueChange={pick}>
        {MODES.map((m) => (
          <DropdownMenuRadioItem key={m} value={m} className="flex-col items-start gap-0.5">
            <span>{NOTIFY_LABEL[m]}</span>
            <span className="text-xs text-muted-foreground">{NOTIFY_HINT[m]}</span>
          </DropdownMenuRadioItem>
        ))}
        <DropdownMenuRadioItem value={INHERIT} className="flex-col items-start gap-0.5">
          <span>{INHERIT_LABEL}</span>
          <span className="text-xs text-muted-foreground">
            {upper.from}, 现在是 "{NOTIFY_LABEL[upper.mode]}"
          </span>
        </DropdownMenuRadioItem>
      </DropdownMenuRadioGroup>
    </MenuRow>
  );
}
