import type { Envelope } from "@hx-aioa/protocol";

type Message = Exclude<Envelope, { kind: "metric" }>;

// 没打开过的群 (内存里没有线程) 只记最近几条 (#17754): 侧栏收件箱, 需要我, 项目角标按它数。
// 以前只看每群最后一条: @ 我的后面再来一条别的, 提醒就没了; 刷新后读到缓存的线程又出来, 数字跟着刷新跳。
export const TAIL_KEEP = 100;

/** 收进一条: 同 id 替换, 删除墓碑去掉, 按 seq 排, 只留最近 keep 条。 */
export function pushTail(tail: readonly Message[] | undefined, m: Message, keep = TAIL_KEEP): Message[] {
  const rest = (tail ?? []).filter((x) => x.id !== m.id);
  const out = m.deleted?.mode === "delete" ? rest : [...rest, m];
  out.sort((a, b) => a.seq - b.seq);
  return out.length > keep ? out.slice(-keep) : out;
}

/** 数角标用的消息: 有线程用线程; 否则用最近几条, 再并上最后一条 (列表缓存里的, 可能比最近几条新)。 */
export function recentOf(items: readonly Message[] | undefined, tail: readonly Message[] | undefined, last: Message | undefined): readonly Message[] {
  if (items) return items;
  if (!tail?.length) return last ? [last] : [];
  if (!last || tail.some((m) => m.id === last.id)) return tail;
  return last.seq > tail[tail.length - 1]!.seq ? [...tail, last] : tail;
}
