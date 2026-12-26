import { Button } from "@hx/ui/ui/button";
import { Separator } from "@hx/ui/ui/separator";
import { ArrowDown, ArrowUp } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { isEmptyWord, POINT_TURN_LOCATE, POINT_WORK_PILL, PROGRESS_STEP_UNNAMED, TURN_JUMP, type AgentWork } from "@hx-aioa/protocol";
import { Popover, PopoverContent, PopoverTrigger } from "@hx/ui/ui/popover";
import { KitGlow, KitOrbit, KitRow, KitRowGroup } from "../kit";
import { AgentWorkDetail } from "../chat/AgentWork";
import { CHAT_COLUMN, NEAR_BOTTOM_PX, TXT_NEW_BELOW, UNREAD_LINE_ID } from "./model";

// 工作轨最多画几个头像 (同安卓 RAIL_MAX_FACES)
const RAIL_FACES = 3;
const RAIL_WORKING = "工作中";

/**
 * 消息列表的滚动: 新消息到达时只有本来就在底部才跟着滚, 往上翻历史时不打扰; 滚到顶加载更早的一页并保持位置。
 * count 变化 (新消息) 与 tick 变化 (正在逐字的那条变长) 都会触发贴底。away: 离开了底部, 给 "回到最新" 浮条用。
 */
export function useChatScroll(count: number, older?: () => Promise<unknown> | undefined, tick?: unknown) {
  const box = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const [away, setAway] = useState(false);
  // 上一次看到的滚动位置: 程序贴底时一并记下, scroll 事件里比它小才算用户往上滚
  const lastTop = useRef(0);
  const pin = (el: HTMLElement) => {
    el.scrollTop = el.scrollHeight;
    lastTop.current = el.scrollTop;
  };
  useLayoutEffect(() => {
    const el = box.current;
    if (el && stick.current) pin(el);
  }, [count, tick]);
  // 图片晚到, 输入框变高: 内容或滚动区尺寸变了也贴底 (只在本来就在底部时); 滚动区可能晚于本钩子挂上 (云 Agent 先给空态)
  const watched = useRef<{ el: HTMLElement; ro: ResizeObserver } | null>(null);
  useEffect(() => {
    const el = box.current;
    if (!el || watched.current?.el === el) return;
    watched.current?.ro.disconnect();
    const ro = new ResizeObserver(() => {
      if (stick.current) pin(el);
    });
    ro.observe(el);
    for (const c of el.children) ro.observe(c);
    watched.current = { el, ro };
  });
  // 卸载时清掉记录: 开发模式 StrictMode 会先卸再装, 不清的话重装时以为还在监听, 图片晚到就不贴底了
  useEffect(
    () => () => {
      watched.current?.ro.disconnect();
      watched.current = null;
    },
    [],
  );
  // 程序滚动后也要调: 内容没超出一屏时不会有 scroll 事件
  const measure = useCallback(() => {
    const el = box.current;
    if (!el) return;
    // 只有往上滚才算离开底部: scroll 事件晚到一帧, 期间内容先缩 (本地图片换成真消息) 再被图片撑高, 不能因此误判成离开
    const up = el.scrollTop < lastTop.current;
    lastTop.current = el.scrollTop;
    stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_BOTTOM_PX || (stick.current && !up);
    setAway(!stick.current);
  }, []);
  const toBottom = useCallback(() => {
    const el = box.current;
    if (!el) return;
    stick.current = true;
    setAway(false);
    pin(el);
  }, []);
  // 内容不满一屏时没有滚动条, 也就没有 scroll 事件, 滚到顶取更早的那条路走不到 (#16995): 每次画完看一眼, 不满就接着取, 直到满屏或到头;
  // 同一个条数只取一次, 取回来没多出能显示的就停, 不会空转
  const filled = useRef(-1);
  useEffect(() => {
    const el = box.current;
    if (!el || filled.current === count || el.scrollHeight > el.clientHeight) return;
    if (older?.()) filled.current = count;
  });
  const onScroll = () => {
    const el = box.current;
    if (!el) return;
    measure();
    if (el.scrollTop !== 0) return;
    const h = el.scrollHeight;
    void older?.()?.then(() => requestAnimationFrame(() => (el.scrollTop = el.scrollHeight - h)));
  };
  return { box, stick, onScroll, away, measure, toBottom };
}

// 退出议题回到进去前的位置 (#1088, 同安卓 ChatRoomState.list): 群流会话按群重新挂载, 离开时记下看得见的消息各离滚动区顶多远;
// 中间去的是同一个群的议题内页, 回来才按它摆回去, 别的路径 (换群, 从列表重新进) 照旧停在未读或底部

// 看得见的消息 (seq, 上沿离滚动区顶的距离), 从上往下; 第一条回来时被收进框没画出来, 就用下一条
export type Seen = readonly (readonly [number, number])[];
type Left = { channel: string; seen: Seen; topic: boolean };

const MSG_ID = /^m-(\d+)$/;
let left: Left | null = null;

const seenIn = (box: HTMLElement): Seen => {
  const top = box.getBoundingClientRect().top;
  const bottom = top + box.clientHeight;
  const out: [number, number][] = [];
  for (const el of box.querySelectorAll<HTMLElement>("[id^='m-']")) {
    const seq = Number(MSG_ID.exec(el.id)?.[1]);
    const r = el.getBoundingClientRect();
    if (seq && r.bottom > top && r.top < bottom) out.push([seq, r.top - top]);
  }
  return out;
};

/** 群流会话卸载时调: 记下这个群停在哪。 */
export function leaveStream(channel: string, box: HTMLElement | null): void {
  const seen = box ? seenIn(box) : [];
  left = seen.length ? { channel, seen, topic: false } : null;
}

/** 议题内页挂载时调: 是从这个群的群流进来的, 退出时要回原处。 */
export function enterTopic(channel: string): void {
  if (left?.channel === channel) left.topic = true;
}

/** 群流会话渲染时看: 刚从这个群的议题出来就给出离开时的位置, 否则 null (不改状态, 摆回去后 dropSpot)。 */
export function peekSpot(channel: string): Seen | null {
  return left?.topic && left.channel === channel ? left.seen : null;
}

export function dropSpot(): void {
  left = null;
}

// 摆回去后内容还会长 (头像, 卡片, 字体晚到): 这段时间内跟着重摆, 用户自己动了滚轮或手指就停
const HOLD_MS = 1500;
const USER_INPUT = ["wheel", "touchstart", "keydown", "pointerdown"] as const;

/** 摆回离开时的位置, 并在内容晚到撑高的一小段时间里逐帧保持; 返回停止保持的函数。 */
export function holdSpot(box: HTMLElement, seen: Seen): () => void {
  const end = performance.now() + HOLD_MS;
  let frame = 0;
  const tick = () => {
    restoreSpot(box, seen);
    frame = performance.now() < end ? requestAnimationFrame(tick) : 0;
  };
  const stop = () => {
    cancelAnimationFrame(frame);
    for (const e of USER_INPUT) box.removeEventListener(e, stop);
  };
  tick();
  for (const e of USER_INPUT) box.addEventListener(e, stop, { passive: true });
  return stop;
}

// 把记下的那条摆回离开时的高度; 一条都没画出来时返回 false
function restoreSpot(box: HTMLElement, seen: Seen): boolean {
  const top = box.getBoundingClientRect().top;
  for (const [seq, offset] of seen) {
    const el = document.getElementById(`m-${seq}`);
    if (!el || !box.contains(el)) continue;
    box.scrollTop += el.getBoundingClientRect().top - top - offset;
    return true;
  }
  return false;
}

/** 消息列表的滚动区与居中的列; lead 放在列外 (加载中之类的提示), float 是浮在列表上的条 (JumpPill)。群聊与云 Agent 对话共用。 */
export function ChatScroll({ box, onScroll, lead, float, children }: { box: RefObject<HTMLDivElement | null>; onScroll: () => void; lead?: ReactNode; float?: ReactNode; children: ReactNode }) {
  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div ref={box} onScroll={onScroll} className="min-h-0 flex-1 overflow-y-auto px-5 py-3">
        {lead}
        <div className={`flex flex-col ${CHAT_COLUMN}`}>{children}</div>
      </div>
      {float}
    </div>
  );
}

/** 浮在列表右上 (跳到第一条未读) 或右下 (n 条新消息 / 回到最新) 的一颗按钮。 */
export function JumpPill({ up, label, onClick }: { up?: boolean; label: string; onClick: () => void }) {
  return (
    <Button size="sm" variant="secondary" className={`absolute right-6 rounded-full shadow-md ${up ? "top-3" : "bottom-3"}`} onClick={onClick} data-jump={up ? "unread" : "latest"}>
      {up ? <ArrowUp /> : <ArrowDown />}
      {label}
    </Button>
  );
}

/** 打开会话时第一条未读前的分隔线。 */
export function UnreadLine() {
  return (
    <div id={UNREAD_LINE_ID} className="my-2 flex scroll-mt-3 items-center gap-3 text-xs text-primary">
      <Separator className="flex-1" />
      {TXT_NEW_BELOW}
      <Separator className="flex-1" />
    </div>
  );
}

/** 列表下方那一行: 群聊里 "某某 正在输入", 云 Agent 里忙闲与实时动态; live = Agent 正在工作, 文字常驻流光 (KitGlow, 与安卓气泡里的 "思考中" 同件)。 */
export function ChatStatusLine({ children, live }: { children?: ReactNode; live?: boolean }) {
  return (
    <div className={`h-5 shrink-0 truncate px-5 text-xs text-muted-foreground ${CHAT_COLUMN}`} aria-live="polite">
      {live ? (
        <KitGlow trigger="always" look="ink" className="w-fit max-w-full truncate">
          {children}
        </KitGlow>
      ) : (
        children
      )}
    </div>
  );
}

// work: 它在本群做的活 (切点 ui.chat.agent.work, #779); running: 头像光环转不转 (在线状态里在干活, 或卡在做)
// where: 在哪个群 (侧栏全局入口跨群列, 写在名字后); onLocate: 跳到它在本群最近的回合 (#1859, 切点 ui.chat.turn.locate)
export type ChatAgentRailItem = { id: string; name: string; text: string; face: ReactNode; work?: AgentWork | null; running?: boolean; where?: string; onOpen?: () => void; onLocate?: () => void };

/** 没有进度的行写此刻动态; 只有空词 (工作中, 上游已开始) 时明说没上报步骤名 (#879), 不原样摆空词。 */
const railSub = (x: ChatAgentRailItem): string => {
  const live = x.text.startsWith(x.name) ? x.text.slice(x.name.length).replace(/^[:：\s]+/, "") : x.text;
  return isEmptyWord(live) ? PROGRESS_STEP_UNNAMED : live;
};

/** 工作中弹层的行 (#1064): 输入框左上胶囊与侧栏左下全局入口共用; 有进度卡的多出 issue, 进度条, 检查点与 PR, 点一行开和它的窗口。 */
export function AgentRailList({ items, onPicked }: { items: ChatAgentRailItem[]; onPicked: () => void }) {
  return (
    <KitRowGroup empty={false}>
      {items.map((x) => (
        <KitRow
          key={`${x.where ?? ""}:${x.id}`}
          size="sm"
          lines={2}
          title={x.where ? `${x.name} · ${x.where}` : x.name}
          sub={x.work ? undefined : railSub(x)}
          badges={x.work ? [{ text: x.work.state.label, tone: x.work.state.tone, live: x.work.state.key === "working" }] : undefined}
          below={x.work ? <AgentWorkDetail w={x.work} /> : undefined}
          media={<KitOrbit running={x.running ?? true}>{x.face}</KitOrbit>}
          onOpen={x.onOpen ? () => (onPicked(), x.onOpen!()) : undefined}
        />
      ))}
    </KitRowGroup>
  );
}

/**
 * 输入框左上角的工作中胶囊 (#773, 取代 #712 的整条轨, 同安卓 ChatWorkRail 跟进): 每个在工作的 Agent 头像都套转动光环 (KitOrbit),
 * 后写 "名字 工作中" 或 "N 个 Agent 工作中"; 点开弹层逐个列出它此刻在做什么, 有进度卡的多出 issue, 第几步进度条, 最近检查点与 PR (#779), 点一行打开和它的窗口看进展与回复。没有不画。切点 ui.chat.work.pill 的 core。
 */
export function ChatAgentRail({ items }: { items: ChatAgentRailItem[] }) {
  const [open, setOpen] = useState(false);
  if (!items.length) return null;
  const label = items.length === 1 ? `${items[0]!.name} ${RAIL_WORKING}` : `${items.length} 个 Agent ${RAIL_WORKING}`;
  // 胶囊旁的 跳到它的消息: 取在干活的那个, 没有取第一个有回合的
  const jumpTo = items.find((x) => x.onLocate && x.running !== false) ?? items.find((x) => x.onLocate);
  return (
    <div className={`flex items-center gap-1 px-3 pb-1.5 ${CHAT_COLUMN}`} aria-live="polite" data-slot="agent-rail" data-point={POINT_WORK_PILL}>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button variant="outline" size="sm" className="h-10 max-w-full gap-2.5 rounded-full pr-4 pl-2" data-agent-rail-pill="">
            <span className="flex shrink-0 items-center gap-3">
              {items.slice(0, RAIL_FACES).map((x) => (
                <KitOrbit key={x.id} running={x.running ?? true}>
                  {x.face}
                </KitOrbit>
              ))}
            </span>
            {items.length > RAIL_FACES && <span className="text-xs text-muted-foreground tabular-nums">+{items.length - RAIL_FACES}</span>}
            <span className="min-w-0 truncate text-xs">{label}</span>
          </Button>
        </PopoverTrigger>
        <PopoverContent align="start" side="top" className="w-96 p-1" data-agent-rail-pop="">
          <AgentRailList items={items} onPicked={() => setOpen(false)} />
        </PopoverContent>
      </Popover>
      {jumpTo && (
        <Button variant="ghost" size="sm" className="h-10 shrink-0 gap-1.5 rounded-full text-xs" onClick={jumpTo.onLocate} data-slot="turn-locate" data-point={POINT_TURN_LOCATE}>
          {items.length > 1 ? `${jumpTo.name} · ${TURN_JUMP}` : TURN_JUMP}
          <ArrowDown />
        </Button>
      )}
    </div>
  );
}
