import { Button } from "@hx/ui/ui/button";
import { Separator } from "@hx/ui/ui/separator";
import { ArrowDown, ArrowUp } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { KitGlow, KitOrbit } from "../kit";
import { CHAT_COLUMN, NEAR_BOTTOM_PX, TXT_NEW_BELOW, UNREAD_LINE_ID } from "./model";

// 工作轨最多画几个头像 (同安卓 RAIL_MAX_FACES)
const RAIL_FACES = 3;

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
    <div className={`h-5 truncate px-5 text-xs text-muted-foreground ${CHAT_COLUMN}`} aria-live="polite">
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

export type ChatAgentRailItem = { id: string; text: string; face: ReactNode };

/** 输入框上方的工作轨 (#712, 同安卓 ChatWorkRail): 一条带框的轨, 正在工作的 Agent 头像套转动光环 (KitOrbit), 后面一行它此刻在做什么 (服务端给的动态, 正文色), 右侧绿点; 没有不画。 */
export function ChatAgentRail({ items }: { items: ChatAgentRailItem[] }) {
  if (!items.length) return null;
  return (
    <div className={`px-3 pb-1 ${CHAT_COLUMN}`} aria-live="polite" data-slot="agent-rail">
      <div className="flex h-10 min-w-0 items-center gap-2.5 rounded-lg border border-sem-border bg-sem-card px-2.5">
        {/* 头像并排留空, 不叠压 (光环要整圈露出); 只有第一个 (最新动态的那个) 转光环 */}
        <span className="flex shrink-0 items-center gap-1.5">
          {items.slice(0, RAIL_FACES).map((x, i) => (
            <KitOrbit key={x.id} running={i === 0}>
              {x.face}
            </KitOrbit>
          ))}
        </span>
        {/* 一行一种颜色: 正文色, 不用多色流光 */}
        <span className="min-w-0 flex-1 truncate text-xs text-sem-text" title={items.map((x) => x.text).join(" · ")}>
          {items.map((x) => x.text).join(" · ")}
        </span>
        <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-sem-success" />
      </div>
    </div>
  );
}
