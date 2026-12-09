import type { CloudAccount, CloudAccountQuota, CloudAgentGroup } from "@hx-aioa/protocol";
import { ContextMenuItem, ContextMenuLabel, ContextMenuSeparator, ContextMenuSub, ContextMenuSubContent, ContextMenuSubTrigger } from "@hx/ui/ui/context-menu";
import { DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger } from "@hx/ui/ui/dropdown-menu";
import { Check, Copy, Dices, FolderInput, IdCard, type LucideIcon, MessageSquare, Pencil, Pin, PinOff, RefreshCw, Shuffle } from "lucide-react";
import { toast } from "sonner";
import { AVATARS, AccountAvatar, type AvatarMood, setAvatarIndex } from "./Avatar";
import { quotaState } from "./Quota";
import { StatusPill } from "./Status";
import { short, statusTone, when } from "./util";

export type AccountActions = {
  open: (a: CloudAccount) => void;
  rename: (a: CloudAccount) => void;
  move: (a: CloudAccount, groupId: string) => void;
  pin: (a: CloudAccount, pinned: boolean) => void;
  refreshQuota: (a: CloudAccount) => void;
  rotateIp: (a: CloudAccount) => void;
  addGroup: () => void;
  renameGroup: (g: CloudAgentGroup) => void;
  dropGroup: (g: CloudAgentGroup) => void;
  // 就地改名 (#535): 正在改的是 "a:<账号 id>" 或 "g:<分组 id>", 菜单 "改名" 打开
  renaming: string | null;
  endRename: () => void;
  saveName: (a: CloudAccount, name: string) => Promise<unknown>;
  saveGroup: (g: CloudAgentGroup, name: string) => Promise<unknown>;
  // 分组折叠写回云端 (跨设备), 侧栏已防抖
  collapse: (g: CloudAgentGroup, collapsed: boolean) => void;
};

type Item =
  | {
      kind: "item";
      label: string;
      icon: LucideIcon;
      run: () => void;
      disabled?: boolean;
    }
  | { kind: "sep" }
  | {
      kind: "sub";
      label: string;
      icon: LucideIcon;
      items: Array<{ label: string; run: () => void; current: boolean }>;
    };

const copy = (text: string, what: string) =>
  void navigator.clipboard.writeText(text).then(
    () => toast.success(`已复制${what}`),
    () => toast.error("复制失败"),
  );

// 账号的全部操作: 右键菜单与行尾 "..." 菜单共用一份
function itemsOf(a: CloudAccount, groups: CloudAgentGroup[], act: AccountActions): Item[] {
  return [
    {
      kind: "item",
      label: "打开对话",
      icon: MessageSquare,
      run: () => act.open(a),
    },
    {
      kind: "item",
      label: "刷新额度",
      icon: RefreshCw,
      run: () => act.refreshQuota(a),
    },
    {
      kind: "item",
      label: "随机换一个可用 IP",
      icon: Shuffle,
      run: () => act.rotateIp(a),
    },
    { kind: "sep" },
    {
      kind: "item",
      label: "复制邮箱",
      icon: Copy,
      run: () => copy(a.email, "邮箱"),
      disabled: !a.email,
    },
    {
      kind: "item",
      label: "复制账号 ID",
      icon: IdCard,
      run: () => copy(a.id, "账号 ID"),
    },
    { kind: "sep" },
    { kind: "item", label: "改名", icon: Pencil, run: () => act.rename(a) },
    {
      kind: "sub",
      label: "移到分组",
      icon: FolderInput,
      items: groups.map((g) => ({
        label: g.name,
        run: () => act.move(a, g.id),
        current: g.id === a.groupId,
      })),
    },
    {
      kind: "item",
      label: a.pinned ? "取消置顶" : "置顶",
      icon: a.pinned ? PinOff : Pin,
      run: () => act.pin(a, !a.pinned),
    },
    {
      kind: "item",
      label: "随机换个头像",
      icon: Dices,
      run: () => setAvatarIndex(a.id, Math.floor(Math.random() * AVATARS.length)),
    },
  ];
}

export function AccountDropdownItems({ a, groups, act }: { a: CloudAccount; groups: CloudAgentGroup[]; act: AccountActions }) {
  return (
    <>
      <DropdownMenuLabel className="max-w-56 truncate text-xs text-muted-foreground">{a.name || a.email}</DropdownMenuLabel>
      {itemsOf(a, groups, act).map((it, i) =>
        it.kind === "sep" ? (
          <DropdownMenuSeparator key={i} />
        ) : it.kind === "sub" ? (
          <DropdownMenuSub key={i}>
            <DropdownMenuSubTrigger>
              <it.icon />
              {it.label}
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent>
              {it.items.map((s) => (
                <DropdownMenuItem key={s.label} disabled={s.current} onSelect={s.run}>
                  {s.current ? <Check /> : <span className="size-4" />}
                  {s.label}
                </DropdownMenuItem>
              ))}
            </DropdownMenuSubContent>
          </DropdownMenuSub>
        ) : (
          <DropdownMenuItem key={i} disabled={it.disabled} onSelect={it.run}>
            <it.icon />
            {it.label}
          </DropdownMenuItem>
        ),
      )}
    </>
  );
}

export function AccountContextItems({ a, groups, act }: { a: CloudAccount; groups: CloudAgentGroup[]; act: AccountActions }) {
  return (
    <>
      <ContextMenuLabel className="max-w-56 truncate text-xs text-muted-foreground">{a.name || a.email}</ContextMenuLabel>
      {itemsOf(a, groups, act).map((it, i) =>
        it.kind === "sep" ? (
          <ContextMenuSeparator key={i} />
        ) : it.kind === "sub" ? (
          <ContextMenuSub key={i}>
            <ContextMenuSubTrigger>
              <it.icon />
              {it.label}
            </ContextMenuSubTrigger>
            <ContextMenuSubContent>
              {it.items.map((s) => (
                <ContextMenuItem key={s.label} disabled={s.current} onSelect={s.run}>
                  {s.current ? <Check /> : <span className="size-4" />}
                  {s.label}
                </ContextMenuItem>
              ))}
            </ContextMenuSubContent>
          </ContextMenuSub>
        ) : (
          <ContextMenuItem key={i} disabled={it.disabled} onSelect={it.run}>
            <it.icon />
            {it.label}
          </ContextMenuItem>
        ),
      )}
    </>
  );
}

const HOUR = 3_600_000;
const left = (at: number, now: number) => {
  const h = (at - now) / HOUR;
  return h <= 0 ? "即将重置" : h < 1 ? `还有 ${Math.max(1, Math.round(h * 60))} 分钟` : h < 48 ? `还有 ${Math.round(h * 10) / 10} 小时` : `还有 ${Math.round(h / 24)} 天`;
};

// 悬停侧栏账号时的详情: 身份, 正在做什么, 每项额度用了多少与何时重置
export function AccountPeek({
  a,
  quota,
  mood,
  activity,
  session,
  groupName,
  running,
}: {
  a: CloudAccount;
  quota?: CloudAccountQuota | null;
  mood: AvatarMood;
  activity: string;
  session?: string;
  groupName: string;
  running: number;
}) {
  const q = quotaState(quota);
  const now = Date.now();
  return (
    <div className="flex w-72 flex-col gap-3">
      <div className="flex items-center gap-3">
        <AccountAvatar accountId={a.id} mood={mood} size={44} />
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="truncate text-sm font-semibold text-foreground">{a.name || a.email}</span>
          <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <span className="truncate">{a.email && a.name !== a.email ? a.email : groupName}</span>
            <StatusPill tone={statusTone(a.status)}>{a.status}</StatusPill>
          </span>
        </div>
      </div>
      {(activity || session) && (
        <div className="flex flex-col gap-0.5 rounded-lg bg-muted/60 px-2.5 py-2 text-xs">
          {activity && <span className="font-medium text-sky-600 dark:text-sky-400">{activity}</span>}
          {session && <span className="truncate text-muted-foreground">会话: {session}</span>}
          {running > 0 && <span className="text-muted-foreground">{running} 条回复进行中</span>}
        </div>
      )}
      <div className="flex flex-col gap-2">
        <span className="text-[11px] font-semibold tracking-wide text-muted-foreground">套餐与额度</span>
        {quota === undefined && <span className="text-xs text-muted-foreground">额度加载中</span>}
        {quota === null && <span className="text-xs text-muted-foreground">额度暂时取不到</span>}
        {quota?.error && <span className="text-xs text-destructive">{quota.error}</span>}
        {quota &&
          !quota.error &&
          quota.meters.map((m) => {
            const used = Math.min(100, Math.max(0, m.percent ?? (m.limit > 0 ? (m.used / m.limit) * 100 : 0)));
            return (
              <div key={`${m.id}.${m.label}`} className="flex flex-col gap-1">
                <div className="flex items-baseline justify-between gap-2 text-xs">
                  <span className="text-foreground">{m.label}</span>
                  <span className="tabular-nums text-muted-foreground">{m.unit === "percent" ? `已用 ${Math.round(used)}%` : `${short(m.used)} / ${short(m.limit)} · ${Math.round(used)}%`}</span>
                </div>
                <div className="h-1.5 overflow-hidden rounded-full bg-muted">
                  <div className={`h-full rounded-full ${used >= 95 ? "bg-red-500" : used >= 80 ? "bg-amber-500" : "bg-emerald-500"}`} style={{ width: `${Math.max(used, 1.5)}%` }} />
                </div>
                {m.resetAt ? (
                  <span className="text-[11px] tabular-nums text-muted-foreground">
                    {when(m.resetAt)} 重置 · {left(m.resetAt, now)}
                  </span>
                ) : null}
              </div>
            );
          })}
        {q && <span className="text-[11px] text-muted-foreground">最紧的一项还剩 {q.remaining}%</span>}
      </div>
      <div className="flex items-center justify-between border-t border-border pt-2 text-[11px] text-muted-foreground">
        <span>{a.lastActivityAt ? `最近活动 ${when(a.lastActivityAt)}` : "暂无活动"}</span>
        <span>右键查看更多操作</span>
      </div>
    </div>
  );
}
