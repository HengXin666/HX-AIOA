import { bareMessageId } from "@hx-aioa/protocol";
import type { CloudMessage, CloudMessagePage } from "@hx-aioa/protocol";
import { useRef, useState } from "react";

// 往上翻历史: 最新一页由对话页定时重取, 更早的页单独存在这里, 显示时拼在最新一页前面 (按 id 去重)。
// 游标是上游给的 nextBefore; 还没翻过时跟着最新一页走, 翻过以后以最早那页为准。上游不给 hasMore (旧云端) 就不翻
// latest 记上一次的最新一页: 翻过以后又来了新消息, 被挤出最新一页的那几条并进 items, 不会在中间断档
export type Older = { items: CloudMessage[]; next: string | null; more?: boolean; latest?: CloudMessage[] };
export const NO_OLDER: Older = { items: [], next: null };

/** 最新一页到了: 没翻过就换游标; 翻过的游标不动, 只接住被挤出最新一页的 */
export function seenLatest(o: Older, page: CloudMessagePage): Older {
  if (!o.items.length) {
    // 没翻过也接住被挤出最新一页的 (早于这一页最早一条), 不然新消息一多, 顶上的就没了
    const from = Math.min(...page.messages.map((m) => m.createdAt));
    const ids = new Set(page.messages.map((m) => m.id));
    const out = (o.latest ?? []).filter((m) => !ids.has(m.id) && m.createdAt < from);
    return { items: out, next: page.nextBefore ?? null, ...(page.hasMore !== undefined ? { more: page.hasMore } : {}), latest: page.messages };
  }
  const now = new Set(page.messages.map((m) => m.id));
  const have = new Set(o.items.map((m) => m.id));
  const out = (o.latest ?? []).filter((m) => !now.has(m.id) && !have.has(m.id));
  return { ...o, items: out.length ? [...o.items, ...out] : o.items, latest: page.messages };
}

/** 更早的一页接到最前面; 已有的 id 不重复 */
export function addOlder(o: Older, page: CloudMessagePage): Older {
  const have = new Set(o.items.map((m) => m.id));
  const fresh = page.messages.filter((m) => !have.has(m.id));
  return { ...o, items: [...fresh, ...o.items], next: page.nextBefore ?? null, more: Boolean(page.hasMore) };
}

/** 显示用: 更早的页 (去掉最新一页里已有的) + 最新一页 */
export function withOlder(older: CloudMessage[], latest: CloudMessage[]): CloudMessage[] {
  if (!older.length) return latest;
  const ids = new Set(latest.map((m) => m.id));
  return [...older.filter((m) => !ids.has(m.id)), ...latest];
}

/** 对话页用: key 换了 (换会话) 由调用方 reset; fetch 取 before 那一页 */
export function useOlder(key: string) {
  const [older, setOlder] = useState<Older>(NO_OLDER);
  const ref = useRef(older);
  ref.current = older;
  const busy = useRef(false);
  const keyRef = useRef(key);
  keyRef.current = key;
  const more = (fetch: (before: string) => Promise<CloudMessagePage>): Promise<void> | undefined => {
    const o = ref.current;
    if (busy.current || !o.more || !o.next) return undefined;
    busy.current = true;
    const at = key;
    return fetch(o.next)
      .then((page) => {
        if (keyRef.current === at) setOlder((cur) => addOlder(cur, page));
      })
      .catch(() => undefined)
      .finally(() => (busy.current = false));
  };
  return {
    older,
    more,
    seen: (page: CloudMessagePage) => setOlder((cur) => seenLatest(cur, page)),
    reset: () => setOlder(NO_OLDER),
  };
}

const bare = bareMessageId;
/** 重取的最新一页可能落后于已显示的 (上游还没落库): 比这一页最新一条还新, 这一页里又没有的 (按 id 或同一条回复的正文) 留着, 不让已显示的消息缩回去 */
export function keepShown(prev: CloudMessage[] | null, page: CloudMessage[]): CloudMessage[] {
  if (!prev?.length || !page.length) return page.length ? page : (prev ?? []);
  const top = Math.max(...page.map((m) => m.createdAt));
  const ids = new Set(page.map((m) => bare(m.id)));
  const texts = new Set(page.filter((m) => m.role !== "user").map((m) => m.text.trim()));
  const kept = prev.filter((m) => m.createdAt > top && !ids.has(bare(m.id)) && (m.role === "user" || !texts.has(m.text.trim())));
  return kept.length ? [...page, ...kept] : page;
}

