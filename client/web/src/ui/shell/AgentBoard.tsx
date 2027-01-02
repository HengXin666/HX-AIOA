import { AGENT_BOARD_EMPTY, AGENT_BOARD_GROUPS, AGENT_BOARD_GROUP_LABEL, AGENT_BOARD_TITLE, POINT_AGENT_BOARD, POINT_RAIL_AGENT_MENU, POINT_WORK_GLOBAL, agentBoard, agentBoardSummary, type AgentBoard, type AgentBoardGroup, type AgentBoardRow, type AgentBoardState } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@hx/ui/ui/collapsible";
import { Popover, PopoverContent, PopoverTrigger } from "@hx/ui/ui/popover";
import { SidebarMenu, SidebarMenuButton, SidebarMenuItem } from "@hx/ui/ui/sidebar";
import { Ellipsis, UsersRound } from "lucide-react";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { useChats, useUser } from "../../app/hooks";
import { agentBus } from "../../core/agent-bus";
import { link, nav } from "../../app/router";
import { chats, titleOf } from "../../core/chats";
import { ctx, useCtxSnap } from "../../core/ctx";
import { presence } from "../../core/presence";
import { topics, useTopics } from "../../core/topics";
import { AgentFace, AgentFaceView } from "../chat/AgentFace";
import { useAgentMenu } from "../chat/AgentList";
import { ago } from "../chat/agent-status";
import { topicHref } from "../chat/topic/parts";
import { KitBlock, KitChevron, KitOrbit, KitQuiet, KitRow, KitRowGroup, useKitMenu, type KitMenuItem, type KitTone } from "../kit";
import { FOLDABLE, agentBoardFold } from "./agent-board-fold";
import { hxRegion } from "../../core/constants";

// 侧栏左下角的 Agent 状态 (#1490, 切点 ui.shell.work.global 的 core, 数据走 ui.shell.agent.board 的 core agentBoard):
// 常驻一行, 头像 + "2 工作中 · 1 异常"; 点开按 工作中 / 异常 / 待命 / 空闲 分段, 每行带群, 议题, 此刻在做什么或原因, 最后活动; 点一行进群或议题
// 状态全靠 WS presence 推送与 due / until 本地翻; 我接入的令牌只在弹层打开时读一次 (有缓存), 不轮询
const TONE: Record<AgentBoardState, KitTone> = { working: "success", failed: "danger", timeout: "warning", standby: "primary", idle: "muted" };
const FACES = 2;
const AGENT_BOARD_BLOCK = "群里的 Agent";
const OPEN_TOPIC = "打开议题";
const OPEN_CHAT = "打开群";
const OPEN_TOKENS = "打开外接令牌";

export function useAgentBoard(): AgentBoard {
  const rooms = useSyncExternalStore((fn) => presence.changed.on(fn), presence.rooms);
  const { grants } = useCtxSnap();
  // 到截止翻超时由 presence 的本地定时器重画, now 跟着它变
  return useMemo(() => agentBoard({ rooms, grants: grants ?? [], now: Date.now() }), [rooms, grants]);
}

function where(r: AgentBoardRow): string {
  const meta = r.channel ? chats.meta(r.channel) : undefined;
  const topic = r.topic !== undefined ? topics.find(r.topic) : undefined;
  return [meta ? titleOf(meta) : "", r.topic !== undefined ? `议题 #${r.topic}${topic ? ` ${topic.title}` : ""}` : ""].filter(Boolean).join(" · ");
}

function Face({ r }: { r: AgentBoardRow }) {
  return r.channel ? <AgentFace channel={r.channel} sourceId={r.id} name={r.name} size="sm" /> : <AgentFaceView face={undefined} name={r.name} size="sm" seed={r.id} />;
}

const hrefOf = (r: AgentBoardRow): string | undefined => (r.channel ? (r.topic !== undefined ? topicHref(r.channel, r.topic) : link("chat", r.channel)) : undefined);

// 行菜单 (#1507): 右键与行尾 ⋯ 同一份, 条目是群资料 Agent 行那一份 (切点 ui.chat.rail.agent.menu) 加 打开群 / 议题; 弹窗挂在弹层外, 选了一项先收起弹层
export function useBoardMenu(done: () => void) {
  const kit = useKitMenu("w-44");
  const am = useAgentMenu();
  const owner = useUser()?.role === "owner";
  const items = (r: AgentBoardRow): KitMenuItem[] => {
    const href = hrefOf(r);
    const ch = r.channel;
    const open = href ? { label: r.topic !== undefined ? OPEN_TOPIC : OPEN_CHAT, go: () => void (location.hash = href) } : { label: OPEN_TOKENS, go: () => nav("me", "ctx") };
    const bot = ch ? ctx.chatBots(ch)?.find((b) => b.id === r.id) : undefined;
    const poll = ch ? ctx.chatPolls(ch)?.find((p) => p.sourceId === r.id) : undefined;
    const a = ch && poll && owner ? chats.meta(ch)?.agents?.find((x) => x.sourceId === poll.sourceId) : undefined;
    const manage = ch && a ? () => agentBus.emit({ channel: ch, keyId: a.keyId, sourceId: a.sourceId }) : undefined;
    const list = am.items({ channel: ch ?? "", name: r.name, sid: r.id, open, ...(bot ? { bot } : {}), ...(poll ? { poll } : {}), ...(manage ? { manage } : {}) });
    return list.map((it) => (typeof it === "object" && "onSelect" in it ? { ...it, onSelect: () => (done(), it.onSelect()) } : it));
  };
  return {
    kit,
    items,
    node: (
      <>
        {kit.node}
        {am.node}
      </>
    ),
  };
}
type BoardMenu = ReturnType<typeof useBoardMenu>;

/** 弹层打开时把行里出现的群的 Agent 名单各读一次 (有缓存), 菜单一打开就有 和它对话 / 管理 / 移出; 不轮询 */
function useRoomsWarm(board: AgentBoard): void {
  const key = [...new Set(board.rows.flatMap((r) => (r.channel ? [r.channel] : [])))].join(",");
  useEffect(() => {
    for (const ch of key ? key.split(",") : []) ctx.chatBots(ch);
  }, [key]);
}

function BoardRow({ r, done, menu }: { r: AgentBoardRow; done: () => void; menu: BoardMenu }) {
  const href = hrefOf(r);
  const list = () => menu.items(r);
  return (
    <KitRow
      size="sm"
      lines={2}
      title={r.name}
      sub={[where(r), r.text ?? ""].filter(Boolean).join(" · ") || undefined}
      badges={[{ text: r.label, tone: TONE[r.state], ...(r.state === "working" ? { live: true } : {}) }]}
      value={r.at ? ago(r.at) : undefined}
      media={
        <KitOrbit running={r.state === "working"}>
          <Face r={r} />
        </KitOrbit>
      }
      attrs={{ "data-agent-state": r.state, "data-point": POINT_RAIL_AGENT_MENU }}
      onMenu={menu.kit.open(list)}
      actions={
        <Button size="icon-xs" variant="ghost" aria-label="更多" className="text-muted-foreground" onClick={menu.kit.openFrom(list)} data-agent-board-more="">
          <Ellipsis />
        </Button>
      }
      reveal="swap"
      {...(href ? { href, onOpen: done } : {})}
    />
  );
}

const GROUP_HEAD = "px-2 pt-2 pb-1 text-xs text-muted-foreground";

function GroupRows({ board, g, done, menu }: { board: AgentBoard; g: AgentBoardGroup; done: () => void; menu: BoardMenu }) {
  return (
    <KitRowGroup empty={false}>
      {board.rows
        .filter((r) => r.group === g)
        .map((r) => (
          <BoardRow key={`${r.channel ?? ""}:${r.id}`} r={r} done={done} menu={menu} />
        ))}
    </KitRowGroup>
  );
}

/** 能收起的分段 (#1503, 目前只有空闲): 组头带箭头, 收起时只剩 "空闲 · N"; 状态存本机, 刷新后照旧。 */
function FoldGroup({ board, g, done, menu }: { board: AgentBoard; g: AgentBoardGroup; done: () => void; menu: BoardMenu }) {
  const folded = useSyncExternalStore(agentBoardFold.on, agentBoardFold.get);
  const open = !folded.has(g);
  return (
    <Collapsible open={open} onOpenChange={() => agentBoardFold.toggle(g)} asChild>
      <section data-agent-group={g} data-agent-group-open={open ? "" : undefined}>
        <CollapsibleTrigger className={`flex w-full items-center gap-1 rounded-md text-left hover:text-foreground ${GROUP_HEAD}`} aria-label={`${open ? "收起" : "展开"}${AGENT_BOARD_GROUP_LABEL[g]}, ${board.count[g]} 个`}>
          <span className="tabular-nums">
            {AGENT_BOARD_GROUP_LABEL[g]} · {board.count[g]}
          </span>
          <KitChevron open={open} />
        </CollapsibleTrigger>
        <CollapsibleContent>
          <GroupRows board={board} g={g} done={done} menu={menu} />
        </CollapsibleContent>
      </section>
    </Collapsible>
  );
}

// 进行中弹层 (#2549) 里不在动的两段 (待命, 空闲) 合成一行, 默认收起: 进行中只管在动的事, 它们属于成员目录
const QUIET_GROUPS: readonly AgentBoardGroup[] = ["standby", "idle"];
export const OTHER_AGENTS = "其他 Agent";

/** 待命 + 空闲合成 "其他 Agent · N ▸", 默认收起 (每次打开弹层都收起, 不存本机); 展开后仍按两段分开列。 */
function QuietGroups({ board, done, menu }: { board: AgentBoard; done: () => void; menu: BoardMenu }) {
  const [open, setOpen] = useState(false);
  const n = QUIET_GROUPS.reduce((s, g) => s + board.count[g], 0);
  if (!n) return null;
  return (
    <Collapsible open={open} onOpenChange={setOpen} asChild>
      <section data-agent-group="others" data-agent-group-open={open ? "" : undefined}>
        <CollapsibleTrigger className={`flex w-full items-center gap-1 rounded-md text-left hover:text-foreground ${GROUP_HEAD}`} aria-label={`${open ? "收起" : "展开"}${OTHER_AGENTS}, ${n} 个`}>
          <span className="tabular-nums">
            {OTHER_AGENTS} · {n}
          </span>
          <KitChevron open={open} />
        </CollapsibleTrigger>
        <CollapsibleContent>
          {QUIET_GROUPS.filter((g) => board.count[g] > 0).map((g) => (
            <section key={g} data-agent-group={g}>
              <p className={GROUP_HEAD}>
                {AGENT_BOARD_GROUP_LABEL[g]} · {board.count[g]}
              </p>
              <GroupRows board={board} g={g} done={done} menu={menu} />
            </section>
          ))}
        </CollapsibleContent>
      </section>
    </Collapsible>
  );
}

/** 按 工作中 / 异常 / 待命 / 空闲 分段列出; 侧栏弹层与 任务看板整页共用。 moving: 进行中弹层用, 只展开 工作中 / 异常, 待命与空闲合成 其他 Agent 默认收起 (#2549)。 */
export function AgentBoardList({ board, done, menu, moving }: { board: AgentBoard; done?: () => void; menu: BoardMenu; moving?: boolean }) {
  useChats();
  useTopics();
  useRoomsWarm(board);
  if (!board.rows.length)
    return (
      <KitQuiet icon={<UsersRound />} hint="群里 @ 的 Agent 开工, 出错或在线待命时会出现在这里; 你接入的 Agent 没在干活时列为空闲">
        {AGENT_BOARD_EMPTY}
      </KitQuiet>
    );
  const close = done ?? (() => undefined);
  if (moving)
    return (
      <>
        {AGENT_BOARD_GROUPS.filter((g) => !QUIET_GROUPS.includes(g) && board.count[g] > 0).map((g) => (
          <section key={g} data-agent-group={g}>
            <p className={GROUP_HEAD}>
              {AGENT_BOARD_GROUP_LABEL[g]} · {board.count[g]}
            </p>
            <GroupRows board={board} g={g} done={close} menu={menu} />
          </section>
        ))}
        <QuietGroups board={board} done={close} menu={menu} />
      </>
    );
  return AGENT_BOARD_GROUPS.filter((g) => board.count[g] > 0).map((g) =>
    FOLDABLE.has(g) ? (
      <FoldGroup key={g} board={board} g={g} done={close} menu={menu} />
    ) : (
      <section key={g} data-agent-group={g}>
        <p className={GROUP_HEAD}>
          {AGENT_BOARD_GROUP_LABEL[g]} · {board.count[g]}
        </p>
        <GroupRows board={board} g={g} done={close} menu={menu} />
      </section>
    ),
  );
}

/** 我接入的令牌 (空闲那段的来源): 打开时读一次, 之后用缓存。 */
export function useGrantsWhen(on: boolean): void {
  const { grants } = useCtxSnap();
  useEffect(() => {
    if (on && grants === null) void ctx.loadGrants().catch(() => undefined);
  }, [on, grants]);
}

/** 任务看板整页上的 "群里的 Agent" (#1490): 经网关桥接与读写模式的 Agent 也在这里, 不再空白。 */
export function AgentBoardBlock() {
  const board = useAgentBoard();
  const menu = useBoardMenu(() => undefined);
  useGrantsWhen(true);
  return (
    <div className="contents" data-point={POINT_AGENT_BOARD}>
      <KitBlock title={AGENT_BOARD_BLOCK} icon={<UsersRound />} count={board.rows.length} hint={agentBoardSummary(board.count)}>
        <AgentBoardList board={board} menu={menu} />
      </KitBlock>
      {menu.node}
    </div>
  );
}

export function AgentBoardItem() {
  const board = useAgentBoard();
  const [open, setOpen] = useState(false);
  const menu = useBoardMenu(() => setOpen(false));
  useGrantsWhen(open);
  const label = board.rows.length ? agentBoardSummary(board.count) : AGENT_BOARD_TITLE;
  const faces = board.rows.filter((r) => r.state === "working").slice(0, FACES);
  return (
    <SidebarMenu data-point={POINT_WORK_GLOBAL}>
      <SidebarMenuItem>
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger asChild>
            <SidebarMenuButton tooltip={label} aria-label={`${AGENT_BOARD_TITLE}: ${label}`} className="h-10 gap-2.5 pl-2.5" data-agent-work="">
              <span className="flex shrink-0 items-center gap-2.5">
                {faces.length ? (
                  faces.map((r) => (
                    <KitOrbit key={`${r.channel}:${r.id}`} running>
                      <Face r={r} />
                    </KitOrbit>
                  ))
                ) : (
                  <UsersRound className="size-4 text-muted-foreground" />
                )}
              </span>
              <span className="min-w-0 truncate text-xs group-data-[collapsible=icon]:hidden">{label}</span>
            </SidebarMenuButton>
          </PopoverTrigger>
          <PopoverContent side="right" align="end" sideOffset={12} className="max-h-[70vh] w-96 overflow-y-auto p-2" data-agent-work-pop="" data-point-board={POINT_AGENT_BOARD} {...hxRegion("popover")} onInteractOutside={(e) => menu.kit.shown && e.preventDefault()}>
            <AgentBoardList board={board} done={() => setOpen(false)} menu={menu} />
          </PopoverContent>
        </Popover>
        {menu.node}
      </SidebarMenuItem>
    </SidebarMenu>
  );
}
