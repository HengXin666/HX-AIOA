import { CTX_TOGGLE, CTX_TOGGLE_SUB, SCOPE_READ_TOGGLE, SCOPE_READ_TOGGLE_SUB, DIGEST_KINDS, NOVICE_WORKSPACE_ID, PATH_CHAT, PATH_CHAT_INVITES, PATH_CHAT_MEMBER, PATH_CHAT_MESSAGES, type ChatMeta, type ChatPatch, type RoomInviteCreated, type RoomInviteRequest, parseRepo, repoLabel, repoSourceLine, REPO_TEXT, TOPIC_URL_MAX } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { DropdownMenuCheckboxItem, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem } from "@hx/ui/ui/dropdown-menu";
import { Input } from "@hx/ui/ui/input";
import { Switch } from "@hx/ui/ui/switch";
import { Link2, ShieldCheck, UserPlus } from "lucide-react";
import { useState, type ReactNode } from "react";
import { kitCopy, kitToast } from "../../kit/feedback";
import { useUser } from "../../../app/hooks";
import { nav } from "../../../app/router";
import { api, fill } from "../../../core/auth";
import { chats, titleOf } from "../../../core/chats";
import { projectKeyOf, useProjects } from "../../../core/projects";
import { UNSORTED_PROJECT } from "../../../core/projects-const";
import { KitBlock, KitRow, KitRowGroup, KitConfirm, KitInlineEdit } from "../../kit";
import { GitRepoIcon, REPO_POINT } from "../RepoChip";
import { canEditProfile, settingItems, settingsTitle, type DangerItem, type InfoWho, type SettingItem } from "./model";

// 群信息页的子页 (#412): 群资料, 群管理, 邀请成员, 以及页底的危险操作; 权限只看 model.ts 的可见性函数
const err = (e: unknown) => kitToast.error(e instanceof Error ? e.message : String(e));
const patch = (channel: string, p: ChatPatch) => chats.patch(channel, p).catch(err);
const UNSET = "未设置";
const NOTICE_MAX = 2000;
const repoHint = (meta: ChatMeta): string => {
  const inherit = meta.repoInherit;
  if (!inherit) return "开议题时自动带进关联, 清空即去掉";
  return meta.repo ? `已覆盖继承的 ${repoLabel(inherit.url)} (${repoSourceLine(inherit)}), 清空回到它` : `${repoSourceLine(inherit)}, ${REPO_TEXT.overrideHint}`;
};
const repoError = (v: string): string | null => {
  const r = parseRepo(v.trim());
  return r.ok ? null : "填 http(s) 开头的仓库地址";
};

function ToggleRow({ title, sub, on, set }: { title: string; sub?: string; on: boolean; set: (v: boolean) => void }) {
  return (
    <KitRow size="sm" title={title} sub={sub} actions={<Switch size="sm" aria-label={title} checked={on} onCheckedChange={set} />} />
  );
}

/** 群信息页上就地改的 "置顶聊天" (同微信)。 */
export function PinnedRow({ meta }: { meta: ChatMeta }) {
  return <ToggleRow title="置顶聊天" on={Boolean(meta.pinned)} set={(v) => patch(meta.channel, { pinned: v })} />;
}

const DIGEST_LABEL: Record<(typeof DIGEST_KINDS)[number] | "", string> = { "": "普通", daily: "日报", weekly: "周报" };
const isDigest = (v: string): v is (typeof DIGEST_KINDS)[number] => (DIGEST_KINDS as readonly string[]).includes(v);

// 群类型 (对照安卓 GsDialog.Digest): 标成日报 / 周报后, 别的群的消息可以 "精选" 收录到这里
function DigestRow({ meta }: { meta: ChatMeta }) {
  const cur = meta.digest ?? "";
  return (
    <KitRow
      size="sm"
      title="群类型"
      sub={`标成日报 / 周报后, 别的群的消息菜单里 "精选" 可以收录到这里`}
      value={DIGEST_LABEL[cur]}
      mark="digest"
      menu={
        <>
          <DropdownMenuRadioGroup value={cur} onValueChange={(v) => void patch(meta.channel, { digest: isDigest(v) ? v : null })}>
            {(["", ...DIGEST_KINDS] as const).map((k) => (
              <DropdownMenuRadioItem key={k} value={k}>
                {DIGEST_LABEL[k]}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </>
      }
    />
  );
}

/** 子页 settings: 群管理 (群类型, 显示开关, 展示方式, 本地 Agent 读取), 只给群主与管理员, 改了对所有成员生效。 */
export function SettingsPage({ meta, who }: { meta: ChatMeta; who: InfoWho }) {
  const ch = meta.channel;
  const rows: Record<SettingItem, ReactNode> = {
    digest: <DigestRow key="digest" meta={meta} />,
    listening: <ToggleRow key="listening" title={`显示 "正在监听"`} sub="页头显示哪些 Agent 在听本群" on={!meta.hideListening} set={(v) => patch(ch, { hideListening: !v })} />,
    typing: <ToggleRow key="typing" title={`显示 "正在输入"`} sub="输入框上方显示谁在输入" on={!meta.hideTyping} set={(v) => patch(ch, { hideTyping: !v })} />,
    feed: <ToggleRow key="feed" title="信息流展示" sub="按卡片流展示推送, 不按聊天气泡" on={meta.view === "feed"} set={(v) => patch(ch, { view: v ? "feed" : "chat" })} />,
    ctx: <ToggleRow key="ctx" title={CTX_TOGGLE} sub={CTX_TOGGLE_SUB} on={meta.ctx !== false} set={(v) => patch(ch, { ctx: v })} />,
    scopeRead: <ToggleRow key="scopeRead" title={SCOPE_READ_TOGGLE} sub={SCOPE_READ_TOGGLE_SUB} on={meta.scopeRead !== false} set={(v) => patch(ch, { scopeRead: v })} />,
  };
  return (
    <KitBlock title={settingsTitle(who)} icon={<ShieldCheck />} hint={who.dm ? undefined : settingItems(who).includes("scopeRead") ? "对所有成员生效; Agent 读取的两项只有群主能改" : "群主与管理员可改, 对所有成员生效"}>
      <KitRowGroup empty={false}>{settingItems(who).map((s) => rows[s])}</KitRowGroup>
    </KitBlock>
  );
}

// 群名与群公告就地改 (#535): 点值就变成输入框, 规则同 KitInlineEdit
function Field({ label, value, multiline, edit, onSave, clearable, maxLength, validate, hint, point, placeholder, lead }: { label: string; value: string; multiline?: boolean; edit: boolean; onSave: (v: string) => Promise<unknown>; clearable?: boolean; maxLength?: number; validate?: (v: string) => string | null; hint?: string; point?: string; placeholder?: string; lead?: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1" data-point={point}>
      <p className="flex items-center gap-1 text-xs text-muted-foreground">{lead}{label}</p>
      <KitInlineEdit label={label} value={value} placeholder={placeholder ?? UNSET} multiline={multiline} allowEmpty={multiline || clearable} maxLength={maxLength ?? (multiline ? NOTICE_MAX : undefined)} validate={validate} disabled={!edit} onSave={onSave} optimistic className="text-sm text-foreground" />
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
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
        <Field label="群聊名称" value={titleOf(meta)} edit={edit} onSave={(v) => chats.patch(ch, { title: v })} />
        <Field label="群公告" value={meta.notice ?? ""} multiline edit={edit} onSave={(v) => chats.patch(ch, { notice: v })} />
        {/* 群的 Git 项目 (#832 #845, 切点 ui.chat.group.repo): 没填时灰显映射的 hxoa 工作区继承来的仓库与来源, 填了覆盖; 开议题时自动带进关联 */}
        <Field label="Git 项目" lead={<GitRepoIcon className="size-3.5" />} value={meta.repo ?? ""} placeholder={meta.repoInherit?.url} clearable maxLength={TOPIC_URL_MAX} validate={repoError} hint={repoHint(meta)} point={REPO_POINT.group} edit={edit} onSave={(v) => chats.patch(ch, { repo: v.trim() })} />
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
      await kitCopy(r.link, "邀请链接已复制");
    } catch (e) {
      err(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <KitBlock title="邀请成员" icon={<UserPlus />} hint="生成一条邀请链接, 发给要加入的人">
      {spaces.length > 0 && (
        <KitRow
          size="sm"
          title="新账号加入工作区"
          sub="用这个码注册的新账号进哪些工作区"
          value={chosen.length ? chosen.map((w) => w.name).join(", ") : "只进新手村"}
          mark="invite-spaces"
          menu={
            <>
              <DropdownMenuLabel>加入工作区 (可多选)</DropdownMenuLabel>
              {spaces.map((w) => (
                <DropdownMenuCheckboxItem key={w.id} checked={picked.has(w.id)} onCheckedChange={(v) => flip(w.id, v === true)} onSelect={(e) => e.preventDefault()}>
                  {w.name}
                </DropdownMenuCheckboxItem>
              ))}
            </>
          }
        />
      )}
      <Button className="self-start" size="sm" disabled={busy} onClick={() => void make()}>
        <Link2 />
        复制邀请链接
      </Button>
    </KitBlock>
  );
}

/** 群信息页底部的危险操作 (对标微信 / 企业微信: 清空聊天记录, 解散群聊, 退出群聊在底部), 都走确认弹层。 */
export function DangerZone({ meta, items }: { meta: ChatMeta; items: readonly DangerItem[] }) {
  const uid = useUser()?.id;
  const ch = meta.channel;
  if (!items.length) return null;
  const all: Record<DangerItem, ReactNode> = {
    clear: (
      <KitConfirm
        key="clear"
        trigger={
          <Button variant="outline" className="w-full text-destructive">
            清空聊天记录
          </Button>
        }
        title="清空聊天记录?"
        description="服务端存档一起删, 所有人的设备上都会清掉, 不能恢复。"
        action="清空"
        danger
        onConfirm={() => api(fill(PATH_CHAT_MESSAGES, ch), { method: "DELETE" }).then(() => kitToast.success("已清空"))}
      />
    ),
    delete: (
      <KitConfirm
        key="delete"
        trigger={
          <Button variant="destructive" className="w-full">
            解散群聊
          </Button>
        }
        title={`解散 ${titleOf(meta)}?`}
        description="消息, 文件, 接入的 Agent, 成员与邀请一并删掉。"
        confirmText={titleOf(meta)}
        action="解散"
        danger
        onConfirm={() => api(fill(PATH_CHAT, ch), { method: "DELETE" }).then(() => nav("chat"))}
      />
    ),
    leave: (
      <KitConfirm
        key="leave"
        trigger={
          <Button variant="destructive" className="w-full">
            退出群聊
          </Button>
        }
        title={`退出 ${titleOf(meta)}?`}
        description="退出后看不到这个群的消息, 需要重新邀请才能回来。"
        action="退出"
        danger
        onConfirm={() => (uid ? api(fill(PATH_CHAT_MEMBER, ch, uid), { method: "DELETE" }).then(() => nav("chat")) : Promise.resolve())}
      />
    ),
  };
  return <div className="flex flex-col gap-2 pt-2">{items.map((i) => all[i])}</div>;
}
