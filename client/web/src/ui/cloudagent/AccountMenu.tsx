import { cloudQuotaOf, type CloudAccount, type CloudAccountQuota, type CloudAgentGroup, type DispatchFailKind } from "@hx-aioa/protocol";
import { Copy, FolderInput, ImagePlus, FolderPlus, IdCard, MessageSquare, Pencil, Pin, PinOff, RefreshCw, Shuffle } from "lucide-react";
import { copyText, type KitMenuItem } from "../kit/KitMenu";
import { AccountAvatar, type AvatarMood } from "./Avatar";
import { faceShown } from "../../core/avatar-state-model";
import { KIT_AVATAR_PX, KitEntityHead, KIT_ENTITY_FACE, KitLoading } from "../kit";
import { quotaState, TXT_QUOTA_MISSING } from "./Quota";
import { StatusPill } from "./Status";
import { short, statusTone, when } from "./util";
import { TXT_CA_MOVE, TXT_CA_NEW_GROUP, TXT_CA_RENAME } from "./constants";
import { groupPathName, leafGroups } from "../../core/cloud-agent";

export type AccountActions = {
  // 拒接过的账号 (#1294, 账号 id → 类别): 行上标出来
  refused?: ReadonlyMap<string, DispatchFailKind>;
  open: (a: CloudAccount) => void;
  rename: (a: CloudAccount) => void;
  move: (a: CloudAccount, groupId: string) => void;
  pin: (a: CloudAccount, pinned: boolean) => void;
  refreshQuota: (a: CloudAccount) => void;
  rotateIp: (a: CloudAccount) => void;
  // 开换头像窗口 (ui/people/AvatarPickDialog.tsx, #2123)
  face: (a: CloudAccount) => void;
  // 从账号菜单新建时带上账号: 建好把它移进去; parent 是建在哪个分组下 (#906)
  addGroup: (a?: CloudAccount, parent?: CloudAgentGroup) => void;
  // 把分组移到另一个分组下, null 移到一级 (#906)
  moveGroup: (g: CloudAgentGroup, parentId: string | null) => void;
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

export type AccountEdit = { rename: () => void; move: (groupId: string) => void; addGroup: () => void };

// 切点 ui.cloudagent.account-edit (列表型, #741): 账号的编辑项 重命名账号 (就地改) / 移动到分组 (#906 只列叶子, 全路径) / 新建分组 (建好把这个账号移进去); 云 Agent 页菜单与接入窗口账号行 (ui.connect.target-menu) 共用这一份
export function accountEditItems(groupId: string | undefined, groups: readonly CloudAgentGroup[], act: AccountEdit): KitMenuItem[] {
  return [
    { label: TXT_CA_RENAME, icon: Pencil, onSelect: act.rename },
    // 只列能放账号的叶子分组, 写全路径 (#906; 扁平分组时就是分组名)
    ...(groups.length ? [{ label: TXT_CA_MOVE, icon: FolderInput, items: leafGroups(groups).map((g) => ({ label: groupPathName(groups, g.id), checked: g.id === groupId, disabled: g.id === groupId, onSelect: () => act.move(g.id) })) }] : []),
    { label: TXT_CA_NEW_GROUP, icon: FolderPlus, onSelect: act.addGroup },
  ];
}

// 账号的全部操作: 右键菜单与行尾 "..." 菜单共用一份 (KitMenu, #535)
export function accountMenu(a: CloudAccount, groups: CloudAgentGroup[], act: AccountActions): KitMenuItem[] {
  return [
    { title: a.name || a.email },
    { label: "打开对话", icon: MessageSquare, onSelect: () => act.open(a) },
    { label: "刷新额度", icon: RefreshCw, onSelect: () => act.refreshQuota(a) },
    { label: "随机换一个可用 IP", icon: Shuffle, onSelect: () => act.rotateIp(a) },
    "sep",
    { label: "复制邮箱", icon: Copy, onSelect: () => copyText(a.email, "邮箱"), disabled: !a.email },
    { label: "复制账号 ID", icon: IdCard, onSelect: () => copyText(a.id, "账号 ID") },
    "sep",
    ...accountEditItems(a.groupId, groups, { rename: () => act.rename(a), move: (g) => act.move(a, g), addGroup: () => act.addGroup(a) }),
    { label: a.pinned ? "取消置顶" : "置顶", icon: a.pinned ? PinOff : Pin, onSelect: () => act.pin(a, !a.pinned) },
    // 换头像窗口 (#2123): 与群资料, 接哪个账号, 设置 → 头像 同一个
    { label: "更换头像", icon: ImagePlus, onSelect: () => act.face(a) },
  ];
}

const HOUR = 3_600_000;
const left = (at: number, now: number) => {
  const h = (at - now) / HOUR;
  return h <= 0 ? "即将重置" : h < 1 ? `还有 ${Math.max(1, Math.round(h * 60))} 分钟` : h < 48 ? `还有 ${Math.round(h * 10) / 10} 小时` : `还有 ${Math.round(h / 24)} 天`;
};

// 悬停侧栏账号时的详情: 身份, 正在做什么, 每项额度用了多少与何时重置
export function AccountPeek({
  a,
  quota: raw,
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
  // undefined 是还在读, 其余先整理形状 (p12: meters 不是数组, error 是对象时不崩)
  const quota = raw === undefined ? undefined : cloudQuotaOf(raw);
  const q = quotaState(quota);
  const now = Date.now();
  return (
    <div className="flex w-72 flex-col gap-3">
      <KitEntityHead
        avatar={<AccountAvatar accountId={a.id} shown={faceShown(a)} mood={mood} size={KIT_AVATAR_PX[KIT_ENTITY_FACE.card]} />}
        name={a.name || a.email}
        sub={a.email && a.name !== a.email ? a.email : groupName}
        tags={<StatusPill tone={statusTone(a.status)}>{a.status}</StatusPill>}
      />
      {(activity || session) && (
        <div className="flex flex-col gap-0.5 rounded-lg bg-muted/60 px-2.5 py-2 text-xs">
          {activity && <span className="font-medium text-info">{activity}</span>}
          {session && <span className="truncate text-muted-foreground">会话: {session}</span>}
          {running > 0 && <span className="text-muted-foreground">{running} 条回复进行中</span>}
        </div>
      )}
      <div className="flex flex-col gap-2">
        <span className="text-[11px] font-semibold tracking-wide text-muted-foreground">套餐与额度</span>
        {quota === undefined && <KitLoading inline label="正在读取额度" />}
        {quota === null && <span className="text-xs text-muted-foreground">{TXT_QUOTA_MISSING}</span>}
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
                  <div className={`h-full rounded-full ${used >= 95 ? "bg-destructive" : used >= 80 ? "bg-warning" : "bg-success"}`} style={{ width: `${Math.max(used, 1.5)}%` }} />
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
