import { agentAccess, agentLine, AGENT_ME_WHO, AGENT_NOT_JOINED, AGENT_OWNER_WHO, AGENT_QUOTA_LINES, botTrigger, CTX_MENTION_PREFIX, ctxBotMentionable, ctxSourceId, ctxWorkOf, ctxOnlineOf, pollListening, pollTrigger, POINT_AGENTS_GROUP, POINT_AGENTS_LIST, POINT_RAIL_AGENT_MENU, REPLACE_MENU_LABEL, WS_RECONNECT_NO_WS, WS_RECONNECT_PENDING, type ChatAgent, type CtxChatBot, type CtxPollAgent } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { VirtualList } from "@hx/ui/ui/virtual-list";
import { ArrowLeftRight, Copy, Ellipsis, ExternalLink, MessageCircle, Pencil, RefreshCw, Settings2, UserMinus } from "lucide-react";
import { useCallback, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { usePresence, useUser } from "../../app/hooks";
import { agentBus } from "../../core/agent-bus";
import { chats } from "../../core/chats";
import { ctx, useChatBots, useChatPolls } from "../../core/ctx";
import { AgentIcon, KitChevron, KitConfirm, KitLoading, KitQuiet, KitRow, KitRowGroup, useKitMenu, copyText, type KitMenuItem } from "../kit";
import { kitToast } from "../kit/feedback";
import { AgentFaceView } from "./AgentFace";
import { AgentWorkBar, AgentWorkSub, agentWorkBadge, useThreadCards, workOf } from "./AgentWork";
import { BOTS_EMPTY, CTX_OFF_NOTE } from "./agent-kinds";
import { botOnline, onlineBadge, onlineNote } from "./rail-model";
import { useReachPoll } from "./rail-online";
import { AGENT_PAGE, AGENT_ROW_GAP, AGENT_ROW_PX, AGENT_VIEW_PX, agentEntries, agentPage, agentRows, agentsEndLine, type AgentEntry, type AgentHead, type AgentListVariant } from "./agent-list-model";
import { BotManage } from "./info/BotManage";
import { AgentReplace } from "./AgentReplace";
import { canManageAgents, type InfoWho } from "./info/model";
import { keepWords } from "./Mentions";
import { AgentChat } from "./MentionDelivery";
import { useRailQuota } from "./RailQuota";
import { SenderEditDialog } from "./SenderEdit";

// Agent 行菜单的动词 (#773), 右栏与子页同一份
const RAIL_TALK = "和它对话";
const RAIL_MANAGE = "管理";
const RAIL_FACE = "改名与头像";
const RAIL_END = "移出群";
const RAIL_END_VERB = "移出";
// 取消重开 (#1821): 我经网关接进来的 (有网关账号) 才有, 议题开着, 群里待命都行
const RAIL_RECONNECT = "取消并重新接入";
const RAIL_RECONNECT_VERB = "重新接入";
const SEP = "sep";

/** 本群全部 Agent (切点 ui.chat.agents.list 的入参): 定时巡群共享名单, 外接 Agent, 群主才有的管理名单, 外接读取开关。 */
export function useAgentEntries(channel: string): AgentEntry[] {
  const bots = useChatBots(channel);
  const polls = useChatPolls(channel);
  const meta = chats.meta(channel);
  const agents = meta?.agents;
  const off = meta?.ctx === false;
  return useMemo(() => agentEntries(polls, bots, agents, off), [polls, bots, agents, off]);
}

type Open = { bot?: CtxChatBot; poll?: CtxPollAgent; name: string };
type InRoom<T> = T & { channel: string };
// open: 行自己去的地方 (侧栏 Agent 状态行的 打开群 / 打开议题); manage: 调用方另给的管理入口 (群主管定时巡群), 没给时我接入的外接开管理弹层
export type AgentMenuIn = { channel: string; name: string; sid: string; bot?: CtxChatBot; poll?: CtxPollAgent; manage?: () => void; open?: { label: string; go: () => void } };

/** Agent 行菜单 (切点 ui.chat.rail.agent.menu 的 core): 群资料的 Agent 行与侧栏 Agent 状态行同一份条目, 同一套弹窗; node 挂在不会随菜单关掉的地方 */
export function useAgentMenu() {
  const user = useUser();
  const owner = user?.role === "owner";
  const [talking, setTalking] = useState<InRoom<Open> | null>(null);
  const [ending, setEnding] = useState<InRoom<{ bot: CtxChatBot }> | null>(null);
  const [redoing, setRedoing] = useState<InRoom<{ bot: CtxChatBot }> | null>(null);
  const [managing, setManaging] = useState<InRoom<{ bot: CtxChatBot }> | null>(null);
  const [replacing, setReplacing] = useState<InRoom<{ bot: CtxChatBot }> | null>(null);
  const [facing, setFacing] = useState<string | null>(null);
  const talk = (channel: string, o: Open) => setTalking({ ...o, channel });
  const end = (x: InRoom<{ bot: CtxChatBot }>) => ctx.dropBot(x.channel, x.bot.id.slice(CTX_MENTION_PREFIX.length)).catch((e: unknown) => void kitToast.error(e instanceof Error ? e.message : String(e)));
  const redo = (x: InRoom<{ bot: CtxChatBot }>) =>
    ctx
      .reconnectBot(x.channel, x.bot.id.slice(CTX_MENTION_PREFIX.length))
      .then((r) => void (r.workspace ? kitToast.success(`${r.grant.name} ${WS_RECONNECT_PENDING}`) : kitToast.error(`${r.grant.name} ${WS_RECONNECT_NO_WS}${r.workspaceReport?.[0]?.reason ? `: ${r.workspaceReport[0].reason}` : ""}`)))
      .catch((e: unknown) => void kitToast.error(e instanceof Error ? e.message : String(e)));
  const items = (x: AgentMenuIn): KitMenuItem[] => {
    const mine = x.bot && x.bot.issuer.id === user?.id ? x.bot : undefined;
    const manage = x.manage ?? (mine ? () => setManaging({ channel: x.channel, bot: mine }) : undefined);
    const who: Open = { name: x.name, ...(x.bot ? { bot: x.bot } : {}), ...(x.poll ? { poll: x.poll } : {}) };
    return [
      { label: x.open?.label ?? "", icon: ExternalLink, hidden: !x.open, onSelect: () => x.open?.go() },
      { label: RAIL_TALK, icon: MessageCircle, hidden: !x.bot && !x.poll, onSelect: () => talk(x.channel, who) },
      { label: RAIL_MANAGE, icon: Settings2, hidden: !manage, onSelect: () => manage?.() },
      // 无损替换 (#2153): 只给接入人, 接了网关账号的才能换
      { label: REPLACE_MENU_LABEL, icon: ArrowLeftRight, hidden: !mine?.target, onSelect: () => mine && setReplacing({ channel: x.channel, bot: mine }) },
      SEP,
      { label: "复制名字", icon: Copy, onSelect: () => void copyText(x.name, "名字") },
      SEP,
      { label: RAIL_FACE, icon: Pencil, hidden: !owner, onSelect: () => setFacing(x.sid) },
      SEP,
      { label: RAIL_RECONNECT, icon: RefreshCw, hidden: !mine?.target, onSelect: () => mine && setRedoing({ channel: x.channel, bot: mine }) },
      { label: RAIL_END, icon: UserMinus, danger: true, hidden: !mine, onSelect: () => mine && setEnding({ channel: x.channel, bot: mine }) },
    ];
  };
  const node = (
    <>
      {ending && (
        <KitConfirm
          open
          onOpenChange={(v) => !v && setEnding(null)}
          title={`${RAIL_END_VERB} ${ending.bot.name}?`}
          description="会吊销它的令牌: 它马上读不到这个群, 也发不了消息; 要用得重新接入"
          action={RAIL_END_VERB}
          danger
          onConfirm={() => end(ending)}
        />
      )}
      {redoing && (
        <KitConfirm
          open
          onOpenChange={(v) => !v && setRedoing(null)}
          title={`${RAIL_RECONNECT_VERB} ${redoing.bot.name}?`}
          description="收回它现在的令牌, 同一个 Agent 按原群或议题, 原名字带工作区重新接, 接入说明直送它本人; 议题开着, 在跑也照样重开"
          action={RAIL_RECONNECT_VERB}
          onConfirm={() => redo(redoing)}
        />
      )}
      {talking && <AgentChat channel={talking.channel} bot={talking.bot} poll={talking.poll} name={talking.name} onClose={() => setTalking(null)} />}
      {managing && <BotManage channel={managing.channel} bot={managing.bot} onClose={() => setManaging(null)} onReplace={() => setReplacing(managing)} />}
      {replacing && <AgentReplace channel={replacing.channel} bot={replacing.bot} onClose={() => setReplacing(null)} />}
      <SenderEditDialog sid={facing} onClose={() => setFacing(null)} />
    </>
  );
  return { items, talk, node };
}

/**
 * 群里的 Agent 列表 (切点 ui.chat.agents.list, 行是 ui.chat.rail.agents, 菜单是 ui.chat.rail.agent.menu): 右栏 Agent 段与 群里的 Agent 子页是同一个件, 同一种行, 点了处处一样 (list-row 原则 1);
 * 段内固定最大高度的虚拟列表 (HX-UI VirtualList, 只挂视口附近的行), 每页 AGENT_PAGE 个, 滚到底展开下一页, 末尾一行骨架是加载中, 到底写总数。
 * 行尾 工作中 / 在线 · 待命 / 离线 (协议 ctxOnlineOf, 桥接 Agent 按网关连通 #861), 离线原因接在次行; 点一行 = 和它对话 (临时窗口 AgentChat); 右键与悬停 ⋯ 同一份菜单: 和它对话, 管理 (我接入的外接 / 群主的定时巡群), 复制名字, 改名与头像 (主人), 移出群 (我接入的, 二次确认, 吊销令牌)。
 */
export function AgentList({ channel, who, variant }: { channel: string; who: InfoWho; variant: AgentListVariant }) {
  const entries = useAgentEntries(channel);
  const pres = usePresence(channel);
  const user = useUser();
  const me = user?.id;
  const menu = useKitMenu("w-44");
  const am = useAgentMenu();
  const [pages, setPages] = useState(1);
  // 折叠了的分组 (#877, 切点 ui.chat.agents.group): 默认都展开, 组头点一下收起
  const [folded, setFolded] = useState<ReadonlySet<string>>(() => new Set());
  const rows = useMemo(() => agentRows(entries, folded), [entries, folded]);
  const toggle = (key: string) => setFolded((f) => (f.has(key) ? new Set([...f].filter((k) => k !== key)) : new Set([...f, key])));
  const bots = useMemo(() => entries.flatMap((e) => (e.type === "bot" ? [e.bot] : [])), [entries]);
  const quota = useRailQuota(bots, pres);
  useReachPoll(channel, bots);
  const cards = useThreadCards(channel);
  const page = agentPage(rows.length, pages);
  // 数据已在手, 下一页放到下一帧再挂: 这一帧末尾的骨架行就是加载中, 不假装等网络
  const next = useCallback(() => new Promise<void>((done) => requestAnimationFrame(() => (setPages((p) => p + 1), done()))), []);
  const off = chats.meta(channel)?.ctx === false;
  // 子页是整页: 列表跟着页面的滚动容器滚, 不再套一个限高的框 (右栏才限高, 不把群成员挤出首屏)
  const box = useRef<HTMLDivElement | null>(null);
  const [scroller, setScroller] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => setScroller(variant === "page" ? scrollerOf(box.current) : null), [variant, entries.length > 0]);
  const outer = useMemo(() => ({ current: scroller }), [scroller]);
  if (!entries.length)
    return variant === "page" ? (
      <div className="flex flex-col gap-3">
        {!off && <KitQuiet icon={<AgentIcon />}>{BOTS_EMPTY}</KitQuiet>}
        {off && <p className="text-xs text-muted-foreground">{CTX_OFF_NOTE}</p>}
      </div>
    ) : null;
  const now = Date.now();
  const busy = new Set(pres.typing.filter((p) => ctxWorkOf(p, now).state === "working").map((p) => p.id));
  // 在线判定 (#861): 协议 ctxOnlineOf, 桥接 Agent 另看网关连通 reach; 离线的原因接在次行
  const online = (b: CtxChatBot) => botOnline(b, pres, now);
  const manager = canManageAgents(who);
  const more = (list: KitMenuItem[]) => (
    <Button size="icon-xs" variant="ghost" aria-label="更多" className="text-muted-foreground" onClick={menu.openFrom(list)} data-rail-agent-more="">
      <Ellipsis />
    </Button>
  );
  const pollRow = (p: CtxPollAgent, a: ChatAgent | undefined, extra?: string): ReactNode => {
    const talk = () => am.talk(channel, { poll: p, name: p.name });
    const listening = pollListening(p, pres.listening);
    const manage = a && manager ? () => agentBus.emit({ channel, keyId: a.keyId, sourceId: a.sourceId }) : undefined;
    const list = am.items({ channel, name: p.name, sid: p.sourceId, poll: p, ...(manage ? { manage } : {}) });
    // 群主看得到要处理的问题 (未按时运行, 令牌将过期), 放次行第二行 (同旧子页)
    const issue = manage && a ? agentAccess(a, now, listening, channel).issues.find((x) => x.level !== "info") : undefined;
    // 次行 (切点 ui.chat.agents.line): 接入人 · 类型 · 触发方式, 再接组头没写的分组段
    const line = keepWords(agentLine({ who: AGENT_OWNER_WHO, kind: "cloud-poll", trigger: pollTrigger(!!p.taskTitle), more: extra }));
    return (
      <KitRow
        size="sm"
        lines={1}
        title={p.plugin ? `${p.name} · 插件` : p.name}
        sub={issue ? <>{line}<span className={`block ${issue.level === "error" ? "text-sem-danger" : "text-sem-warning"}`}>{issue.title}</span></> : line}
        media={<AgentFaceView face={p.face} name={p.name} size="sm" seed={p.sourceId} />}
        badges={[onlineBadge(ctxOnlineOf({ listening }, now))]}
        onOpen={talk}
        onMenu={menu.open(list)}
        actions={more(list)}
        reveal="swap"
        attrs={{ "data-rail-agent": "poll", "data-point": POINT_RAIL_AGENT_MENU }}
        arrow={false}
      />
    );
  };
  const botRow = (b: CtxChatBot, extra?: string): ReactNode => {
    const talk = () => am.talk(channel, { bot: b, name: b.name });
    const mine = b.issuer.id === me;
    const list = am.items({ channel, name: b.name, sid: ctxSourceId(b.id), bot: b });
    const q = quota(b);
    // 在做的活 (#779, 切点 ui.chat.agent.work): 次行换成 #N · 第 n/m 步, 下面细进度条, 行尾一个标签说状态
    const w = b.joined ? workOf(b, b.id, cards) : null;
    const wb = w ? agentWorkBadge(w, busy.has(b.id) || online(b).state !== "offline") : null;
    return (
      <KitRow
        size="sm"
        lines={1}
        title={b.name}
        sub={w ? <AgentWorkSub w={w} /> : keepWords([agentLine({ who: mine ? AGENT_ME_WHO : b.issuer.name, kind: b.kind, trigger: b.joined ? botTrigger(b) : "", more: extra }), b.joined ? onlineNote(online(b)) : ""].filter(Boolean).join(" · "))}
        facts={q?.slice(0, AGENT_QUOTA_LINES)}
        below={w ? <AgentWorkBar w={w} /> : undefined}
        media={<AgentFaceView face={b.face} name={b.name} size="sm" seed={b.id} />}
        badges={b.joined ? [wb ?? onlineBadge(online(b))] : [{ text: AGENT_NOT_JOINED }]}
        onOpen={talk}
        onMenu={menu.open(list)}
        actions={more(list)}
        reveal="swap"
        attrs={{ "data-rail-agent": b.joined ? (b.mode ?? (ctxBotMentionable(b) ? "joined" : "readonly")) : "pending", "data-point": POINT_RAIL_AGENT_MENU }}
        arrow={false}
      />
    );
  };
  const headRow = (h: AgentHead): ReactNode => (
    <Button variant="ghost" size="sm" className="w-full justify-start gap-1.5 px-2 text-xs font-medium text-muted-foreground" aria-expanded={h.open} onClick={() => toggle(h.key)} data-agents-group={h.open ? "open" : "folded"} data-point={POINT_AGENTS_GROUP}>
      <KitChevron open={h.open} />
      <span className="truncate">{h.label}</span>
    </Button>
  );
  const footer = page.more ? (
    <KitLoading rows={1} label="正在展开更多 Agent" />
  ) : page.paged ? (
    <p className="py-2 text-center text-xs text-muted-foreground" data-agents-end="">
      {agentsEndLine(entries.length)}
    </p>
  ) : undefined;
  return (
    <div ref={box} className="flex flex-col gap-3" data-agents-list={variant} data-point={POINT_AGENTS_LIST} data-agents-shown={page.shown}>
      <KitRowGroup empty={false}>
        <VirtualList
          items={rows.slice(0, page.shown)}
          getKey={(e) => e.key}
          estimateSize={AGENT_ROW_PX}
          gap={AGENT_ROW_GAP}
          overscan={AGENT_PAGE / 4}
          scrollParent={scroller ? outer : "self"}
          style={scroller ? undefined : { maxHeight: AGENT_VIEW_PX[variant] }}
          onEndReached={page.more ? next : undefined}
          footer={footer}
          renderItem={(e) => (e.type === "head" ? headRow(e) : e.type === "poll" ? pollRow(e.poll, e.agent, e.more) : botRow(e.bot, e.more))}
        />
      </KitRowGroup>
      {variant === "page" && off && <p className="text-xs text-muted-foreground">{CTX_OFF_NOTE}</p>}
      {menu.node}
      {am.node}
    </div>
  );
}

/** 最近的会滚动的祖先: 子页列表借它滚动 */
function scrollerOf(el: HTMLElement | null): HTMLElement | null {
  for (let p = el?.parentElement; p; p = p.parentElement) if (/(auto|scroll)/.test(getComputedStyle(p).overflowY)) return p;
  return null;
}
