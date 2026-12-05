import { DIGEST_KINDS, NOVICE_WORKSPACE_ID, PATH_CHAT, PATH_CHAT_INVITES, PATH_CHAT_MEMBER, PATH_CHAT_MESSAGES, type ChatMeta, type ChatPatch, type RoomInviteCreated, type RoomInviteRequest } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { ConfirmDialog } from "@hx/ui/ui/confirm-dialog";
import { DropdownMenuCheckboxItem, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem } from "@hx/ui/ui/dropdown-menu";
import { Input } from "@hx/ui/ui/input";
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemTitle } from "@hx/ui/ui/item";
import { Switch } from "@hx/ui/ui/switch";
import { Textarea } from "@hx/ui/ui/textarea";
import { BellRing, Check, Link2, Pencil, ShieldCheck, UserPlus } from "lucide-react";
import { useState, type ReactNode } from "react";
import { toast } from "sonner";
import { useUser } from "../../../app/hooks";
import { nav } from "../../../app/router";
import { api, fill } from "../../../core/auth";
import { chats, titleOf } from "../../../core/chats";
import { projectKeyOf, useProjects } from "../../../core/projects";
import { UNSORTED_PROJECT } from "../../../core/projects-const";
import { KitBlock } from "../../kit";
import { LOCAL_AGENT } from "../agent-kinds";
import { MenuRow } from "../MenuRow";
import { NotifyRow } from "../NotifyRow";
import { canEditProfile, settingItems, type DangerItem, type InfoWho, type SettingItem } from "./model";

// 群信息页的子页 (#412): 群资料, 聊天设置, 邀请成员, 以及页底的危险操作; 权限只看 model.ts 的可见性函数
const err = (e: unknown) => toast.error(e instanceof Error ? e.message : String(e));
const patch = (channel: string, p: ChatPatch) => chats.patch(channel, p).catch(err);
const UNSET = "未设置";

function ToggleRow({ title, sub, on, set }: { title: string; sub?: string; on: boolean; set: (v: boolean) => void }) {
  return (
    <Item size="sm">
      <ItemContent>
        <ItemTitle>{title}</ItemTitle>
        {sub && <ItemDescription lines={2}>{sub}</ItemDescription>}
      </ItemContent>
      <ItemActions reveal="always">
        <Switch size="sm" aria-label={title} checked={on} onCheckedChange={set} />
      </ItemActions>
    </Item>
  );
}

const DIGEST_LABEL: Record<(typeof DIGEST_KINDS)[number] | "", string> = { "": "普通", daily: "日报", weekly: "周报" };
const isDigest = (v: string): v is (typeof DIGEST_KINDS)[number] => (DIGEST_KINDS as readonly string[]).includes(v);

// 群类型 (对照安卓 GsDialog.Digest): 标成日报 / 周报后, 别的群的消息可以 "精选" 收录到这里
function DigestRow({ meta }: { meta: ChatMeta }) {
  const cur = meta.digest ?? "";
  return (
    <MenuRow title="群类型" sub={`标成日报 / 周报后, 别的群的消息菜单里 "精选" 可以收录到这里`} value={DIGEST_LABEL[cur]} inset={false} mark="digest">
      <DropdownMenuRadioGroup value={cur} onValueChange={(v) => void patch(meta.channel, { digest: isDigest(v) ? v : null })}>
        {(["", ...DIGEST_KINDS] as const).map((k) => (
          <DropdownMenuRadioItem key={k} value={k}>
            {DIGEST_LABEL[k]}
          </DropdownMenuRadioItem>
        ))}
      </DropdownMenuRadioGroup>
    </MenuRow>
  );
}

const MANAGE: readonly SettingItem[] = ["listening", "typing", "feed", "ctx"];

/** 子页 settings: 消息 (置顶, 提醒) 与群管理 (显示开关, 展示方式, 本地 Agent 读取)。 */
export function SettingsPage({ meta, who }: { meta: ChatMeta; who: InfoWho }) {
  const ch = meta.channel;
  const items = new Set(settingItems(who));
  const rows: Record<SettingItem, ReactNode> = {
    pinned: <ToggleRow key="pinned" title="置顶聊天" sub="在消息列表里排在最前" on={Boolean(meta.pinned)} set={(v) => patch(ch, { pinned: v })} />,
    notify: <NotifyRow key="notify" channel={ch} inset={false} />,
    digest: <DigestRow key="digest" meta={meta} />,
    listening: <ToggleRow key="listening" title={`显示 "正在监听"`} sub="页头显示哪些 Agent 在听本群" on={!meta.hideListening} set={(v) => patch(ch, { hideListening: !v })} />,
    typing: <ToggleRow key="typing" title={`显示 "正在输入"`} sub="输入框上方显示谁在输入" on={!meta.hideTyping} set={(v) => patch(ch, { hideTyping: !v })} />,
    feed: <ToggleRow key="feed" title="信息流展示" sub="按卡片流展示推送, 不按聊天气泡" on={meta.view === "feed"} set={(v) => patch(ch, { view: v ? "feed" : "chat" })} />,
    ctx: <ToggleRow key="ctx" title={`允许${LOCAL_AGENT} 读取`} sub={`关掉后成员的${LOCAL_AGENT} 看不到也发不了这个群`} on={meta.ctx !== false} set={(v) => patch(ch, { ctx: v })} />,
  };
  const manage = MANAGE.filter((s) => items.has(s));
  return (
    <>
      <KitBlock title="消息" icon={<BellRing />}>
        <ItemGroup className="-mx-2">{(["pinned", "notify", "digest"] as const).filter((s) => items.has(s)).map((s) => rows[s])}</ItemGroup>
      </KitBlock>
      {manage.length > 0 && (
        <KitBlock title="群管理" icon={<ShieldCheck />} hint="群主与管理员可改, 对所有成员生效">
          <ItemGroup className="-mx-2">{manage.map((s) => rows[s])}</ItemGroup>
        </KitBlock>
      )}
    </>
  );
}

function Field({ label, value, multiline, edit, onSave }: { label: string; value: string; multiline?: boolean; edit: boolean; onSave: (v: string) => Promise<unknown> }) {
  const [draft, setDraft] = useState<string | null>(null);
  const save = async () => {
    if (draft === null) return;
    await onSave(draft.trim());
    setDraft(null);
  };
  if (draft === null) {
    return (
      <div className="flex items-start gap-2">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <p className="text-xs text-muted-foreground">{label}</p>
          <p className="text-sm break-words whitespace-pre-wrap text-foreground">{value || <span className="text-muted-foreground">{UNSET}</span>}</p>
        </div>
        {edit && (
          <Button size="icon-sm" variant="ghost" aria-label={`改${label}`} title={`改${label}`} onClick={() => setDraft(value)}>
            <Pencil />
          </Button>
        )}
      </div>
    );
  }
  const field = multiline ? <Textarea autoFocus rows={6} value={draft} onChange={(e) => setDraft(e.target.value)} /> : <Input autoFocus value={draft} onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => e.key === "Enter" && void save()} />;
  return (
    <div className="flex flex-col gap-2">
      <p className="text-xs text-muted-foreground">{label}</p>
      {field}
      <div className="flex justify-end gap-2">
        <Button size="sm" variant="ghost" onClick={() => setDraft(null)}>
          取消
        </Button>
        <Button size="sm" onClick={() => void save()}>
          <Check />
          保存
        </Button>
      </div>
    </div>
  );
}

/** 子页 profile: 群名与群公告全文; 群主与管理员能改, 其余人只读。 */
export function ProfilePage({ meta, who }: { meta: ChatMeta; who: InfoWho }) {
  const edit = canEditProfile(who);
  const ch = meta.channel;
  return (
    <KitBlock title="群资料" hint={edit ? "群主与管理员可改, 改后所有成员都能看到" : "群主与管理员可改"}>
      <div className="flex flex-col gap-5">
        <Field label="群聊名称" value={titleOf(meta)} edit={edit} onSave={(v) => patch(ch, { title: v })} />
        <Field label="群公告" value={meta.notice ?? ""} multiline edit={edit} onSave={(v) => patch(ch, { notice: v })} />
      </div>
    </KitBlock>
  );
}

// 不在任何项目里的群: 发码前选新账号加入哪些工作区 (只列我管理的, 新手村总在不列); 群在项目里时新账号跟项目走
function useInviteSpaces(channel: string) {
  const { view } = useProjects();
  if (projectKeyOf(view, channel) !== UNSORTED_PROJECT) return [];
  return view.workspaces.filter((w) => w.manage && w.id !== NOVICE_WORKSPACE_ID);
}

/** 子页 invite: 邀请链接 (默认有效期与次数由服务端定, 生成后直接复制)。 */
export function InvitePage({ channel }: { channel: string }) {
  const [busy, setBusy] = useState(false);
  const spaces = useInviteSpaces(channel);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const chosen = spaces.filter((w) => picked.has(w.id));
  const flip = (id: string, on: boolean) =>
    setPicked((old) => {
      const next = new Set(old);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  const make = async () => {
    setBusy(true);
    try {
      const body: RoomInviteRequest = chosen.length ? { workspaces: chosen.map((w) => w.id) } : {};
      const r = await api<RoomInviteCreated>(fill(PATH_CHAT_INVITES, channel), { method: "POST", body: JSON.stringify(body) });
      await navigator.clipboard.writeText(r.link);
      toast.success("邀请链接已复制");
    } catch (e) {
      err(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <KitBlock title="邀请成员" icon={<UserPlus />} hint="生成一条邀请链接, 发给要加入的人">
      {spaces.length > 0 && (
        <MenuRow title="新账号加入工作区" sub="用这个码注册的新账号进哪些工作区" value={chosen.length ? chosen.map((w) => w.name).join(", ") : "只进新手村"} mark="invite-spaces">
          <DropdownMenuLabel>加入工作区 (可多选)</DropdownMenuLabel>
          {spaces.map((w) => (
            <DropdownMenuCheckboxItem key={w.id} checked={picked.has(w.id)} onCheckedChange={(v) => flip(w.id, v === true)} onSelect={(e) => e.preventDefault()}>
              {w.name}
            </DropdownMenuCheckboxItem>
          ))}
        </MenuRow>
      )}
      <Button className="self-start" size="sm" disabled={busy} onClick={() => void make()}>
        <Link2 />
        复制邀请链接
      </Button>
    </KitBlock>
  );
}

/** 群信息页底部的危险操作 (对标企业微信 "退出群聊" 在底部), 都走确认弹层。 */
export function DangerZone({ meta, items }: { meta: ChatMeta; items: readonly DangerItem[] }) {
  const uid = useUser()?.id;
  const ch = meta.channel;
  if (!items.length) return null;
  const all: Record<DangerItem, ReactNode> = {
    clear: (
      <ConfirmDialog
        key="clear"
        trigger={
          <Button variant="outline" className="w-full text-destructive">
            清空聊天记录
          </Button>
        }
        title="清空聊天记录?"
        description="服务端存档一起删, 所有人的设备上都会清掉, 不能恢复。"
        confirmLabel="清空"
        tone="destructive"
        onConfirm={() => api(fill(PATH_CHAT_MESSAGES, ch), { method: "DELETE" }).then(() => toast.success("已清空"))}
      />
    ),
    delete: (
      <ConfirmDialog
        key="delete"
        trigger={
          <Button variant="destructive" className="w-full">
            删除群
          </Button>
        }
        title={`删除 ${titleOf(meta)}?`}
        description="消息, 文件, 接入的 Agent, 成员与邀请一并删掉。"
        confirmText={titleOf(meta)}
        confirmLabel="删除"
        tone="destructive"
        onConfirm={() => api(fill(PATH_CHAT, ch), { method: "DELETE" }).then(() => nav("chat"))}
      />
    ),
    leave: (
      <ConfirmDialog
        key="leave"
        trigger={
          <Button variant="destructive" className="w-full">
            退出群聊
          </Button>
        }
        title={`退出 ${titleOf(meta)}?`}
        description="退出后看不到这个群的消息, 需要重新邀请才能回来。"
        confirmLabel="退出"
        tone="destructive"
        onConfirm={() => (uid ? api(fill(PATH_CHAT_MEMBER, ch, uid), { method: "DELETE" }).then(() => nav("chat")) : Promise.resolve())}
      />
    ),
  };
  return <div className="flex flex-col gap-2 pt-2">{items.map((i) => all[i])}</div>;
}
