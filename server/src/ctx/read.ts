import {
  CLI_VERSION,
  CTX_DEFAULT_LIMIT,
  CTX_MAX_LIMIT,
  CTX_Q,
  CTX_READ_NOTES_HEADER,
  CTX_READ_UNTIL_HEADER,
  CTX_TOPIC_ROOM_HEADER,
  ctxDisplay,
  renderCtx,
  type CtxMe,
  type CtxMsg,
  type CtxRoom,
  type CtxThread,
  type Envelope,
} from "@hx-aioa/protocol";
import { CODE_BAD_REQUEST, CODE_FORBIDDEN, CODE_NOT_FOUND } from "../constants";
import { readGuard } from "./grant-points";
import { ApiFail, clampInt, json } from "../http";
import { cardRefOk } from "../room-access";
import { workspaceContext } from "./grant-points";
import { groupOf } from "../store";
import { bySeqNow, type EvStore } from "../store-ev";
import { ctxRooms } from "./access";
import { CTX_AROUND_DEFAULT, CTX_AROUND_MAX, CTX_BUNDLE_MAX, CTX_CHAIN_DEPTH, CTX_REPLY_SCAN, ERR_CTX_ANCHOR, ERR_CTX_GONE, ERR_CTX_ROOM, ERR_CTX_TASK_ROOM, NEWEST } from "./constants";
import type { CtxReq } from "./route";
import { CtxReader, outOf, textRes } from "./view";
import { topicReach } from "./topic-scope";
import { relayReply } from "./relay";
import { markShare } from "./relay-share-mark";
import { topicRows } from "../topic/points";

const MAX_SEQ = Number.MAX_SAFE_INTEGER;
// 小于它的纯数字是 seq, 大于等于是毫秒时间戳
const MS_FLOOR = 1e12;
const SEQ_RE = /^\d+$/;
// 执行记录里写读了什么 (#723)
export const WHAT_READ = "读消息";
const WHAT_THREAD = "看引用链";
const WHAT_BUNDLE = "看合并转发";

export const gone = () => new ApiFail(404, CODE_NOT_FOUND, ERR_CTX_GONE);
export const roomDenied = () => new ApiFail(403, CODE_FORBIDDEN, ERR_CTX_ROOM);
export const bad = (text: string) => new ApiFail(400, CODE_BAD_REQUEST, text);

/** 读接口的读者 (#723): 任务群取 --task, 没给时取它此刻在跑的群 (都要满足, 最严), 再经切点 agent.read.guard 定这次能读哪些群。 */
export async function guardedReader(c: CtxReq): Promise<CtxReader> {
  const { core, grant: g } = c;
  await core.store.warmTail(); // 冷实例接上边缘快照的尾巴 (#1630): 群页, 议题页, 搜索首段从尾巴答, 读副本回落不再按页读库
  const task = c.url.searchParams.get(CTX_Q.task);
  const all = ctxRooms(core, g);
  if (task && !all.includes(task)) throw bad(ERR_CTX_TASK_ROOM);
  const win = task ? null : await core.ctx.store.tasksOf(g.id, Date.now(), (seq) => core.store.tsAt(seq));
  const tasks = win ? win.rooms : [task!];
  const r = await readGuard(core, { grant: g, tasks, rooms: all });
  const reach = await topicReach(core, g);
  markShare(core, c.req, c.url, g, tasks, reach); // 读副本回落能不能跨令牌共用, 先量 (#2101)
  return new CtxReader(core, g, { only: new Set(r.rooms), denied: new Map(r.denied.map((d) => [d.room, d.reason])), tasks, ...(win ? { until: win.until } : {}) }, reach);
}

/** 只读议题的读者 (#844): 这些议题里 before 之前最近 limit 条, 升序。 */
export async function topicsBefore(rd: CtxReader, ids: readonly number[], before: number, limit: number, tomb?: { hit: boolean }): Promise<Envelope[]> {
  const rows = await Promise.all(ids.map((id) => {
    const t = rd.core.chats.topics.get(id);
    return t ? topicRows(rd.core, t, before, limit) : { evs: [], tomb: false };
  }));
  if (tomb) tomb.hit = rows.some((r) => r.tomb);
  const evs = rows.flatMap((r) => r.evs);
  return [...new Map(evs.map((e) => [e.seq, e])).values()].sort((a, b) => a.seq - b.seq).slice(-limit);
}

/** 跨群读进执行记录 (#723): 读的不是任务群时, 给每个任务群记一行 (被拦的带原因); 私下任务不记。 */
/** 读副本 (#1557): 有任务群时给到期时刻; 读的群不是任务群时给它 (副本命中时让 CF 照记跨群读)。 */
export async function relayReadHeaders(rd: CtxReader, res: Response, room: string, now = Date.now()): Promise<Response> {
  const tasks = rd.guard?.tasks ?? [];
  if (!tasks.length) return res;
  res.headers.set(CTX_READ_UNTIL_HEADER, String(rd.guard?.until ?? (await rd.core.ctx.store.activeUntil(rd.grant.id, now, (seq) => rd.core.store.tsAt(seq)))));
  if (!tasks.includes(room)) res.headers.set(CTX_READ_NOTES_HEADER, encodeURIComponent(room));
  return res;
}

/** 读副本 (#1744): 回合结果, 引用链, 合并转发给所在的群, 副本按群作废; 有任务群时不给 (读防护随任务群变, 命中还要记跨群读), 副本不存。 */
export function relayRoomHeader(rd: CtxReader, res: Response, room: string): Response {
  if (!rd.guard?.tasks.length) res.headers.set(CTX_TOPIC_ROOM_HEADER, room);
  return res;
}

export function noteRead(rd: CtxReader, room: string, what: string, denied = ""): void {
  const tasks = rd.guard?.tasks ?? [];
  if (tasks.includes(room)) return;
  for (const t of tasks) rd.core.ctx.readLog.note(rd.grant.id, t, room, what, denied);
}

/** 读不到的群: 被防泄漏拦下的给原因 (并记下), 其余照旧。 */
function deniedRoom(rd: CtxReader, room: string, what: string): ApiFail {
  const why = rd.guard?.denied.get(room);
  if (!why) return roomDenied();
  noteRead(rd, room, what, why);
  return new ApiFail(403, CODE_FORBIDDEN, why);
}

const optInt = (raw: string | null, max: number): number | undefined => (raw === null ? undefined : clampInt(raw, 0, max));

/** 时间参数: 毫秒或 ISO 8601; 不合法返回 null。 */
export function timeOf(raw: string): number | null {
  if (SEQ_RE.test(raw)) return Number(raw);
  const t = Date.parse(raw);
  return Number.isFinite(t) ? t : null;
}

export async function lastOf(store: EvStore, room: string): Promise<Envelope | undefined> {
  return (await store.groupBefore(room, MAX_SEQ, 1))[0];
}

/** 令牌自己的信息; 范围映射了工作区时带全部工作区 (#700, 不含令牌)。 */
export async function me(c: CtxReq): Promise<Response> {
  const g = c.grant;
  const workspaces = (await workspaceContext(c.core, { grant: g })).list.map(({ token: _t, ...w }) => w);
  // 登录 (#1923): 命令行带 relay=1 时顺带回直连谁, 新配置档不再单独问一次 GET /ctx/relay
  const relay = c.url.searchParams.get("relay") === "1" ? { relay: await relayReply(c.core, g) } : {};
  return json({ id: g.id, name: g.name, scope: g.scope, perms: g.perms, triggers: g.triggers, expires: g.expires, head: await c.core.store.head(), ...(workspaces.length ? { workspaces } : {}), cli: CLI_VERSION, ...relay } satisfies CtxMe);
}

export async function rooms(c: CtxReq): Promise<Response> {
  const rd = await guardedReader(c);
  const denied = [...(rd.guard?.denied ?? [])].map(([room, reason]) => ({ room, name: rd.roomName(room), reason }));
  const list: CtxRoom[] = await Promise.all(ctxRooms(c.core, c.grant).filter((room) => rd.sees(room)).map(async (room) => {
    const last = await lastOf(c.core.store, room);
    return { room, name: rd.roomName(room), members: c.core.rooms.count(room) + 1, active: last?.ts ?? c.core.chats.chat(room)?.updated ?? 0, head: last?.seq ?? 0 };
  }));
  list.sort((a, b) => b.active - a.active);
  if (outOf(c.url).format === "json") return json({ rooms: list, ...(denied.length ? { denied } : {}) });
  const lines = list.map((r) => `${r.room} ${r.name} (${r.members} 人, 最近 ${new Date(r.active).toISOString()}, head ${r.head})`);
  return textRes([...lines, ...denied.map((d) => `不能读 ${d.room} ${d.name}: ${d.reason}`)].join("\n"));
}

async function anchorSeq(store: EvStore, room: string, raw: string): Promise<number | null> {
  if (SEQ_RE.test(raw) && Number(raw) < MS_FLOOR) return Number(raw);
  const t = timeOf(raw);
  if (t === null) throw bad(ERR_CTX_ANCHOR);
  return (await store.inChannel(room, await store.lastBefore(room, t) ?? 0, 1))[0]?.seq ?? null;
}

export async function messages(c: CtxReq): Promise<Response> {
  const sp = c.url.searchParams;
  const room = sp.get(CTX_Q.room) ?? "";
  const rd = await guardedReader(c);
  if (!rd.sees(room)) throw deniedRoom(rd, room, WHAT_READ);
  noteRead(rd, room, WHAT_READ);
  const store = c.core.store;
  const limit = clampInt(sp.get(CTX_Q.limit), CTX_DEFAULT_LIMIT, CTX_MAX_LIMIT) || CTX_DEFAULT_LIMIT;
  const before = optInt(sp.get(CTX_Q.before), CTX_MAX_LIMIT);
  const after = optInt(sp.get(CTX_Q.after), CTX_MAX_LIMIT);
  const raw = sp.get(CTX_Q.anchor) ?? NEWEST;
  let evs: Envelope[];
  // 议题范围读的是它的议题, 不是群流 (#844)
  const only = rd.topicsOnly;
  // 取到撤回行时不给页模型 (#1849)
  const tomb = { hit: false };
  if (only) evs = await topicsBefore(rd, only, raw === NEWEST ? MAX_SEQ : (await anchorSeq(store, room, raw) ?? 0) + 1, before ?? limit, tomb);
  else if (raw === NEWEST) evs = await store.groupBefore(room, MAX_SEQ, before ?? limit, true);
  else {
    const seq = await anchorSeq(store, room, raw);
    const a = seq ? await store.bySeq(seq) : null;
    if (!a || groupOf(a) !== room || !await rd.msg(a)) throw gone();
    const half = Math.floor(limit / 2);
    const [b, f] = before === undefined && after === undefined ? [half, limit - half - 1] : [before ?? 0, after ?? 0];
    evs = [...await store.groupBefore(room, a.seq, b, true), a, ...await store.inChannel(room, a.seq, f, true)];
  }
  const out = outOf(c.url);
  // 读副本按页增量 (#1794): 只给最新一页 (不带 anchor / before / after); 议题范围令牌的 (topicsBefore) 只给说了 relay_model=2 的副本,
  // 窗口是它读得到的议题里最近 limit 条, 副本只按这些议题补页 (第四片), 旧副本照旧拿文本
  if (out.model && (!only || (out.topics && !tomb.hit)) && raw === NEWEST && before === undefined && after === undefined) {
    const w = await rd.windowOf(evs);
    return relayReadHeaders(rd, rd.page(w.msgs, out, { room, head: await store.head() }, { win: w.win, limit, ...(only ? { topics: [...only].sort((a, b) => a - b) } : {}) }), room);
  }
  return relayReadHeaders(rd, rd.page(await rd.all(evs), out, { room, head: await store.head() }), room);
}

/** 一条可见消息: 不存在, 不可见, 被 drop 一律 404。 */
async function visibleAt(rd: CtxReader, seq: number, what: string): Promise<{ ev: Envelope; msg: CtxMsg; room: string }> {
  const ev = Number.isSafeInteger(seq) && seq > 0 ? await bySeqNow(rd.core.store, seq) : null; // 换过号的旧号也给当前版 (#29530)
  const room = ev ? groupOf(ev) : null;
  if (room && rd.guard?.denied.has(room)) throw deniedRoom(rd, room, what);
  const msg = ev && room && rd.sees(room) ? await rd.msg(ev) : null;
  if (!ev || !room || !msg) throw gone();
  noteRead(rd, room, what);
  return { ev, msg, room };
}

/** 引用链往上, 只在同一群里, 遇到不可见的就停。 */
export async function chainOf(rd: CtxReader, ev: Envelope, room: string): Promise<CtxMsg[]> {
  const out: CtxMsg[] = [];
  let cur = ev;
  for (let i = 0; i < CTX_CHAIN_DEPTH && cur.reply; i++) {
    const ref = (await rd.core.store.bySeq(cur.reply.seq)) ?? (cur.reply.id ? await rd.core.store.get(cur.reply.id) : null); // 引用快照带 id, 原消息换了号按 id 补 (#29530)
    const m = ref && groupOf(ref) === room ? await rd.msg(ref) : null;
    if (!ref || !m) break;
    out.push(m);
    cur = ref;
  }
  return out;
}

export async function thread(c: CtxReq): Promise<Response> {
  const rd = await guardedReader(c);
  const { ev, msg, room } = await visibleAt(rd, Number(c.params[0]), WHAT_THREAD);
  const store = c.core.store;
  const out = outOf(c.url);
  const n = clampInt(c.url.searchParams.get("around"), CTX_AROUND_DEFAULT, CTX_AROUND_MAX);
  const chain = await chainOf(rd, ev, room);
  const replies = await rd.all(await store.repliesTo(room, ev.seq, CTX_REPLY_SCAN));
  const around = await rd.all([...await store.groupBefore(room, ev.seq, n, true), ...await store.inChannel(room, ev.seq, n, true)]);
  if (out.format === "text") {
    const seen = new Map<number, CtxMsg>();
    for (const m of [...chain, msg, ...replies, ...around]) seen.set(m.seq, m);
    const r = renderCtx([...seen.values()], { maxChars: out.maxChars, names: rd.names });
    return relayRoomHeader(rd, textRes(r.text, r.cursor), room);
  }
  const d = (list: CtxMsg[]) => ctxDisplay(list, rd.names);
  return relayRoomHeader(rd, json({ root: d([msg])[0]!, chain: d(chain), replies: d(replies), around: d(around) } satisfies CtxThread), room);
}

export async function bundle(c: CtxReq): Promise<Response> {
  const rd = await guardedReader(c);
  const seq = Number(c.params[0]);
  const { ev, room } = await visibleAt(rd, seq, WHAT_BUNDLE);
  const refs = ev.kind === "event" ? ev.data.bundle?.refs : undefined;
  if (!refs) throw gone();
  // 转发来的原消息可能在范围外的群: 不透露那个群的名字
  const label = rd.roomName(room);
  const items = (await rd.all((await c.core.store.bySeqs(refs.slice(0, CTX_BUNDLE_MAX))).filter(cardRefOk(c.core, ev)))).map((m) => (rd.sees(m.room) ? m : { ...m, roomName: label }));
  return relayRoomHeader(rd, rd.page(items, outOf(c.url), { seq, count: items.length }), room);
}
