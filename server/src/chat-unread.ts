import { UNREAD_COUNT_MAX, type ChatMeta } from "@hx-aioa/protocol";
import type { Core } from "./core";
import type { UnreadSum } from "./store-row";

// 服务端未读基线 (#529): GET /chats 按看的人给每群 unread / mention / unreadAt, 端上以它为基线再按 ev 帧增量 (chat_sync 不带, 见 docs/api/chat.md)。
// 行读: 已读到最新 (read >= head) 的群不查; 第一次每群走 ev_stream (grp, seq) 从新往旧最多读 UNREAD_COUNT_MAX 行 (store.ev.unreadSum);
// 之后按 (人, 群) 记下, 已读与清空位置没变时只数上次 head 之后的增量; 增量里有撤回旧消息的墓碑, 或记了超过 MEMO_TTL_MS, 整群重数。
// 记的放实例内存, 并存一份到边缘缓存 (Cache API, 同 store-edge.ts, 不计 DO 行写 / KV 次数): Hub 一天冷唤醒约 1,300 次, 是 GET /chats 的约 4 倍,
// 只放内存时几乎每次列表都整群重数 (封顶群各 1000 行), 实测估算超行读红线, 见 #529 PR 的 CF 额度评审; 取不到边缘缓存时退回整群重数
const MEMO_TTL_MS = 6 * 3600_000;
const MEMO_MAX = 1000;
const EDGE_HOST = "https://chat-unread.aioa.internal/";
type Memo = { read: number; cleared: number; upTo: number; at: number; n: number; mention: boolean; first: number | null };
type Memos = Map<string, Memo>;
const memos = new WeakMap<object, Map<string, Memos>>();

const edge = (): Cache | null => (typeof caches === "undefined" ? null : (caches as unknown as { default: Cache }).default);
const edgeUrl = (core: Core, uid: string) => `${EDGE_HOST}${encodeURIComponent(core.users.ownerId())}/${encodeURIComponent(uid)}`;

async function memoOf(core: Core, uid: string): Promise<Memos> {
  let all = memos.get(core.store);
  if (!all) memos.set(core.store, (all = new Map()));
  let m = all.get(uid);
  if (m) return m;
  const saved = (await edge()?.match(edgeUrl(core, uid)).then((r) => r?.json() as Promise<Record<string, Memo>> | undefined).catch(() => undefined)) ?? {};
  m = all.get(uid) ?? new Map(Object.entries(saved));
  all.set(uid, m);
  return m;
}

function saveMemo(core: Core, uid: string, m: Memos): void {
  const c = edge();
  if (c) void c.put(edgeUrl(core, uid), new Response(JSON.stringify(Object.fromEntries(m)), { headers: { "content-type": "application/json", "cache-control": "max-age=86400" } })).catch(() => undefined);
}

const fresh = (s: UnreadSum, base: Pick<Memo, "read" | "cleared" | "upTo" | "at">): Memo => ({ ...base, n: s.n, mention: s.mention, first: s.first });

/** 一个群: 记着的能接着用就只数增量, 否则整群数; 返回新记的 (没查为 null)。 */
async function count(core: Core, m: Memos, view: ChatMeta, uid: string, head: number, now: number): Promise<Memo | null> {
  const read = view.read ?? 0;
  if (view.deleted || read >= head) return null;
  const base = { read, cleared: view.cleared ?? 0, upTo: head, at: now };
  let e = m.get(view.channel);
  if (e && (e.read !== read || e.cleared !== base.cleared || e.upTo > head || now - e.at > MEMO_TTL_MS)) e = undefined;
  if (e && e.upTo === head) return e;
  const s = await core.store.unreadSum(view.channel, read, uid, UNREAD_COUNT_MAX, e?.upTo ?? 0);
  if (!e) e = fresh(s, base);
  else if (s.stale) e = fresh(await core.store.unreadSum(view.channel, read, uid, UNREAD_COUNT_MAX), base);
  else e = { ...e, upTo: head, n: Math.min(UNREAD_COUNT_MAX, e.n + s.n), mention: e.mention || s.mention, first: e.n ? e.first : s.first };
  if (m.size >= MEMO_MAX && !m.has(view.channel)) m.clear();
  m.set(view.channel, e);
  return e;
}

const apply = (view: ChatMeta, e: Memo | null): ChatMeta =>
  !e?.n ? view : { ...view, unread: e.n, ...(e.mention ? { mention: true as const } : {}), ...(e.n < UNREAD_COUNT_MAX && e.first !== null ? { unreadAt: e.first } : {}) };

/** 给 uid 看到的各群资料视图补上未读基线; 没有未读的原样返回。 */
export async function withUnreads(core: Core, views: ChatMeta[], uid: string, head: number, now = Date.now()): Promise<ChatMeta[]> {
  const m = await memoOf(core, uid);
  const before = new Map(m);
  const out: ChatMeta[] = [];
  for (const v of views) out.push(apply(v, await count(core, m, v, uid, head, now)));
  if (m.size !== before.size || [...m].some(([k, e]) => before.get(k) !== e)) saveMemo(core, uid, m);
  return out;
}
