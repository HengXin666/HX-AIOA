import { ctxSourceId, escalateRcpts, HOP_OVERFLOW_TEXT, renderThreadEntry, THREAD_INBOX_MAX, THREAD_PAGE_MAX, threadPeer, threadStep, type CtxDispatched, type CtxGrant, type Envelope, type Thread, type ThreadEntry, type ThreadClaimed, type ThreadEscalateWhy, type ThreadEscalation, type ThreadInbox, type ThreadList, type ThreadMsg, type ThreadOpenReq, type ThreadRead, type ThreadSaid, type ThreadView, type Topic, ERR_THREAD_CLAIMED, ERR_THREAD_DENY, ERR_THREAD_NO_ESC, ERR_THREAD_NOT_FOUND, ERR_THREAD_SELF, ERR_THREAD_TO, CTX_MENTION_PREFIX } from "@hx-aioa/protocol";
import { aop } from "../aop/run";
import { CODE_BAD_REQUEST, CODE_CONFLICT, CODE_FORBIDDEN, CODE_NOT_FOUND } from "../constants";
import type { Core } from "../core";
import { ApiFail } from "../http";
import { groupOf } from "../store";
import { patchTopic } from "../topic/service";
import { claimCore, deliverCore, escalateRouteCore, openAllowCore, postInTopic, topicOwnerOf, transferOwnerCore, writebackCore } from "./thread-points";
import { threadStore } from "./thread-store";

// 协作线程 (#2425) 的业务: 开线程, 发类型化消息, 升级, 信箱, 读; 每步都落成议题里一条 @ 对方的消息, 送达复用 listen 与桥接
const ASK_PREFIX = "ask:";
const GW_PREFIX = "gw:";
const HUB_FROM = "system:hub";
const store = (core: Core) => threadStore(core.ctx.store.sql);
const notFound = () => new ApiFail(404, CODE_NOT_FOUND, ERR_THREAD_NOT_FOUND);
/** 收件人存成 @ 的写法 (ctx:<令牌 id> 或账号 id), 信箱与送达游标按令牌 id。 */
const rcptOf = (m: string) => (m.startsWith(CTX_MENTION_PREFIX) ? m.slice(CTX_MENTION_PREFIX.length) : m);

/** 线程一方的显示名: 令牌名, 网关 Agent 取 agentId, 账号取显示名。 */
export function partyName(core: Core, id: string): string {
  if (id.startsWith(GW_PREFIX)) return id.slice(id.lastIndexOf("/") + 1);
  const gid = id.startsWith(CTX_MENTION_PREFIX) ? id.slice(CTX_MENTION_PREFIX.length) : id;
  const g = core.ctx.store.grant(gid);
  if (g) return g.name;
  const u = core.users.get(id);
  return u ? u.display || u.name : id;
}

const viewOf = (core: Core, t: Thread): ThreadView => ({ ...t, fromName: partyName(core, t.from), toName: partyName(core, t.to) });

// 有 cid 时线程 id 由发起方与 cid 定 (重发同一 id), 否则随机
function idOf(from: string, cid?: string): string {
  if (!cid) return `t${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;
  let h = 0xcbf29ce484222325n;
  for (const ch of `${from}\n${cid}`) h = BigInt.asUintN(64, (h ^ BigInt(ch.codePointAt(0)!)) * 0x100000001b3n);
  return `t${h.toString(36)}`;
}

/** --to 写名字或令牌 id: 先按 id, 再按本群接入的令牌名 (不分大小写)。 */
function receiverOf(core: Core, room: string, to: string): CtxGrant {
  const now = Date.now();
  const raw = to.startsWith(CTX_MENTION_PREFIX) ? to.slice(CTX_MENTION_PREFIX.length) : to;
  const byId = core.ctx.store.grant(raw);
  const g = byId ?? core.ctx.store.roomGrants(room).find((x) => x.name.trim().toLowerCase() === raw.trim().toLowerCase());
  if (!g || g.expires <= now) throw new ApiFail(400, CODE_BAD_REQUEST, ERR_THREAD_TO);
  return g;
}

const mentionOf = (core: Core, m: string): string | undefined => {
  const g = core.ctx.store.grant(rcptOf(m));
  return g ? ctxSourceId(g.id) : core.users.get(m) ? m : undefined;
};

/** cc: 多收件人升级的其余收件人 (#2545), 议题里那条一起 @。 */
async function deliver(core: Core, t: Thread, e: ThreadEntry, by: CtxGrant | null, room: string, peer: string, cc: readonly string[] = []): Promise<ThreadEntry> {
  const to = core.ctx.store.grant(rcptOf(peer)) ?? undefined;
  const mention = mentionOf(core, peer);
  const mentions = cc.length ? [...new Set([peer, ...cc].flatMap((m) => mentionOf(core, m) ?? []))] : [];
  const x = { thread: t, entry: e, from: by, ...(to ? { to } : {}), ...(mention ? { mention } : {}), ...(mentions.length ? { mentions } : {}), room, text: renderThreadEntry(t, e) };
  const out = await aop.run(core, "thread.deliver", x, deliverCore(core));
  if (!out.ev) return e;
  store(core).setEv(e, out.ev);
  return { ...e, ev: out.ev };
}

const roomOf = (core: Core, t: Thread) => core.chats.topics.get(t.topic)?.room ?? "";

/** thread.open: 在议题里给另一个 Agent 发 request 带交接包。 */
export async function openThread(core: Core, g: CtxGrant, topic: Topic, req: ThreadOpenReq, now = Date.now()): Promise<ThreadSaid> {
  const s = store(core);
  const id = idOf(g.id, req.cid);
  const had = s.get(id);
  if (had) return { thread: viewOf(core, had), entry: s.entries(id, 0, 1)[0]!, dup: true };
  const to = receiverOf(core, topic.room, req.to);
  if (to.id === g.id) throw new ApiFail(400, CODE_BAD_REQUEST, ERR_THREAD_SELF);
  const parent = req.parent ? s.get(req.parent) : null;
  if (req.parent && (!parent || (parent.to !== g.id && parent.from !== g.id))) throw notFound();
  const owner = topicOwnerOf(topic)?.id;
  const ok = await aop.run(core, "thread.open.allow", { from: g, to, topic, mode: req.mode, ...(owner ? { owner } : {}) }, openAllowCore(core));
  if (!ok.allow) throw new ApiFail(403, CODE_FORBIDDEN, ERR_THREAD_DENY + (ok.why ?? ""));
  const t: Thread = { id, topic: topic.id, mode: req.mode, from: g.id, to: to.id, state: "requested", seq: 1, round: 1, hop: parent ? parent.hop + 1 : 1, ...(parent ? { parent: parent.id } : {}), packet: req.packet, at: now, last: now };
  const e: ThreadEntry = { kind: "request", packet: req.packet, thread: id, seq: 1, from: g.id, at: now, ...(req.cid ? { cid: req.cid } : {}) };
  s.put(t);
  s.add(e, to.id);
  return { thread: viewOf(core, t), entry: await deliver(core, t, e, g, topic.room, to.id) };
}

/** 线程的一方, 或议题看得到的人; 不是一方的令牌当不存在。 */
export function threadFor(core: Core, id: string, who: string, esc = false): Thread {
  const t = store(core).get(id);
  if (!t || (t.from !== who && t.to !== who && !(esc && escFor(core, t, who)))) throw notFound();
  return t;
}

/** 发给 who 的最近一次真升级 (#2545): 升级收件人不是线程一方, 也能读线程与接手。 */
function escFor(core: Core, t: Thread, who: string): ThreadEscalation | undefined {
  return store(core).escalations(t.topic, THREAD_PAGE_MAX).find((e) => e.thread === t.id && !e.shadow && escalateRcpts(e).some((m) => rcptOf(m) === who));
}

/** thread.say: 按状态转移表发一条; 同一发送方同一 cid 重发回原来那条。 */
export async function sayThread(core: Core, g: CtxGrant, id: string, msg: ThreadMsg, cid?: string, now = Date.now()): Promise<ThreadSaid> {
  const s = store(core);
  const t = threadFor(core, id, g.id);
  const dup = cid ? s.byCid(id, g.id, cid) : null;
  if (dup) return { thread: viewOf(core, t), entry: dup, dup: true };
  let m = msg;
  if (m.kind === "escalate") m = escMsg(m.why, m.text, await escalateTo(core, t, m.why));
  const step = threadStep(t, m, g.id, s.last(id)?.from, (n) => s.kindAt(id, n));
  if (!step.ok) throw new ApiFail(409, CODE_CONFLICT, step.error);
  if (m.kind === "ack") await aop.run(core, "thread.ack.check", { thread: t, by: g, packet: t.packet, restate: m.restate }, async () => ({ ok: true }));
  const e = { ...m, thread: id, seq: t.seq + 1, from: g.id, at: now, ...(cid ? { cid } : {}) } as ThreadEntry;
  const next: Thread = { ...t, state: step.value.state, round: step.value.round, seq: e.seq, last: now };
  const peer = threadPeer(t, g.id, m);
  const cc = m.kind === "escalate" ? escalateRcpts(m).slice(1) : [];
  s.put(next);
  s.add(e, rcptOf(peer), cc.map(rcptOf));
  s.seen(g.id, id, t.seq);
  const room = roomOf(core, t);
  const sent = await deliver(core, next, e, g, room, peer, cc);
  if (m.kind === "escalate") s.escalate(`t:${id}:${e.seq}`, { why: m.why, at: now, room, topic: t.topic, seq: sent.ev ?? 0, hop: t.hop, thread: id, to: m.to, ...(m.rcpts ? { rcpts: m.rcpts } : {}), tseq: e.seq, shadow: false });
  if (m.kind === "accept") await writeback(core, next, sent, now);
  if (m.kind === "ack" && t.mode === "transfer") await transferOwner(core, next, now);
  return { thread: viewOf(core, next), entry: sent };
}

const issuerOf = (core: Core, t: Thread) => core.ctx.store.grant(t.from)?.uid ?? core.users.ownerId();

/** 升级消息: 第一个收件人是 to, 多于一个时 rcpts 记全部 (#2545)。 */
const escMsg = (why: ThreadEscalateWhy, text: string, to: readonly string[]): Extract<ThreadMsg, { kind: "escalate" }> => ({ kind: "escalate", why, to: to[0] ?? "", text, ...(to.length > 1 ? { rcpts: [...to] } : {}) });

/** 以系统身份 (或点的人) 在线程里发一条 escalate (总调度第一级与人点 "升级给我" 共用, 收件人可多个 #2545): 线程转已升级, 议题里落一条 @ 全部收件人, 升级账本记一条; 线程已结束回原因。 */
async function escalateAs(core: Core, t: Thread, from: string, key: string, x: { why: ThreadEscalateWhy; to: readonly string[]; text: string }, now: number): Promise<ThreadEntry | string> {
  const s = store(core);
  const to = [...new Set(x.to)];
  const m = escMsg(x.why, x.text, to);
  const step = threadStep(t, m, from, s.last(t.id)?.from, (n) => s.kindAt(t.id, n));
  if (!step.ok) return step.error;
  const e = { ...m, thread: t.id, seq: t.seq + 1, from, at: now } as ThreadEntry;
  const next: Thread = { ...t, state: step.value.state, round: step.value.round, seq: e.seq, last: now };
  s.put(next);
  s.add(e, rcptOf(m.to), to.slice(1).map(rcptOf));
  const room = roomOf(core, t);
  const sent = await deliver(core, next, e, null, room, m.to, to.slice(1));
  s.escalate(`${key}:${t.id}:${e.seq}`, { why: x.why, at: now, room, topic: t.topic, seq: sent.ev ?? 0, hop: t.hop, thread: t.id, to: m.to, ...(m.rcpts ? { rcpts: m.rcpts } : {}), tseq: e.seq, shadow: false });
  return sent;
}

/** Hub 检测第一级 (#2421 ②, 多收件人 #2545): 以系统身份在线程里发 escalate 给全部总调度, 落成议题里 @ 它们的一条; 线程不在, 已结束或没有收件人回 null, 调用方退回对账卡点。 */
export async function hubThreadEscalate(core: Core, id: string, x: { why: ThreadEscalateWhy; to: readonly string[]; text: string }, now = Date.now()): Promise<number | null> {
  const t = store(core).get(id);
  if (!t || !x.to.length) return null;
  const sent = await escalateAs(core, t, HUB_FROM, "hub", x, now);
  return typeof sent === "string" ? null : sent.ev ?? 0;
}

/** 人点 "升级给我" (#2567): 原因 manual, 收件人是他自己; 已由他升级过的线程回原来那条 (重复点不再落一条), 已结束的 409。 */
export async function userThreadEscalate(core: Core, t: Thread, uid: string, text: string, now = Date.now()): Promise<ThreadSaid> {
  const last = store(core).last(t.id);
  if (t.state === "escalated" && last?.kind === "escalate" && last.from === uid) return { thread: viewOf(core, t), entry: last, dup: true };
  const sent = await escalateAs(core, t, uid, "user", { why: "manual", to: [uid], text }, now);
  if (typeof sent === "string") throw new ApiFail(409, CODE_CONFLICT, sent);
  return { thread: viewOf(core, store(core).get(t.id) ?? t), entry: sent };
}

/** thread.claim (#2545): 升级收件人之一接手, 先到先得 (切点 thread.escalate.claim), 议题里留一条静音提示 @ 其余收件人。 */
export async function claimThread(core: Core, g: CtxGrant, id: string, now = Date.now()): Promise<ThreadClaimed> {
  const s = store(core);
  const t = s.get(id);
  const e = t ? escFor(core, t, g.id) : undefined;
  if (!t || !e) throw new ApiFail(404, CODE_NOT_FOUND, ERR_THREAD_NO_ESC);
  if (e.claim?.by === g.id) return { escalation: escView(core, e), dup: true };
  const name = partyName(core, g.id);
  const out = await aop.run(core, "thread.escalate.claim", { thread: t, escalation: e, by: g, name }, claimCore);
  const late = escFor(core, t, g.id)?.claim;
  if (!out.allow || (late && late.by !== g.id)) throw new ApiFail(409, CODE_CONFLICT, out.allow ? ERR_THREAD_CLAIMED(late!.name) : out.why ?? ERR_THREAD_CLAIMED(e.claim?.name ?? ""));
  const claim = { by: g.id, name, at: now };
  s.claim(e, claim);
  s.seen(g.id, id, t.seq);
  if (out.notice && t.topic) await postInTopic(core, null, e.room || roomOf(core, t), t.topic, out.notice, { mentions: out.mentions, hop: 0, line: true });
  return { escalation: escView(core, { ...e, claim }) };
}

/** 账本一条的读出形状: 有线程 seq 的带各收件人已读 (送达游标过了那条)。 */
function escView(core: Core, e: ThreadEscalation): ThreadEscalation {
  if (!e.thread || !e.tseq || e.shadow) return e;
  const s = store(core);
  const reads = escalateRcpts(e).map((m) => ({ id: m, name: partyName(core, m), read: s.seenAt(rcptOf(m), e.thread!) >= e.tseq! }));
  return { ...e, reads };
}

async function escalateTo(core: Core, t: Thread, why: ThreadEscalateWhy): Promise<string[]> {
  const topic = core.chats.topics.get(t.topic);
  const parent = t.parent ? store(core).get(t.parent) ?? undefined : undefined;
  const owner = topic ? topicOwnerOf(topic)?.parent : undefined;
  const out = await aop.run(core, "thread.escalate.route", { uid: issuerOf(core, t), thread: t, why, ...(parent ? { parent } : {}), ...(owner ? { owner } : {}) }, escalateRouteCore);
  return out.rcpts?.length ? [...new Set(out.rcpts)] : [out.to];
}

/** accept 之后把结论写回议题卡 (切点 thread.result.writeback, #2501): 委派 / 移交 / 会诊以发起方 (writer=agent) 写, 评审以评审方走验收路径 (writer=review)。
 *  写卡失败 (如闸拒了) 不影响这条 accept 本身, 只记日志。 */
async function writeback(core: Core, t: Thread, accept: ThreadEntry, now: number): Promise<void> {
  const topic = core.chats.topics.get(t.topic);
  if (!topic || accept.kind !== "accept") return;
  const review = t.mode === "review";
  const result = review ? undefined : store(core).entries(t.id, accept.re - 1, 1)[0];
  if (!review && result?.kind !== "result") return;
  const names = { from: partyName(core, t.from), to: partyName(core, t.to) };
  const by = ctxSourceId(review ? t.to : t.from);
  const x = { uid: issuerOf(core, t), thread: t, ...(result ? { result } : {}), accept, topic };
  const out = await aop.run(core, "thread.result.writeback", x, writebackCore({ names, by, now }));
  const patch = { ...(out.story !== undefined ? { story: out.story } : {}), ...(out.delivery ? { delivery: out.delivery } : {}), ...(out.acceptance ? { acceptance: out.acceptance } : {}) };
  if (!Object.keys(patch).length) return;
  await patchTopic(core, topic, patch, { by, name: review ? names.to : names.from, writer: review ? "review" : "agent" }, now).catch((e: unknown) => console.error(`协作 ${t.id} 写回议题卡失败:`, e));
}

/** 移交线程接收方 ack 后换负责人 (切点 thread.transfer.owner, #2501): 负责人换成接收方, parent 记发起方。 */
async function transferOwner(core: Core, t: Thread, now: number): Promise<void> {
  const topic = core.chats.topics.get(t.topic);
  if (!topic) return;
  const from = ctxSourceId(t.from);
  const to = ctxSourceId(t.to);
  const owner = topic.owner;
  const x = { uid: issuerOf(core, t), thread: t, topic, ...(owner ? { owner } : {}), from, to, toName: partyName(core, t.to), now };
  const out = await aop.run(core, "thread.transfer.owner", x, transferOwnerCore);
  if (!out.owner) {
    if (out.why) console.warn(`协作 ${t.id} 移交没换负责人: ${out.why}`);
    return;
  }
  await patchTopic(core, topic, { owner: out.owner }, { by: to, name: x.toName }, now).catch((e: unknown) => console.error(`协作 ${t.id} 移交换负责人失败:`, e));
}

/** thread.inbox: 发给我还没送达的, 按线程与 seq; request 在我回 ack 前一直在, 别的这次取到就算送达。 */
export function takeInbox(core: Core, g: CtxGrant): ThreadInbox {
  const s = store(core);
  const got = s.pending(g.id, THREAD_INBOX_MAX + 1);
  const more = got.length > THREAD_INBOX_MAX;
  const list = got.slice(0, THREAD_INBOX_MAX);
  const threads = new Map<string, Thread>();
  for (const e of list) if (!threads.has(e.thread)) threads.set(e.thread, s.get(e.thread)!);
  for (const [id, t] of threads) {
    const mine = list.filter((e) => e.thread === id && !(e.kind === "request" && t.state === "requested"));
    if (mine.length) s.seen(g.id, id, Math.max(...mine.map((e) => e.seq)));
  }
  return { entries: list.map((e) => { const t = threads.get(e.thread)!; return { ...e, mode: t.mode, topic: t.topic, peer: partyName(core, e.from) }; }), more };
}

/** who: 经令牌读的; 升级收件人 (不是线程一方) 读过就算已读 (#2545), 一方的送达仍只看信箱。 */
export function readThread(core: Core, t: Thread, after: number, who?: string): ThreadRead {
  const s = store(core);
  if (who && who !== t.from && who !== t.to) s.seen(who, t.id, t.seq);
  return { thread: viewOf(core, t), entries: s.entries(t.id, after, THREAD_PAGE_MAX) };
}

export function listThreads(core: Core, topic: number): ThreadList {
  const s = store(core);
  return { threads: s.ofTopic(topic, THREAD_PAGE_MAX).map((t) => viewOf(core, t)), escalations: s.escalations(topic, THREAD_PAGE_MAX).map((e) => escView(core, e)) };
}

export const threadById = (core: Core, id: string): Thread | null => store(core).get(id);

// 接力超深 (切点 ctx.hop.overflow): 同一条群消息只记一次; 内存里记最近的, 库里的唯一键兜底
const overflowSeen = new Set<number>();
const OVERFLOW_MEM = 512;

/** firesCore 因 hop 超限没触发时调: 影子期断链照旧, 账本记 escalate hop, 议题里留一条系统提示。 */
export function hopOverflow(core: Core, g: CtxGrant, ev: Envelope, hop: number, max: number): void {
  if (overflowSeen.has(ev.seq)) return;
  if (overflowSeen.size >= OVERFLOW_MEM) overflowSeen.clear();
  overflowSeen.add(ev.seq);
  void overflowRun(core, g, ev, hop, max).catch((e: unknown) => console.error("接力超深记账失败:", e));
}

async function overflowRun(core: Core, g: CtxGrant, ev: Envelope, hop: number, max: number): Promise<void> {
  const ref = ev.kind === "event" ? ev.data.thread : undefined;
  const thread = ref ? threadById(core, ref.id) ?? undefined : undefined;
  const topic = ev.topic ?? 0;
  const x = { grant: g, ev, hop, max, ...(thread ? { thread } : {}) };
  const out = await aop.run(core, "ctx.hop.overflow", x, async () => ({ escalate: true, ...(topic ? { notice: HOP_OVERFLOW_TEXT(max) } : {}), mentions: [] as string[] }));
  if (!out.escalate) return;
  const all = thread ? await escalateTo(core, thread, "hop") : [];
  const room = groupOf(ev) ?? "";
  const rec = store(core).escalate(`hop:${ev.seq}`, { why: "hop", at: Date.now(), room, topic, seq: ev.seq, hop, ...(thread ? { thread: thread.id } : {}), ...(all[0] ? { to: all[0] } : {}), ...(all.length > 1 ? { rcpts: all } : {}), shadow: true });
  if (rec && out.notice && topic) await postInTopic(core, null, room, topic, out.notice, { mentions: out.mentions, hop: 0, line: true });
}

/** ctx ask 的别名 (只问不落议题): 发出后记成一条不挂议题的会诊线程, id 由 messageId 定。 */
export function askOpened(core: Core, g: CtxGrant, r: CtxDispatched, text: string, now = Date.now()): void {
  const s = store(core);
  const id = ASK_PREFIX + r.messageId;
  if (s.get(id)) return;
  const packet = { goal: text.slice(0, 2000), acceptance: [], done_so_far: "", decisions: [], open_questions: [], artifacts: [], constraints: [], grants: [] };
  const to = `${GW_PREFIX}${r.gateway}/${r.agentId}`;
  s.put({ id, topic: 0, mode: "consult", from: g.id, to, state: "requested", seq: 1, round: 1, hop: 1, packet, at: now, last: now });
  s.add({ kind: "request", packet, thread: id, seq: 1, from: g.id, at: now }, to);
}

/** ask 的回复到了: 记成该线程的 answer (只记一次)。 */
export function askAnswered(core: Core, messageId: string, text: string | undefined, now = Date.now()): void {
  const s = store(core);
  const t = s.get(ASK_PREFIX + messageId);
  if (!t || !text || t.state === "answered") return;
  s.add({ kind: "answer", re: 1, text, thread: t.id, seq: t.seq + 1, from: t.to, at: now }, t.from);
  s.put({ ...t, state: "answered", seq: t.seq + 1, last: now });
}
