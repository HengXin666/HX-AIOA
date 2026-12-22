import type { BridgeThread } from "./msg-conv";

// 一条消息 @ 了几个 Agent 时根下的回复 (#877 盲审, 切点 ui.chat.thread.multi): 同 Slack / 飞书 / Discord 的线程, 两端都画成一块 (一条竖线),
// 块内按回复人分小段 (每段的消息带名字头像); 收起时每个 Agent 只露最新一条, 块头写 "2 个 Agent 回复 · 展开前面 1 条", 展开后 "收起"
// 入参 { threads (协议 chatConvs 给这个框锚的各串), open }, 结果 ThreadBlock; core: threadBlock。只 @ 一个时同 convFold (ui.message.card.fold)
export const POINT_THREAD_MULTI = "ui.chat.thread.multi";
const SEP = " · ";

export type ThreadSeg = { agent: string; seqs: number[] };
// key: 开合状态按根记; line: 块头一行 (只 @ 一个且没收起的为空); toggle: 块头能点开合; hidden: 收起的条数
export type ThreadBlock = { key: string; line?: string; toggle: boolean; hidden: number; segs: ThreadSeg[] };

export const threadBlockKey = (root: number): string => `t:${root}`;
export const threadAgentsLine = (n: number): string => `${n} 个 Agent 回复`;

/** 切点 ui.chat.thread.multi 的 core。 */
export function threadBlock(list: readonly BridgeThread[], open: boolean): ThreadBlock {
  const key = threadBlockKey(list[0]?.root ?? 0);
  // 非桥接连发框 (fold: false, #1056) 不收起, 没有开合行
  const more = list.reduce((n, t) => n + (t.fold === false ? 0 : Math.max(0, t.replies.length - 1)), 0);
  const hidden = open ? 0 : more;
  const segs = list.map((t) => ({ agent: t.agent, seqs: open || t.fold === false ? [...t.replies] : t.replies.slice(-1) }));
  const fold = !more ? "" : open ? "收起" : `展开前面 ${hidden} 条`;
  const line = [list.length > 1 ? threadAgentsLine(list.length) : "", fold].filter(Boolean).join(SEP);
  return { key, ...(line ? { line } : {}), toggle: more > 0, hidden, segs };
}
