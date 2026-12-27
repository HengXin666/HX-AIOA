import { BUNDLE_VIA_DEPTH, MAX_BUNDLE, PATH_EVENTS_BY_SEQS, QUERY_ID, QUERY_SEQS, QUERY_VIA, parseSeqList, type Envelope, type EventData, type EventsBySeqs } from "@hx-aioa/protocol";
import { canReadEv } from "./api-chats";
import { GET } from "./constants";
import { ROOM, type ReqCtx, type Route, route } from "./core";
import { fail, json } from "./http";
import { cardRefOk } from "./room-access";

const ERR_VIA = `via 需为逗号分隔的卡片 seq, 最多 ${BUNDLE_VIA_DEPTH} 个`;
const ERR_VIA_DENIED = "via 不是你能读到的合并转发卡片";

const refsOf = (ev: Envelope | undefined | null): number[] | null => {
  if (!ev || ev.deleted) return null;
  const refs = (ev.data as EventData | undefined)?.bundle?.refs;
  return Array.isArray(refs) ? refs : null;
};

const readable = (c: ReqCtx, ev: Envelope): boolean => canReadEv(c.core, c.who, ev);

type RefOk = (ev: Envelope) => boolean;

/** via 链: 第一张卡片要自己能读, 后面每张都在上一张能展开的 refs 里; 返回最后一张能展开的原消息, 不成立返回 null。 */
async function viaRefs(c: ReqCtx, chain: number[]): Promise<RefOk | null> {
  let allowed: RefOk | null = null;
  for (const seq of chain) {
    const ev = await c.core.store.bySeq(seq);
    const refs = refsOf(ev);
    if (!ev || !refs) return null;
    if (allowed ? !allowed(ev) : !readable(c, ev)) return null;
    const set = new Set(refs);
    const ok = cardRefOk(c.core, ev);
    allowed = (x) => set.has(x.seq) && ok(x);
  }
  return allowed;
}

/**
 * GET /events/seq?seqs=1,2,3[&via=卡片][&id=事件 id] (#132): 合并转发详情一次取全, 最多 MAX_BUNDLE 条。
 * id (#2143): 点引用定位用, 引用的那条换了新 seq (卡落定, 回执并卡) 时按 id 补上它的当前版, 同样只给能读的。
 * 主人, 子号与 key 都只给自己能读的群里的 (主人按群列表, #485), 以及能读到的 via 卡片 refs 里的; 撤回 / 删除 / 不存在的不出现在结果里。
 */
async function bySeqs(c: ReqCtx): Promise<Response> {
  const seqs = parseSeqList(c.url.searchParams.get(QUERY_SEQS));
  if (!seqs) return fail(400, `seqs 需为逗号分隔的正整数, 最多 ${MAX_BUNDLE} 个`);
  const rawVia = c.url.searchParams.get(QUERY_VIA);
  let via: RefOk | null = null;
  if (rawVia !== null) {
    const chain = parseSeqList(rawVia);
    if (!chain || chain.length > BUNDLE_VIA_DEPTH) return fail(400, ERR_VIA);
    via = await viaRefs(c, chain);
    if (!via) return fail(403, ERR_VIA_DENIED);
  }
  const id = c.url.searchParams.get(QUERY_ID);
  const found = await c.core.store.bySeqs(seqs);
  const moved = id && !found.some((ev) => ev.id === id) ? await c.core.store.get(id) : null;
  const events = (moved ? [...found, moved] : found).filter((ev) => !ev.deleted && (via?.(ev) || readable(c, ev)));
  return json({ events } satisfies EventsBySeqs);
}

export const BUNDLE_ROUTES: Route[] = [route(GET, PATH_EVENTS_BY_SEQS, ROOM, bySeqs)];
