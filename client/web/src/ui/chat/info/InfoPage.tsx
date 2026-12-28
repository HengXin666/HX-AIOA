import { chatRepo, isGroupId, repoLabel, repoSourceLine, POINT_INFO_ALBUM_ENTRY, type ChatMeta, type ChatWorkspace, type MappingStatus } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { BellRing, ChevronRight, Info, MessageSquareText, Plug, Users, X } from "lucide-react";
import { FlowList } from "../../workflow/FlowList";
import { useEffect, type ReactNode } from "react";
import { NavLink } from "../../../app/nav-link";
import { link, nav } from "../../../app/router";
import { chats, titleOf } from "../../../core/chats";
import { useChatBots, useChatPolls } from "../../../core/ctx";
import { saveFace } from "../../../core/face-save";
import { KitAvatarEdit, KitBlock, KitAvatar, KitRow, KitLoading, KitEntityHead, KIT_ENTITY_FACE, type KitEntitySize } from "../../kit";
import { PersonAvatar } from "../../people/PersonAvatar";
import { PageHeader } from "../../kit/Panes";
import { SettingsGroup } from "../../project/parts";
import { BOTS_TITLE } from "../agent-kinds";
import { NotifyRow } from "../NotifyRow";
import { usePlaceLine } from "../ProfileParts";
import { AddMenu } from "../connect/AddMenu";
import { AgentsPage } from "./agents";
import { AlbumPage, FilesPage, useGroupFiles } from "./files";
import { ContextPage } from "./context";
import { SearchPage } from "./search";
import { MailPrefsPage } from "../mail/MailPrefsPage";
import { MembersPage, useMembers } from "./members";
import { RepoChip, REPO_POINT } from "../RepoChip";
import { canEditFace, dangerItems, infoBack, infoRows, INFO_DM_TITLE, INFO_ROOT_TITLE, INFO_TITLE, isGroupChat, noticeSummary, pageAllowed, settingsTitle, workspaceValue, type InfoPage as Page, type InfoWho } from "./model";
import { DangerZone, InvitePage, PinnedRow, ProfilePage, SettingsPage } from "./settings";
import { infoHref, useInfoWho } from "./who";
import { useChatWorkspace, WorkspacePage } from "./workspace";

const GRID = 10;

/** 顶部: 头像 (群主与管理员点了更换), 名字, 群号与位置 (对标微信 / Telegram 群信息顶部; 人数在下面的群成员)。 */
export function Hero({ meta, who, size = "page" }: { meta: ChatMeta; who: InfoWho; size?: KitEntitySize }) {
  const place = usePlaceLine(meta.channel);
  const ch = meta.channel;
  const line = [who.dm ? "单聊" : isGroupId(ch) ? `群号 ${ch}` : ch, place].filter(Boolean).join(" · ");
  const avatar = (
    <KitAvatarEdit
      face={{ kind: "chat", channel: meta.channel, photo: meta.avatar }}
      name={titleOf(meta)}
      label="群头像"
      size={KIT_ENTITY_FACE[size]}
      onSave={canEditFace(who) ? (img) => saveFace({ kind: "group", channel: ch }, img) : undefined}
    />
  );
  // 群的 Git 仓库 (#845, 切点 ui.chat.header.repo) 跟在群号与位置后面, 右栏与群信息页同一处
  const sub = (
    <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
      {line}
      <RepoChip repo={chatRepo(meta)} point={REPO_POINT.header} />
    </span>
  );
  return <KitEntityHead size={size} avatar={avatar} name={titleOf(meta)} sub={sub} />;
}

/** 成员宫格: 前几位头像与名字, "查看全部" 进成员子页。 */
function MemberGrid({ channel, count, who }: { channel: string; count: number; who: InfoWho }) {
  const ms = useMembers(channel, GRID);
  const all = (
    <div className="flex items-center gap-1">
      <AddMenu channel={channel} who={who} />
      <Button size="xs" variant="ghost" className="text-muted-foreground" asChild>
        <NavLink href={infoHref(channel, "members")}>
          查看全部
          <ChevronRight />
        </NavLink>
      </Button>
    </div>
  );
  const on = new Set(ms.online?.online ?? []);
  return (
    <KitBlock title="群成员" icon={<Users />} count={count} hint={ms.online ? `${on.size} 人在线` : undefined} action={all}>
      <div className="grid grid-cols-5 gap-x-2 gap-y-3">
        {ms.items.slice(0, GRID).map((m) => (
          <div key={m.id} className="flex min-w-0 flex-col items-center gap-1.5" title={m.display || m.name}>
            <PersonAvatar uid={m.id} avatar={m.avatar} name={m.display || m.name} size="lg" online={ms.online ? on.has(m.id) : undefined} />
            <span className="w-full truncate text-center text-xs text-muted-foreground">{m.display || m.name}</span>
          </div>
        ))}
      </div>
      {ms.busy && !ms.items.length && <KitLoading />}
    </KitBlock>
  );
}

/** 群信息页本身: 分组行, 每行点开子页; 危险操作在底部。 */
function Root({ meta, who, ws, last }: { meta: ChatMeta; who: InfoWho; ws?: ChatWorkspace; last?: MappingStatus }) {
  const ch = meta.channel;
  const rows = new Set(infoRows(who));
  const bots = useChatBots(ch);
  const polls = useChatPolls(ch)?.length ?? 0;
  const { photos } = useGroupFiles(ch);
  const go = (p: Page) => infoHref(ch, p);
  const notice = noticeSummary(meta.notice);
  const repo = chatRepo(meta);
  const group = (title: string, icon: ReactNode, items: ReactNode[]) => {
    const shown = items.filter(Boolean);
    return shown.length ? (
      <SettingsGroup title={title} icon={icon}>
        {shown}
      </SettingsGroup>
    ) : null;
  };
  return (
    <>
      <Hero meta={meta} who={who} />
      {rows.has("members") && <MemberGrid channel={ch} count={meta.members ?? 0} who={who} />}
      {group("群资料", <Info />, [
        rows.has("profile") && <KitRow size="sm" lines={1} key="profile" title="群聊名称" value={<span className="max-w-48 truncate text-sm text-muted-foreground">{titleOf(meta)}</span>} href={go("profile")} />,
        rows.has("notice") && <KitRow size="sm" lines={1} key="notice" title="群公告" sub={notice || "未设置"} href={go("profile")} />,
        // 群的 Git 仓库 (#845): 本群填的或映射的 hxoa 工作区继承的, 次行写来源, 点开群资料子页改
        rows.has("profile") && repo && <KitRow size="sm" lines={1} key="repo" title="Git 项目" sub={repoSourceLine(repo)} value={<span className="max-w-48 truncate text-sm text-muted-foreground">{repoLabel(repo.url)}</span>} href={go("profile")} />,
      ])}
      {group("聊天记录", <MessageSquareText />, [
        rows.has("search") && <KitRow size="sm" lines={1} key="search" title="查找聊天记录" sub="按关键词找本群的消息与文件" href={go("search")} />,
        // 文件 (#2263): 作用域文件与聊天附件; 进页才取树, 这里不多一次请求
        rows.has("files") && <KitRow size="sm" lines={1} key="files" title={INFO_TITLE.files} sub="Agent 交接用的 skill, 记忆, 文档, 规章与聊天附件" href={go("files")} />,
        // 群相册是群文件下的次级入口 (#691, 切点 ui.chat.info.album.entry): 不加次行与图标, 只给张数
        rows.has("album") && <KitRow size="sm" lines={1} key="album" attrs={{ "data-point": POINT_INFO_ALBUM_ENTRY }} title={INFO_TITLE.album} value={<span className="text-sm text-muted-foreground tabular-nums">{photos.length}</span>} href={go("album")} />,
        rows.has("invite") && !rows.has("members") && <KitRow size="sm" lines={1} key="invite" title="邀请成员" href={go("invite")} />,
      ])}
      {group("Agent", <Plug />, [
        rows.has("agents") && <KitRow size="sm" lines={1} key="agents" title={BOTS_TITLE} sub="本地 Agent 与云 Agent" value={<span className="text-sm text-muted-foreground tabular-nums">{(meta.agents?.length || polls) + (meta.ctx === false ? 0 : (bots?.length ?? 0))}</span>} href={go("agents")} />,
        rows.has("workflows") && <KitRow size="sm" lines={1} key="workflows" title={INFO_TITLE.workflows} sub="在群里一步步 @ 云 Agent, 上一步的回复传给下一步" href={go("workflows")} />,
        rows.has("workspace") && <KitRow size="sm" lines={1} key="workspace" title={INFO_TITLE.workspace} sub="映射的 hxoa 工作区与连着的 Agent" value={<span className="max-w-48 truncate text-sm text-muted-foreground">{workspaceValue(ws, last)}</span>} href={go("workspace")} />,
      ])}
      {group("消息", <BellRing />, [
        rows.has("notify") && <NotifyRow key="notify" channel={ch} />,
        rows.has("pinned") && <PinnedRow key="pinned" meta={meta} />,
        rows.has("settings") && <KitRow size="sm" lines={1} key="settings" title={settingsTitle(who)} sub={who.dm ? undefined : "群主与管理员可改, 对所有成员生效"} href={go("settings")} />,
        rows.has("mail") && <KitRow size="sm" lines={1} key="mail" title={INFO_TITLE.mail} sub="远程图片, 按发件人的偏好, 自动转发规则" href={go("mail")} />,
      ])}
      <DangerZone meta={meta} items={dangerItems(who)} />
    </>
  );
}

function Sub({ page, meta, who }: { page: Page; meta: ChatMeta; who: InfoWho }) {
  switch (page) {
    case "members":
      return <MembersPage channel={meta.channel} count={meta.members ?? 0} who={who} />;
    case "profile":
      return <ProfilePage meta={meta} who={who} />;
    case "agents":
      return <AgentsPage meta={meta} who={who} />;
    case "workspace":
      return <WorkspacePage meta={meta} who={who} />;
    case "workflows":
      return <FlowList channel={meta.channel} />;
    case "settings":
      return <SettingsPage meta={meta} who={who} />;
    case "invite":
      return <InvitePage channel={meta.channel} />;
    case "files":
      return <FilesPage channel={meta.channel} context={infoRows(who).includes("context")} owner={who.accountOwner} />;
    case "album":
      return <AlbumPage channel={meta.channel} />;
    case "search":
      return <SearchPage channel={meta.channel} />;
    case "mail":
      return <MailPrefsPage />;
    case "context":
      return <ContextPage channel={meta.channel} />;
  }
}

/** "更多" 群信息页 (#412): #/chat/<群>/info 与子页 #/chat/<群>/info/<子页>, 画在消息栏详情区; 返回逐级退, 右上关掉回会话。 */
export default function InfoPage({ channel, page }: { channel: string; page: Page | null }) {
  const base = useInfoWho(channel);
  // 有没有工作区映射决定 "工作区" 一行给谁看 (#612 P5); 读到前不拦工作区子页
  const { ws, last } = useChatWorkspace(channel, false, !base || !isGroupChat(base));
  const who = base && (ws ? { ...base, mapped: Boolean(ws.mapping) } : base);
  const meta = chats.meta(channel);
  const denied = Boolean(page && who && !pageAllowed(who, page) && !(page === "workspace" && !ws && isGroupChat(who)));
  useEffect(() => {
    if (denied) nav("chat", ...infoBack(channel, null));
  }, [denied, channel]);
  const cur = denied ? null : page;
  const title = cur === "settings" && who ? settingsTitle(who) : cur ? INFO_TITLE[cur] : who?.dm ? INFO_DM_TITLE : INFO_ROOT_TITLE;
  const close = (
    <Button size="icon-sm" variant="ghost" aria-label="回到聊天" title="回到聊天" asChild>
      <NavLink href={link("chat", channel)}>
        <X />
      </NavLink>
    </Button>
  );
  return (
    <div className="flex h-full min-h-0 flex-col" data-chat-info={cur ?? "root"}>
      <PageHeader title={title} sub={meta ? titleOf(meta) : undefined} back={link("chat", ...infoBack(channel, cur))} actions={close} />
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex w-full max-w-2xl flex-col gap-4 p-4 pb-8">
          {!meta || !who ? <KitLoading /> : cur ? <Sub page={cur} meta={meta} who={who} /> : <Root meta={meta} who={who} ws={ws} last={last} />}
        </div>
      </div>
    </div>
  );
}

