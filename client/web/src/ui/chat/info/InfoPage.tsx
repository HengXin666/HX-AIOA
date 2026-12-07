import { isGroupId, type ChatMeta } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { Card, CardContent } from "@hx/ui/ui/card";
import { Bot, ChevronRight, FolderOpen, Info, Settings2, UserPlus, Users, X } from "lucide-react";
import { lazy, Suspense, useEffect, useState, type ReactNode } from "react";
import { nav } from "../../../app/router";
import { chats, titleOf } from "../../../core/chats";
import { CLOUD_AGENT_LABEL, TXT_LOADING } from "../../../core/constants";
import { useChatBots } from "../../../core/ctx";
import { useNotifyView } from "../../../core/notify";
import { KitAvatar, KitBlock, KitStats } from "../../kit";
import { PersonAvatar } from "../../people/PersonAvatar";
import { PageHeader } from "../../kit/Panes";
import { SettingRow, SettingsGroup } from "../../project/parts";
import { LOCAL_AGENT } from "../agent-kinds";
import { NOTIFY_LABEL } from "../notify-labels";
import { usePlaceLine } from "../ProfileParts";
import { AgentsPage, ExtPage } from "./agents";
import { GroupAvatar } from "./avatar";
import { FilesPage, useGroupFiles } from "./files";
import { SearchPage } from "./search";
import { MailPrefsPage } from "../mail/MailPrefsPage";
import { MembersPage, useMembers } from "./members";
import { canEditProfile, dangerItems, infoBack, infoRows, INFO_DM_TITLE, INFO_ROOT_TITLE, INFO_TITLE, noticeSummary, pageAllowed, type InfoPage as Page, type InfoWho } from "./model";
import { DangerZone, InvitePage, ProfilePage, SettingsPage } from "./settings";
import { openInfo, useInfoWho } from "./who";

const Favorites = lazy(() => import("../Favorites"));
const GRID = 10;

// 今日消息: 本地已加载的会话里数今天的 (打开不请求)
function todayCount(channel: string): number {
  const start = new Date().setHours(0, 0, 0, 0);
  return (chats.thread(channel)?.items ?? []).filter((m) => !m.deleted && m.ts >= start).length;
}

/** 顶部: 头像 (群主与管理员点了更换), 名字, 群号与位置, 计数 (对标企业微信聊天信息顶部)。 */
function Hero({ meta, who }: { meta: ChatMeta; who: InfoWho }) {
  const place = usePlaceLine(meta.channel);
  const ch = meta.channel;
  const line = [who.dm ? "单聊" : isGroupId(ch) ? `群号 ${ch}` : ch, place].filter(Boolean).join(" · ");
  const agents = meta.agents?.length ?? 0;
  return (
    <Card className="py-5">
      <CardContent className="flex items-center gap-4 px-5">
        <GroupAvatar channel={ch} edit={canEditProfile(who) && who.room}>
          <KitAvatar face={{ kind: "chat", channel: meta.channel, photo: meta.avatar }} name={titleOf(meta)} size="lg" />
        </GroupAvatar>
        <div className="min-w-0 flex-1">
          <p className="truncate text-lg font-semibold text-foreground">{titleOf(meta)}</p>
          <p className="truncate text-xs text-muted-foreground">{line}</p>
        </div>
        {!who.dm && (
          <KitStats
            items={[
              { label: "成员", value: meta.members ?? 1 },
              { label: "Agent", value: agents },
              { label: "今日消息", value: todayCount(ch) },
            ]}
          />
        )}
      </CardContent>
    </Card>
  );
}

/** 成员宫格: 前几位头像与名字, "查看全部" 进成员子页。 */
function MemberGrid({ channel, count, invite }: { channel: string; count: number; invite: boolean }) {
  const ms = useMembers(channel, GRID);
  const all = (
    <div className="flex items-center gap-1">
      {invite && (
        <Button size="xs" variant="ghost" className="text-muted-foreground" onClick={() => openInfo(channel, "invite")}>
          <UserPlus />
          邀请
        </Button>
      )}
      <Button size="xs" variant="ghost" className="text-muted-foreground" onClick={() => openInfo(channel, "members")}>
        查看全部
        <ChevronRight />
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
      {ms.busy && !ms.items.length && <p className="text-xs text-muted-foreground">{TXT_LOADING}</p>}
    </KitBlock>
  );
}

/** 群信息页本身: 分组行, 每行点开子页; 危险操作在底部。 */
function Root({ meta, who }: { meta: ChatMeta; who: InfoWho }) {
  const ch = meta.channel;
  const rows = new Set(infoRows(who));
  const nv = useNotifyView();
  const bots = useChatBots(ch);
  const { files } = useGroupFiles(ch);
  const [fav, setFav] = useState(false);
  const go = (p: Page) => () => openInfo(ch, p);
  const notice = noticeSummary(meta.notice);
  const settingsSub = [`提醒: ${NOTIFY_LABEL[nv.modeOf(ch)]}`, meta.pinned ? "已置顶" : ""].filter(Boolean).join(" · ");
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
      {rows.has("members") && <MemberGrid channel={ch} count={meta.members ?? 0} invite={rows.has("invite")} />}
      {group("群资料", <Info />, [
        rows.has("profile") && <SettingRow key="profile" title="群聊名称" value={<span className="max-w-48 truncate text-sm text-muted-foreground">{titleOf(meta)}</span>} onOpen={go("profile")} />,
        rows.has("notice") && <SettingRow key="notice" title="群公告" sub={notice || "未设置"} onOpen={go("profile")} />,
      ])}
      {group("文件与收藏", <FolderOpen />, [
        rows.has("search") && <SettingRow key="search" title={INFO_TITLE.search} sub="按关键词找本群的消息与文件" onOpen={go("search")} />,
        rows.has("files") && <SettingRow key="files" title="群文件" value={<span className="text-sm text-muted-foreground tabular-nums">{files.length}</span>} onOpen={go("files")} />,
        rows.has("favorites") && <SettingRow key="fav" title="收藏的消息" onOpen={() => setFav(true)} />,
        rows.has("invite") && !rows.has("members") && <SettingRow key="invite" title="邀请成员" onOpen={go("invite")} />,
      ])}
      {group("Agent", <Bot />, [
        rows.has("agents") && <SettingRow key="agents" title={CLOUD_AGENT_LABEL} sub="群主用群密钥接入" value={<span className="text-sm text-muted-foreground tabular-nums">{meta.agents?.length ?? 0}</span>} onOpen={go("agents")} />,
        rows.has("ext") && <SettingRow key="ext" title={LOCAL_AGENT} sub="成员电脑上的 Codex, Claude Code" value={<span className="text-sm text-muted-foreground tabular-nums">{meta.ctx === false ? "已关闭" : (bots?.length ?? 0)}</span>} onOpen={go("ext")} />,
      ])}
      {group("设置", <Settings2 />, [
        rows.has("settings") && <SettingRow key="settings" title={INFO_TITLE.settings} sub={settingsSub} onOpen={go("settings")} />,
        rows.has("mail") && <SettingRow key="mail" title={INFO_TITLE.mail} sub="远程图片, 按发件人的偏好, 自动转发规则" onOpen={go("mail")} />,
      ])}
      <DangerZone meta={meta} items={dangerItems(who)} />
      {fav && (
        <Suspense fallback={null}>
          <Favorites side="right" channel={ch} onClose={() => setFav(false)} />
        </Suspense>
      )}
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
    case "ext":
      return <ExtPage meta={meta} />;
    case "settings":
      return <SettingsPage meta={meta} who={who} />;
    case "invite":
      return <InvitePage channel={meta.channel} />;
    case "files":
      return <FilesPage channel={meta.channel} />;
    case "search":
      return <SearchPage channel={meta.channel} />;
    case "mail":
      return <MailPrefsPage />;
  }
}

/** "更多" 群信息页 (#412): #/chat/<群>/info 与子页 #/chat/<群>/info/<子页>, 画在消息栏详情区; 返回逐级退, 右上关掉回会话。 */
export default function InfoPage({ channel, page }: { channel: string; page: Page | null }) {
  const who = useInfoWho(channel);
  const meta = chats.meta(channel);
  const denied = Boolean(page && who && !pageAllowed(who, page));
  useEffect(() => {
    if (denied) nav("chat", ...infoBack(channel, null));
  }, [denied, channel]);
  const cur = denied ? null : page;
  const title = cur ? INFO_TITLE[cur] : who?.dm ? INFO_DM_TITLE : INFO_ROOT_TITLE;
  const close = (
    <Button size="icon-sm" variant="ghost" aria-label="回到聊天" title="回到聊天" onClick={() => nav("chat", channel)}>
      <X />
    </Button>
  );
  return (
    <div className="flex h-full min-h-0 flex-col" data-chat-info={cur ?? "root"}>
      <PageHeader title={title} sub={meta ? titleOf(meta) : undefined} back={() => nav("chat", ...infoBack(channel, cur))} actions={close} />
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex w-full max-w-2xl flex-col gap-4 p-4 pb-8">
          {!meta || !who ? <p className="text-sm text-muted-foreground">{TXT_LOADING}</p> : cur ? <Sub page={cur} meta={meta} who={who} /> : <Root meta={meta} who={who} />}
        </div>
      </div>
    </div>
  );
}

