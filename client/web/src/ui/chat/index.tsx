import { lazy, Suspense, useCallback, useEffect, useState } from "react";
import { setPane, useChats, usePane } from "../../app/hooks";
import { nav } from "../../app/router";
import { chats } from "../../core/chats";
import { agentBus } from "../../core/agent-bus";
import { CHAT_LIST_CSS, STORAGE_CHAT_LIST_W, TXT_PICK_CHAT } from "../../core/constants";
import { ChatList } from "../ChatList";
import { Conversation } from "../Conversation";
import { TwoPane, type PaneResize } from "../kit/Panes";
import type { AreaProps } from "../Shell";
import type { AgentTab } from "./AgentPage";
import { SETTINGS_SEGS } from "../project/routes";
import { parseInfo } from "./info/model";
import { KitQuiet, KitSegment } from "../kit";
import { CHAT_VIEWS, chatViewOf, FEED_TALK, openChatView } from "../../core/feed-expand";
// 群信息页 ("更多", #412 #784) 不懒加载: 右栏已静态引它 (Hero), 懒加载只换来点 "更多" 时详情区整块空着等一帧再整页弹出
import InfoPage from "./info/InfoPage";

const FeedView = lazy(() => import("./feed/FeedView"));
const GroupTodo = lazy(() => import("../todo/GroupTodo"));
const AgentPage = lazy(() => import("./AgentPage").then((m) => ({ default: m.AgentPage })));
const MailView = lazy(() => import("./mail/MailView"));
const TopicView = lazy(() => import("./topic/TopicView").then((m) => ({ default: m.TopicView })));
const InspectorPane = lazy(() => import("../Inspector").then((m) => ({ default: m.InspectorPane })));
const SettingsPane = lazy(() => import("../project/SettingsPane"));
const InspectorSheet = lazy(() => import("../Inspector").then((m) => ({ default: m.InspectorSheet })));

// 会话列表宽: 随窗口夹在 260-320 (飞书 / 企业微信电脑版的列表宽), 可拖到 240-420, 记本机
const LIST_RESIZE: PaneResize = { key: STORAGE_CHAT_LIST_W, css: CHAT_LIST_CSS, min: 240, max: 420 };

// 消息栏: #/chat (列表) · #/chat/<群> (会话; 信息流群是看板, #/chat/<群>/talk 是聊天, #851) · #/chat/<群>/todo (本群待办看板) · #/chat/<群>/topic/<id> (议题内页, #832) · #/chat/<群>/info[/<子页>] (群信息页, #412) · #/chat/_project/<id> 与 #/chat/_ws/<id> (项目 / 工作区设置, #393)
export default function ChatArea({ loc, layout }: AreaProps) {
  const head = loc.path[0] ?? null;
  const settings = head && SETTINGS_SEGS.includes(head) && loc.path[1] ? { seg: head, id: loc.path[1] } : null;
  const channel = settings ? null : head;
  const pane = usePane();
  const [drawer, setDrawer] = useState(false);
  const paneOpen = layout === "wide" ? pane : drawer;
  const togglePane = () => (layout === "wide" ? setPane(!pane) : setDrawer(!drawer));
  useEffect(() => setDrawer(false), [channel, layout]);
  // Agent 设置页 (#185): 头像菜单, 资料卡, 群资料里的 Agent 都打开这一页
  const [agent, setAgent] = useState<{ channel: string; sourceId: string; tab?: AgentTab } | null>(null);
  useEffect(
    () =>
      agentBus.on((o) => {
        const sourceId = o.sourceId ?? chats.meta(o.channel)?.agents?.find((a) => a.keyId === o.keyId)?.sourceId;
        if (sourceId) setAgent({ channel: o.channel, sourceId, ...(o.tab ? { tab: o.tab } : {}) });
      }),
    [],
  );
  const closeAgent = useCallback(() => setAgent(null), []);
  useChatKeys(channel, () => (layout === "wide" ? setPane(false) : setDrawer(false)));

  const snap = useChats();
  // 旧链接 (#201): 群换成数字 id 后, 按旧名打开的会话转到新 id
  const moved = channel && !chats.meta(channel) ? snap.chats.find((c) => c.aliases?.includes(channel))?.channel : undefined;
  useEffect(() => {
    if (moved) nav("chat", moved, ...loc.path.slice(1));
  }, [moved, loc.path]);
  const view = channel ? chats.meta(channel)?.view : undefined;
  if (channel && view === "mail") {
    // 邮件群自带列表与详情; 中屏只放得下两栏, 按手机方式排
    const mail = (
      <Suspense fallback={null}>
        <MailView key={channel} channel={channel} layout={layout === "wide" ? "wide" : "narrow"} />
      </Suspense>
    );
    return <TwoPane layout={layout} showDetail list={<ChatList active={channel} />} detail={mail} resize={LIST_RESIZE} />;
  }
  // 信息流群 (#851): 看板与聊天是同一个会话页的两个视图 (切点 ui.chat.view.switch), 页头, 输入框, 右栏共用
  const chatView = channel ? chatViewOf(view, loc) : null;
  const board = channel && chatView === "feed" && (
    <Suspense fallback={null}>
      <FeedView key={channel} channel={channel} />
    </Suspense>
  );
  const views = channel && chatView && <KitSegment label="视图" options={CHAT_VIEWS} value={chatView} onChange={(v) => openChatView(channel, v)} />;
  const focus = Number(chatView === "chat" && loc.path[1] === FEED_TALK ? loc.path[2] : chatView ? undefined : loc.path[1]) || undefined;
  const todoView = channel && loc.path[1] === "todo" && (
    <Suspense fallback={null}>
      <GroupTodo key={channel} channel={channel} />
    </Suspense>
  );
  // 议题内页 (#832): #/chat/<群>/topic/<id>
  const topicId = channel && loc.path[1] === "topic" ? Number(loc.path[2]) || null : null;
  const topicView = channel && topicId && (
    <Suspense fallback={null}>
      <TopicView key={`${channel}.${topicId}`} channel={channel} id={topicId} />
    </Suspense>
  );
  const info = channel ? parseInfo(loc.path) : null;
  const infoView = info && <InfoPage key={info.channel} channel={info.channel} page={info.page} />;
  const settingsView = settings && (
    <Suspense fallback={null}>
      <SettingsPane key={settings.id} seg={settings.seg} id={settings.id} />
    </Suspense>
  );
  const detail = settingsView ? settingsView : infoView ? infoView : topicView ? topicView : todoView ? todoView : channel ? <Conversation key={channel} channel={channel} focus={focus} narrow={layout === "narrow"} pane={paneOpen} onPane={togglePane} board={board || undefined} views={views || undefined} /> : <KitQuiet>{TXT_PICK_CHAT}</KitQuiet>;
  const aside =
    channel && !info && layout === "wide" && pane ? (
      <Suspense fallback={null}>
        <InspectorPane channel={channel} onClose={() => setPane(false)} />
      </Suspense>
    ) : undefined;
  return (
    <>
      <TwoPane layout={layout} showDetail={Boolean(channel || settings)} list={<ChatList active={channel} />} detail={detail} aside={aside} resize={LIST_RESIZE} />
      <Suspense fallback={null}>
        {agent && <AgentPage key={agent.sourceId} channel={agent.channel} sourceId={agent.sourceId} tab={agent.tab} onClose={closeAgent} />}
        {channel && layout !== "wide" && drawer && <InspectorSheet channel={channel} open={drawer} onClose={() => setDrawer(false)} />}
      </Suspense>
    </>
  );
}

// Alt+↑/↓ 切会话, Esc 关检查栏 (输入框里的 Esc 先给输入框)
function useChatKeys(channel: string | null, closePane: () => void): void {
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
        const list = chats.ordered();
        if (!list.length) return;
        e.preventDefault();
        const i = list.findIndex((c) => c.channel === channel);
        const j = i < 0 ? 0 : (i + (e.key === "ArrowDown" ? 1 : -1) + list.length) % list.length;
        return nav("chat", list[j]!.channel);
      }
      if (e.key === "Escape" && !e.defaultPrevented) closePane();
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, [channel, closePane]);
}
