import { Button } from "@hx/ui/ui/button";
import { ChevronRight, Ellipsis, X } from "lucide-react";
import type { ReactNode } from "react";
import { useChats } from "../app/hooks";
import { chats, titleOf } from "../core/chats";
import { AddMenu } from "./chat/connect/AddMenu";
import { FileList, FILES_EMPTY, useGroupFiles } from "./chat/info/files";
import { MemberList, useMembers } from "./chat/info/members";
import { AgentList, useAgentEntries } from "./chat/AgentList";
import { MEMBERS_LABEL } from "./chat/mention-groups";
import { MENTION_AGENTS_LABEL } from "@hx-aioa/protocol";
import { canEditProfile, INFO_DM_TITLE, INFO_ROOT_TITLE, MORE_LABEL, RAIL_FILES, RAIL_MEMBERS, railSlots, type InfoPage, type InfoWho, type RailSlot } from "./chat/info/model";
import { Hero } from "./chat/info/InfoPage";
import { infoHref, useInfoWho } from "./chat/info/who";
import { NavLink } from "../app/nav-link";
import { KitAvatar, KitLoading, KitEntityHead, KitRow, KitRowGroup, KIT_ENTITY_FACE, KitOverlay, KitSegment } from "./kit";
import { TopicRail } from "./chat/topic/TopicRail";
import { setRailTab, useRailTab, type RailTab } from "./chat/topic/parts";
import { topics, useTopics } from "../core/topics";
import { hxRegion } from "../core/constants";

// 右栏页签 (#832, 样图 docs/design/mockups/topic.html 第 2 帧): 群里分 议题 / 成员 / 公告 / 文件, 每个页签放哪些插槽; 单聊不分页签
const RAIL_TABS: { value: RailTab; label: string; slots: RailSlot[] }[] = [
  { value: "topics", label: "议题", slots: [] },
  { value: "members", label: "成员", slots: ["head", "members"] },
  { value: "notice", label: "公告", slots: ["notice"] },
  { value: "files", label: "文件", slots: ["files"] },
];

// 右栏 (#412, 对标企业微信): 只放成员用得到的群信息 (成员, 群公告, 群文件), 设置都在页头 "更多" 进的群信息页; 段落按 model.ts 的 railSlots 登记
const railTitle = (who: InfoWho | null) => (who?.dm ? INFO_DM_TITLE : INFO_ROOT_TITLE);

function More({ channel }: { channel: string }) {
  return (
    <Button asChild size="sm" variant="ghost">
      <NavLink href={infoHref(channel)} data-chat-more="">
        <Ellipsis />
        {MORE_LABEL}
      </NavLink>
    </Button>
  );
}

// 宽屏右侧一栏: 页头的资料键开关它
export function InspectorPane({ channel, onClose }: { channel: string; onClose: () => void }) {
  const who = useInfoWho(channel);
  return (
    <aside className="flex w-[320px] shrink-0 flex-col border-l border-border" data-chat-rail="" {...hxRegion("rail")}>
      <header className="flex min-h-12 items-center gap-1 border-b border-border py-2 pr-2 pl-4">
        <h2 className="min-w-0 flex-1 truncate text-base font-semibold text-foreground">{railTitle(who)}</h2>
        <More channel={channel} />
        <Button size="icon-sm" variant="ghost" aria-label="关闭" title="关闭" onClick={onClose}>
          <X />
        </Button>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <Rail channel={channel} />
      </div>
    </aside>
  );
}

// 中屏右抽屉 (KitOverlay drawer), X, Esc 与点遮罩关闭
export function InspectorSheet({ channel, open, onClose }: { channel: string; open: boolean; onClose: () => void }) {
  const who = useInfoWho(channel);
  return (
    <KitOverlay open={open} onClose={onClose} kind="drawer" size="sm" title={railTitle(who)} bodyClass="-mx-4">
      <div className="flex justify-end px-2">
        <More channel={channel} />
      </div>
      {open && <Rail channel={channel} />}
    </KitOverlay>
  );
}

function Section({ title, count, action, children }: { title: string; count?: ReactNode; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2 px-4 py-4">
      <header className="flex min-h-7 items-center justify-between gap-2">
        <h3 className="flex min-w-0 items-center gap-1.5 truncate text-sm font-medium text-foreground">
          {title}
          {count !== undefined && <span className="text-xs font-normal text-muted-foreground tabular-nums">{count}</span>}
        </h3>
        {action}
      </header>
      {children}
    </section>
  );
}

function SeeAll({ channel, page, label = "全部" }: { channel: string; page: InfoPage; label?: string }) {
  return (
    <Button asChild size="xs" variant="ghost" className="-mr-2 text-muted-foreground">
      <NavLink href={infoHref(channel, page)} data-rail-all={page}>
        {label}
        <ChevronRight />
      </NavLink>
    </Button>
  );
}

// Agent 与人分两段各自计数 (#661, 同安卓成员页): "Agent 7" 在前, "群成员 5 人 · 3 在线" 只数人
// Agent 段就是全部 Agent (同一个件 AgentList, 按 ui.chat.agents.group 分组): 段内虚拟滚动, 滚到底展开下一页; 标题右边 "全部 ›" 进群里的 Agent 子页 (同 "群成员 · 全部 ›", #877 盲审)
function Members({ channel, total, who }: { channel: string; total: number; who: InfoWho }) {
  const ms = useMembers(channel, RAIL_MEMBERS);
  const online = ms.online?.online.length;
  const agents = useAgentEntries(channel).length;
  return (
    <>
      {agents > 0 && (
        <Section title={MENTION_AGENTS_LABEL} count={String(agents)} action={<SeeAll channel={channel} page="agents" />}>
          <AgentList channel={channel} who={who} variant="rail" />
        </Section>
      )}
      <Section title={MEMBERS_LABEL} count={`${total} 人${online !== undefined ? ` · ${online} 在线` : ""}`} action={
          <span className="flex items-center gap-1">
            <AddMenu channel={channel} who={who} />
            <SeeAll channel={channel} page="members" />
          </span>
        }
      >
        <MemberList ms={ms} />
      </Section>
    </>
  );
}

function Notice({ channel, who }: { channel: string; who: InfoWho }) {
  const text = chats.meta(channel)?.notice?.trim();
  // 公告首行当名称, 其余进次行 (至多 3 行); 点一行看全文
  const [head = "", ...rest] = text?.split("\n").filter((l) => l.trim()) ?? [];
  return (
    <Section title="群公告" action={text ? <SeeAll channel={channel} page="profile" label="查看" /> : undefined}>
      {text ? (
        <KitRowGroup empty={false}>
          <KitRow size="sm" title={head} sub={rest.length ? <span className="whitespace-pre-wrap">{rest.join("\n")}</span> : undefined} lines={3} href={infoHref(channel, "profile")} attrs={{ "data-rail-notice": "" }} />
        </KitRowGroup>
      ) : (
        <p className="text-xs text-muted-foreground">{canEditProfile(who) ? "暂无公告, 在 \"更多\" → 群资料 里发布" : "暂无公告"}</p>
      )}
    </Section>
  );
}

function Files({ channel }: { channel: string }) {
  const { files } = useGroupFiles(channel);
  return (
    <Section title="群文件" count={files.length || undefined} action={files.length ? <SeeAll channel={channel} page="files" /> : undefined}>
      {files.length ? <FileList channel={channel} files={files.slice(0, RAIL_FILES)} compact /> : <p className="text-xs text-muted-foreground">{FILES_EMPTY}</p>}
    </Section>
  );
}

function Peer({ channel }: { channel: string }) {
  const meta = chats.meta(channel);
  if (!meta) return null;
  return (
    <div className="px-4 py-4">
      <KitEntityHead avatar={<KitAvatar face={{ kind: "chat", channel: meta.channel, photo: meta.avatar }} name={titleOf(meta)} size={KIT_ENTITY_FACE.card} />} name={titleOf(meta)} sub="单聊" />
    </div>
  );
}

function Rail({ channel }: { channel: string }) {
  useChats();
  useTopics();
  const who = useInfoWho(channel);
  const meta = chats.meta(channel);
  const tab = useRailTab();
  if (!meta || !who) return <KitLoading />;
  const slot: Record<RailSlot, ReactNode> = {
    peer: <Peer key="peer" channel={channel} />,
    // 群头像与群名 (#567): 头像在哪就在哪换, 不用先进 "更多"
    head: (
      <div key="head" className="px-4 py-4">
        <Hero meta={meta} who={who} size="card" />
      </div>
    ),
    members: <Members key={`members-${channel}`} channel={channel} total={meta.members ?? 0} who={who} />,
    notice: <Notice key="notice" channel={channel} who={who} />,
    files: <Files key="files" channel={channel} />,
  };
  const slots = railSlots(who);
  // 只有自己的群 (没有成员数, 老群多是这样) 也有议题, 照样分页签 (#864); 单聊与备忘不分
  if (who.dm || who.memo) return <div className="flex flex-col divide-y divide-border">{slots.map((s) => slot[s])}</div>;
  const open = topics.openCount(channel);
  const tabs = RAIL_TABS.filter((t) => t.value === "topics" || t.slots.some((x) => slots.includes(x)));
  const cur = tabs.find((t) => t.value === tab) ?? tabs[0]!;
  return (
    <div className="flex flex-col">
      <div className="px-4 pt-3">
        <KitSegment label="右栏页签" fill options={tabs.map((t) => ({ value: t.value, label: t.value === "topics" && open ? `${t.label} ${open}` : t.label }))} value={cur.value} onChange={setRailTab} />
      </div>
      {cur.value === "topics" ? <TopicRail channel={channel} /> : <div className="flex flex-col divide-y divide-border">{cur.slots.filter((x) => slots.includes(x)).map((s) => slot[s])}</div>}
    </div>
  );
}
