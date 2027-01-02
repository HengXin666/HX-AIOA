import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { TXT_TO_LATEST, UNREAD_LINE_ID } from "./model";
import { unreadState, type SeenItem, type UnreadGap } from "../../core/unread";
import { aboveLabel, belowLabel, newSince } from "./unread";

type Opts = {
  items: SeenItem[];
  // 打开前的已读 seq; 会话资料还没到时 undefined
  read: number | undefined;
  // 服务端还有更早的页
  more: boolean;
  // 服务端报的页前未读
  gap: UnreadGap | undefined;
  // 已和服务端最新一页对过: 这之后还取不到未读开头就不再自动定位
  synced: boolean;
  // 打开时要定位到别的消息 (深链接), 不停在未读
  skip: boolean;
  // 往前取页, 直到未读开头到本地 (或取完)
  reach: (read: number) => Promise<void>;
  box: RefObject<HTMLDivElement | null>;
  away: boolean;
  measure: () => void;
  toBottom: () => void;
};
type Pill = { label: string; onClick: () => void };

const lineInView = (box: HTMLElement | null): boolean => {
  const line = document.getElementById(UNREAD_LINE_ID);
  if (!box || !line) return false;
  return line.getBoundingClientRect().top >= box.getBoundingClientRect().top - 1;
};

/**
 * 打开会话停在第一条未读 (仿飞书): 分隔线 "以下为新消息", 未读开头不在本地或滚过了头时右上给 "n 条未读";
 * 离开底部时右下给 "n 条新消息" (没有新的就是 "回到最新")。会话按 channel 重新挂载, 所以已读位置只取第一次拿到的。
 */
export function useUnreadJump({ items, read, more, gap, synced, skip, reach, box, away, measure, toBottom }: Opts) {
  const anchor = useRef<number | undefined>(undefined);
  if (anchor.current === undefined && read !== undefined) anchor.current = read;
  const at = anchor.current;
  const st = at === undefined ? undefined : unreadState(items, at, more, gap);
  // 打开时的定位做完了 (停在未读, 或确定停在底部)
  const [landed, setLanded] = useState(false);
  const [reached, setReached] = useState(false);
  const [want, setWant] = useState(false);
  // 最后一次在底部时看到的最新 seq; 停在未读时从已读位置算起
  const seen = useRef<number | undefined>(undefined);
  // 刚跳到分隔线: 这一轮渲染里的 away 还是跳之前的, 别拿它改 seen
  const jumped = useRef(false);
  const top = items[items.length - 1]?.seq ?? 0;

  const scrollToLine = () => {
    const line = document.getElementById(UNREAD_LINE_ID);
    if (!line) return false;
    line.scrollIntoView({ block: "start" });
    // 停在未读时, 下面没看过的都算新消息
    seen.current = anchor.current;
    jumped.current = true;
    measure();
    setReached(true);
    return true;
  };

  // layout 阶段做, 免得先闪一下底部
  useLayoutEffect(() => {
    if (landed || !st) return;
    if (skip) return setLanded(true);
    // 第一页还没到 (没缓存时先只有会话资料): 这时数出来的 0 不作数, 等消息到了再定停在哪, 不然永远停在底部 (#530)
    if (!items.length && !synced) return;
    if (!st.count) return setLanded(true);
    if (!st.first) {
      if (synced) setLanded(true);
      return;
    }
    // 分隔线已在这次渲染里, 同步滚过去, 和 setLanded 同一批, 下一次渲染 away 已是滚后的
    setLanded(true);
    scrollToLine();
  });
  useEffect(() => {
    if (want && st?.first && scrollToLine()) setWant(false);
  });
  useEffect(() => {
    if (jumped.current) jumped.current = false;
    else if (!away && landed) seen.current = top;
    if (!reached && st?.first && lineInView(box.current)) setReached(true);
  });

  const fresh = seen.current === undefined ? 0 : newSince(items, seen.current);
  const below: Pill | undefined = away ? { label: belowLabel(fresh, TXT_TO_LATEST), onClick: toBottom } : undefined;
  const above: Pill | undefined =
    st && st.count > 0 && !reached && !skip && landed
      ? {
          label: aboveLabel(st),
          onClick: () => {
            if (st.first) return void scrollToLine();
            void reach(at!).then(() => setWant(true));
          },
        }
      : undefined;
  return { line: st?.count ? st.first : undefined, above, below };
}
