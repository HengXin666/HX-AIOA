import { lazy, Suspense, useEffect, useState } from "react";
import { setPane, useChats, usePane } from "../../app/hooks";
import { nav } from "../../app/router";
import { chats } from "../../core/chats";
import { agentBus } from "../../core/agent-bus";
import { TXT_PICK_CHAT } from "../../core/constants";
import { ChatList } from "../ChatList";
import { Conversation } from "../Conversation";
import { EmptyState, TwoPane } from "../kit/Panes";
import type { AreaProps } from "../Shell";

const FeedView = lazy(() => import("./feed/FeedView"));
const GroupTodo = lazy(() => import("../todo/GroupTodo"));
const AgentPage = lazy(() => import("./AgentPage").then((m) => ({ default: m.AgentPage })));
const MailView = lazy(() => import("./mail/MailView"));
const InspectorPane = lazy(() => import("../Inspector").then((m) => ({ default: m.InspectorPane })));
const InspectorSheet = lazy(() => import("../Inspector").then((m) => ({ default: m.InspectorSheet })));

// 消息栏: #/chat (列表) · #/chat/<群> (会话) · #/chat/<群>/todo (本群待办看板)
export default function ChatArea({ loc, layout }: AreaProps) {
  const channel = loc.path[0] ?? null;
  const pane = usePane();
  const [drawer, setDrawer] = useState(false);
  const paneOpen = layout === "wide" ? pane : drawer;
  const togglePane = () => (layout === "wide" ? setPane(!pane) : setDrawer(!drawer));
  useEffect(() => setDrawer(false), [channel, layout]);
  // Agent 设置页 (#185): 头像菜单, 资料卡, 群资料里的 Agent 都打开这一页
  const [agent, setAgent] = useState<{ channel: string; keyId: string } | null>(null);
  useEffect(() => agentBus.on(setAgent), []);
  useChatKeys(channel, () => (layout === "wide" ? setPane(false) : setDrawer(false)));

  useChats();
  const view = channel ? chats.meta(channel)?.view : undefined;
  if (channel && view === "mail") {
    // 邮件群自带列表与详情; 中屏只放得下两栏, 按手机方式排
    const mail = (
      <Suspense fallback={null}>
        <MailView key={channel} channel={channel} layout={layout === "wide" ? "wide" : "narrow"} />
      </Suspense>
    );
    return <TwoPane layout={layout} showDetail list={<ChatList active={channel} />} detail={mail} />;
  }
  const feedView = channel && view === "feed" && (
    <Suspense fallback={null}>
      <FeedView key={channel} channel={channel} narrow={layout === "narrow"} onPane={togglePane} />
    </Suspense>
  );
  const todoView = channel && loc.path[1] === "todo" && (
    <Suspense fallback={null}>
      <GroupTodo key={channel} channel={channel} />
    </Suspense>
  );
  const detail = todoView ? todoView : feedView ? feedView : channel ? <Conversation key={channel} channel={channel} focus={Number(loc.path[1]) || undefined} narrow={layout === "narrow"} pane={paneOpen} onPane={togglePane} /> : <EmptyState>{TXT_PICK_CHAT}</EmptyState>;
  const aside =
    channel && layout === "wide" && pane ? (
      <Suspense fallback={null}>
        <InspectorPane channel={channel} onClose={() => setPane(false)} />
      </Suspense>
    ) : undefined;
  return (
    <>
      <TwoPane layout={layout} showDetail={Boolean(channel)} list={<ChatList active={channel} />} detail={detail} aside={aside} />
      <Suspense fallback={null}>
        {agent && <AgentPage key={agent.keyId} channel={agent.channel} keyId={agent.keyId} onClose={() => setAgent(null)} />}
        {channel && layout !== "wide" && drawer && <InspectorSheet channel={channel} open={drawer} side={layout === "mid" ? "right" : "bottom"} onClose={() => setDrawer(false)} />}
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
