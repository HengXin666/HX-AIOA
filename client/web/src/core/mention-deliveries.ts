import { MENTION_STATUS_BATCH_MAX, mentionPending, type MentionDeliveriesAt, type MentionDelivery, type MentionStatusFrame } from "@hx-aioa/protocol";

// 自己发的 @ 的投递状态缓存 (#1578): 同一页里各条一起问, 一批一次请求; 取过的留着, 滚走再滚回来或切群回来不再问;
// 之后全靠服务端推的 mention_status 帧, 漏帧 (断线重连) 或同一个 Agent 后面的 @ 变了, 还在等的才重取
export type MentionAsk = (channel: string, seqs: number[]) => Promise<MentionDeliveriesAt>;
type Sub = (items: MentionDelivery[]) => void;
type Entry = { channel: string; seq: number; items: MentionDelivery[] | null; stale: boolean; asking: boolean; subs: Set<Sub>; pushed: Map<string, MentionDelivery> };

const KEEP = 500;

export function mentionStore(ask: MentionAsk, defer: (fn: () => void) => void = queueMicrotask) {
  const map = new Map<string, Entry>();
  const queue = new Map<string, Set<number>>();
  let armed = false;
  const keyOf = (channel: string, seq: number) => `${channel}\n${seq}`;
  const entry = (channel: string, seq: number): Entry => {
    const k = keyOf(channel, seq);
    let e = map.get(k);
    if (!e) map.set(k, (e = { channel, seq, items: null, stale: false, asking: false, subs: new Set(), pushed: new Map() }));
    return e;
  };
  const set = (e: Entry, items: MentionDelivery[]) => {
    e.items = items;
    e.stale = false;
    for (const f of e.subs) f(items);
  };
  const want = (e: Entry) => {
    if (e.asking) return;
    e.asking = true;
    const q = queue.get(e.channel) ?? new Set<number>();
    queue.set(e.channel, q.add(e.seq));
    if (!armed) (armed = true), defer(flush);
  };
  const settle = (channel: string, seqs: number[], at: MentionDeliveriesAt["at"] | null) => {
    for (const seq of seqs) {
      const e = entry(channel, seq);
      e.asking = false;
      if (at) set(e, (at[seq] ?? []).map((d) => e.pushed.get(d.id) ?? d));
      else if (!e.items) set(e, []);
      e.pushed.clear();
    }
  };
  function flush() {
    armed = false;
    const all = [...queue];
    queue.clear();
    for (const [channel, q] of all) {
      const seqs = [...q].sort((a, b) => a - b);
      for (let i = 0; i < seqs.length; i += MENTION_STATUS_BATCH_MAX) {
        const part = seqs.slice(i, i + MENTION_STATUS_BATCH_MAX);
        ask(channel, part).then(
          (r) => settle(channel, part, r.at),
          () => settle(channel, part, null),
        );
      }
    }
  }
  // 还在等的: 有人在看就重取, 没人看先记着, 下次露面再取
  const recheck = (e: Entry) => (e.subs.size ? want(e) : (e.stale = true));
  return {
    /** 盯一条: 有缓存直接给, 没有或过期就排进下一批。 */
    watch(channel: string, seq: number, sub: Sub): () => void {
      const e = entry(channel, seq);
      e.subs.add(sub);
      if (e.items && !e.stale) sub(e.items);
      else want(e);
      return () => {
        e.subs.delete(sub);
        if (!e.subs.size && map.size > KEEP && !e.asking) map.delete(keyOf(channel, seq));
      };
    },
    /** 推来的一帧: 这条原地换; 同一个 Agent 更早的 @ 里它还在等, 重取 (送达游标前移, 并成一回合一起落定)。 */
    frame(f: Pick<MentionStatusFrame, "channel" | "seq" | "item">): void {
      const e = map.get(keyOf(f.channel, f.seq));
      if (e?.asking) e.pushed.set(f.item.id, f.item);
      if (e?.items) set(e, e.items.map((d) => (d.id === f.item.id ? f.item : d)));
      for (const o of map.values()) if (o.channel === f.channel && o.seq < f.seq && o.items?.some((d) => d.id === f.item.id && mentionPending(d))) recheck(o);
    },
    /** 断线重连: 漏的帧补不回来, 还在等的重取。 */
    reconnect(): void {
      for (const e of map.values()) if (!e.items || e.items.some(mentionPending)) recheck(e);
    },
  };
}
