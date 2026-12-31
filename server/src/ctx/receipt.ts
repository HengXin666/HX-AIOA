import { CTX_MENTION_PREFIX, CTX_SOURCE_TYPE, SETTING_TURN_GATE, TURN_GATE_BY, TURN_GATE_MAX, ctxAgentMode, ctxSourceId, declineOf, turnGateAsk, turnGateMark, turnGateMissing, turnDelivery, withTail, TURN_NO_DELIVERY, TURN_SETTLE_CAUSE_LABEL, type TurnSettleCause, type CtxGrant, type DispatchFailKind, type Envelope, type TurnReceiptFrom } from "@hx-aioa/protocol";
import { budgetTurn } from "./budget";
import { messageInput } from "../api-events";
import { eventText } from "../event-text";
import { hopOf, isBotSource, senderUid } from "../bots";
import { refOf } from "../chat";
import type { Core } from "../core";
import { joinOnSend } from "../projects/sync";
import { groupOf } from "../store";
import { flowSettled } from "../workflow/flow-run";
import { aop } from "../aop/run";
import { stable } from "../schema";
import { CTX_TEXT_MAX } from "./constants";
import { turnRoute } from "./send";
import { turnCard } from "./turn-store";
import { ctxSource } from "./mention";
import type { Bridge } from "./store";
import { TURN_KEY, turnOutput } from "./supplement";
import { CtxReader } from "./view";
import { turnSegs } from "./turn-view";
import { noteFail } from "./dispatch-fail";
import { syncBridge } from "./bridge-sync";
import type { BridgeVps } from "./bridge-vps";
import { handoffSettled } from "./handoff-quant";

// 回合回执 (#1209): 桥接回合落定时以桥接 Agent 身份 @ 派活的 Agent 一次 (人起的回合不发, #1784), 并进回合卡尾部; 同状态重复落定不重发, 判出错后迟到成功 (#790) 再补一次已完成
export const RECEIPT_KEY = "rcpt:";
const POINT = "agent.turn.receipt";
const REPLY_MAX = 300;
const MINUTE_MS = 60_000;
// 落定不等于完成 (#2422): 回执写已停下与落定原因; 看板上进行中的活由待办插件改待验收 (出错改挂起), 完成只由验收路径写
const STATE_TEXT = { done: "已停下", error: "出错" } as const;
const BOARD_LINE = { done: "看板已由进行中改待验收", error: "看板已由进行中改挂起" } as const;

export const RECEIPT_STATES = ["done", "error"] as const;
export type ReceiptState = (typeof RECEIPT_STATES)[number];
const keyOf = (state: ReceiptState, seq: number) => `${RECEIPT_KEY}${state}:${seq}`;
export const receiptKey = (gid: string, seq: number, state: ReceiptState): string => `${CTX_MENTION_PREFIX}${gid}|${keyOf(state, seq)}`;

/** 起回合那条是谁发的: 人给账号 id, 外接令牌给 ctx:<id> 并按它的模式分读写 / 桥接 / 只读; 认不出 (系统, 插件) 给 null。 */
export function receiptFrom(core: Core, ev: Envelope): TurnReceiptFrom | null {
  if (isBotSource(ev.source)) {
    if (ev.source.type !== CTX_SOURCE_TYPE || !ev.source.id.startsWith(CTX_MENTION_PREFIX)) return null;
    const g = core.ctx.store.grant(ev.source.id.slice(CTX_MENTION_PREFIX.length));
    if (!g) return null;
    const mode = ctxAgentMode(g);
    return { id: ev.source.id, name: g.name, kind: mode === "readwrite" ? "agent" : mode === "bridge" ? "bridge" : "readonly" };
  }
  const uid = senderUid(core, ev);
  const u = uid ? core.users.get(uid) : null;
  return uid && u ? { id: uid, name: u.display || u.name, kind: "user" } : null;
}

// 只有链接的一段 (PR / issue 链接列表) 不当最后一段回复, 取它前面最后一段正文
const LINK = String.raw`(?:\[[^\]]*\]\([^)\s]+\)|<?https?://\S+?>?)`;
const LINK_LINE = new RegExp(String.raw`^(?:[-*+]\s+|\d+\.\s+)?${LINK}(?:[\s,，、;；]+${LINK})*[\s,，、;；.。]*$`);
export const receiptProse = (text: string): boolean => text.split("\n").some((l) => !!l.trim() && !LINK_LINE.test(l.trim()));

/** 这一回合落定时该收回执的人, 落定发回执与观测的分母同一判据: 令牌在 at 时已结束, 原消息没了或不在群里, 原消息就是回执 (回执起的回合, 两个桥接 Agent 互派不来回 @), 认不出起回合的人或就是它自己, 都给 null。 */
export function receiptTo(core: Core, g: Pick<CtxGrant, "id" | "expires">, ref: Envelope | null | undefined, at: number): TurnReceiptFrom | null {
  if (g.expires <= at || !ref || ref.deleted || !groupOf(ref) || isReceipt(ref)) return null;
  const f = receiptFrom(core, ref);
  return f && f.id !== `${CTX_MENTION_PREFIX}${g.id}` ? f : null;
}

/** 回执只给派活的 Agent (#1784): 人在群里看得到回合卡本身, 不再 @ 他, 不推送; 落定发回执与观测的分母同一判据。 */
export const receiptWanted = (f: TurnReceiptFrom | null | undefined): f is TurnReceiptFrom => !!f && f.kind !== "user";

/** 这条是回执: 单发的回执消息, 或带着回执 @ 的回合卡 (#22166 插件把回执并进落定那条)。 */
export const isReceipt = (ev: Envelope): boolean => !!ev.dedupeKey?.split("|").pop()?.startsWith(RECEIPT_KEY) || (ev.kind === "event" && !!ev.data.rcpt);

/** 接着一条消息回帖时它占的接力深度 (#33421): 回执沿用起回合那条的深度, 是对派活方自己那条 @ 的答复, 接着它不再加一层 (派活方续推不会每轮深一层); 别的同 hopOf。 */
export const answerHop = (ev: Envelope | null | undefined): number => (ev && isReceipt(ev) ? Math.max(0, hopOf(ev) - 1) : hopOf(ev));

const clip = (s: string) => (s.length > REPLY_MAX ? `${s.slice(0, REPLY_MAX)}…` : s);

/** 切点 agent.turn.receipt 的 core:turn-receipt: 派活的 Agent (读写 / 桥接 / 只读) 收一条 @, 人与自己不收; 读写 Agent 走 ctx listen, 桥接 Agent 转进它的对话, 只读的在 ctx watch --mention-only 里看得到。 */
function coreReceipt(x: { grant: CtxGrant; state: ReceiptState; from: TurnReceiptFrom | null; reason: string; reply: string; ms: number; board: string[]; segs: number; cause?: TurnSettleCause; delivery: string[] }): { to?: string; text: string } {
  const f = x.from;
  if (!receiptWanted(f) || f.id === `${CTX_MENTION_PREFIX}${x.grant.id}`) return { text: "" };
  const head = `@${f.name} ${x.grant.name} ${STATE_TEXT[x.state]}${x.cause ? ` (${TURN_SETTLE_CAUSE_LABEL[x.cause]})` : ""} · 用时 ${Math.max(1, Math.round(x.ms / MINUTE_MS))} 分${x.segs ? ` · 共 ${x.segs} 段` : ""}`;
  const tail = x.state === "error" ? (x.reason ? `\n原因: ${x.reason}` : "") : x.reply ? `\n> ${clip(x.reply).replace(/\n/g, "\n> ")}` : "";
  const give = x.state === "done" ? `\n交付: ${x.delivery.length ? x.delivery.join(" ") : TURN_NO_DELIVERY}` : "";
  const board = x.board.length ? `\n${BOARD_LINE[x.state]}: ${x.board.map((t) => `「${t}」`).join("")}` : "";
  return { to: f.id, text: `${head}${give}${tail}${board}` };
}

/**
 * 切点 agent.turn.receipt.post 的 core: 有回合卡就把回执并进它的尾部 (#1784): 卡 @ to, data.rcpt 记收件人与状态, 正文末尾接回执文字, 按普通覆盖换新 seq 顶到群里最新;
 * 没有落定的卡 (发送就失败, 或卡还在进行中) 才单发一条引用起回合那条的; 接力深度沿用那条 (不加一层, 同 ctx sub), 同一回合同一状态只发一次。
 */
async function postReceipt(core: Core, g: CtxGrant, ref: Envelope, room: string, state: ReceiptState, to: string, text: string): Promise<boolean> {
  if (await core.store.byDedupe(receiptKey(g.id, ref.seq, state)) || !new CtxReader(core, g).sees(room)) return false;
  if (!core.rooms.member(room, g.uid)) joinOnSend(core, room, g.uid);
  const source = await ctxSource(core, g, room);
  const card = await core.store.byDedupe(`${ctxSourceId(g.id)}|${TURN_KEY}${ref.seq}`);
  if (card?.kind === "event" && !card.deleted && card.data.card && card.data.card.state !== "going") {
    const r = card.data.rcpt;
    if (r?.seq === ref.seq && r.to === to && (r.state ?? state) === state) return false;
    const summary = `${eventText(card)}\n\n${text}`.slice(0, CTX_TEXT_MAX);
    const now = Date.now();
    // 卡尾小字 (#1835): 回执也续在卡尾, 两端画在状态那一行下面, 和这次覆盖同一次写入
    const tailed = withTail(card.data.card, { at: now, text: receiptTail(core, to, state), tone: state === "done" ? "success" : "danger" });
    const next = { ...card, seq: 0, ts: now, mentions: [to], hop: hopOf(ref), data: { ...card.data, card: tailed, summary, rcpt: { seq: ref.seq, to, state } } } as Envelope;
    await core.pipeline.ingest(next, null, turnRoute(core, room));
  } else {
    const input = messageInput({ text: text.slice(0, CTX_TEXT_MAX) });
    if (typeof input === "string") return false;
    Object.assign(input, { channel: room, dedupeKey: keyOf(state, ref.seq), mentions: [to], hop: hopOf(ref), reply: refOf(ref) }, ref.topic ? { topic: ref.topic } : {});
    await core.pipeline.fromInput(input, { source }, turnRoute(core, room));
  }
  core.presence.sent(room, source.id);
  return true;
}

/** 卡尾那一行: 告诉了谁, 什么结果; 认不出收件人写 Agent。 */
function receiptTail(core: Core, to: string, state: ReceiptState): string {
  const g = to.startsWith(CTX_MENTION_PREFIX) ? core.ctx.store.grant(to.slice(CTX_MENTION_PREFIX.length)) : null;
  return `已告诉 ${g?.name ?? "Agent"}: ${STATE_TEXT[state]}`;
}

/** 回执怎么到收件人: 经切点 agent.turn.receipt.post, core 单发一条 (postReceipt)。 */
const sendReceipt = (core: Core, g: CtxGrant, ref: Envelope, room: string, state: ReceiptState, to: string, text: string): Promise<boolean> =>
  aop.run(core, "agent.turn.receipt.post", { grant: g, channel: room, seq: ref.seq, state, to, text }, async (y) => ({ posted: await postReceipt(core, y.grant, ref, y.channel, y.state, y.to, y.text) })).then((r) => r.posted);

/** 收件的 Agent 此刻挂着收这个 Agent 派活状态的订阅 (ctx sub / watch --kind op_state, #1522): 落定帧已推到, 断线重连也按快照对账, 不再落一条回执消息; 只在落定时判, 观测读记下的结论 (#1736)。 */
export async function subscribed(core: Core, from: TurnReceiptFrom | null, agent: string, room: string): Promise<boolean> {
  if (!from?.id.startsWith(CTX_MENTION_PREFIX)) return false;
  const gid = from.id.slice(CTX_MENTION_PREFIX.length);
  for (const s of await core.ctx.stream.listening()) if (s.grant.id === gid && (!s.agents || s.agents.includes(agent)) && (await s.sees(room))) return true;
  return false;
}

type Decline = { kind: DispatchFailKind; why: string; said: string };
/**
 * 明确拒接 (#1266) 或说工作区没开 (#1294) 的完成回合改记成失败: 转发记录写 failed + 原因, 自动换人据此接手。
 * 说工作区没开只是字眼 (#2024): 它的令牌自检过了就不算 (真连过压过回复字眼, #27878 误判), 也不进拒接冷却 (只有策略拒接进, 冷却 30 分钟, #2234); 两类都先规范初始化重接 (swapDeclined)。
 */
async function refused(core: Core, b: Bridge, now: number): Promise<Decline | null> {
  const said = declineOf(await turnOutput(core, b, TURN_KEY)) ?? null;
  const d = said?.kind === "no_workspace" && core.ctx.store.grant(b.gid)?.wsCheck?.ok ? null : said;
  const row = d ? core.ctx.store.bridgeOf(b.gid, b.seq) : null;
  if (!d || !row) return null;
  core.ctx.store.bridge({ ...row, state: "failed", reason: d.why, done: now });
  return d;
}

/** 落定出错记进派活没接成 (#1294): 拒接的原话链到它的回合卡, 别的链到派活那条 @。 */
async function noteTurnFail(core: Core, g: CtxGrant, b: Bridge, d: Decline | null, reason: string, now: number): Promise<void> {
  const slot = d ? await turnCard(core, g, b.room, ctxSourceId(g.id), `${TURN_KEY}${b.seq}`) : null;
  // 进行中的卡在插件后端时 seq 为 0, 链到派活那条 @
  const card = slot && slot.ev.seq > 0 ? slot.ev : null;
  const at = card ?? await core.store.bySeq(b.seq);
  const topic = at?.topic;
  await noteFail(core, g, { room: b.room, seq: card?.seq ?? b.seq, ...(topic ? { topic } : {}), reason, ...(d ? { decline: d.kind } : {}), said: d?.said ?? reason }, now);
}

/** 切点 agent.turn.gate 的 core:turn-gate (#2310): 没开或不是 Agent 派的活放行; 回复带 工作区 + 分支 或 PR / issue 链接之一放行; 都没带时退回, 退满 TURN_GATE_MAX 次放行并在回执里标未带证据。 */
function coreGate(x: { from: TurnReceiptFrom | null; reply: string; tries: number; on: boolean }): { pass: boolean; ask?: string; mark?: string } {
  if (!x.on || !receiptWanted(x.from)) return { pass: true };
  const missing = turnGateMissing(x.reply);
  if (!missing.length) return { pass: true };
  return x.tries < TURN_GATE_MAX ? { pass: false, ask: turnGateAsk(missing, TURN_GATE_MAX - x.tries - 1) } : { pass: true, mark: turnGateMark(missing) };
}

// 每回合 (令牌 id | 起回合那条 seq) 已退回几次; 只在本实例内存, 放行即删, 实例重启后从 0 再数 (门默认关, 开了最多多退几次, 不会卡死)
const gateTries = new Map<string, number>();

/** 完成门 (#2310): 回合将落定为完成时过切点 agent.turn.gate; 退回就把缺什么作为补充转回同一回合 (同一条 seq, 接着这回合干), 这次不落定不回执; 放行时给回执要加的那一行。 */
async function turnGate(core: Core, g: CtxGrant, b: Bridge, now: number): Promise<{ bounced: boolean; mark?: string }> {
  const from = receiptTo(core, g, await core.store.bySeq(b.seq), now);
  if (!receiptWanted(from)) return { bounced: false };
  const key = `${b.gid}|${b.seq}`, tries = gateTries.get(key) ?? 0;
  const on = (await core.config.settings())[SETTING_TURN_GATE] === true;
  // 门没开时不多读回合正文 (CF 行读, #767): reply 给空, core 照样放行
  const reply = on ? (await turnOutput(core, b, TURN_KEY, receiptProse)) || (await turnOutput(core, b, TURN_KEY)) : "";
  const out = await aop.run(core, "agent.turn.gate", { grant: g, channel: b.room, seq: b.seq, from, reply, tries, on }, async (y) => coreGate(y));
  if (out.pass || !out.ask) return (gateTries.delete(key), out.mark ? { bounced: false, mark: out.mark } : { bounced: false });
  gateTries.set(key, tries + 1);
  // 动态引入避开 grant-points → receipt 的环 (同 auto-swap)
  const { forwardMention } = await import("./grant-points");
  await forwardMention(core, { grant: g, channel: b.room, seq: b.seq, by: TURN_GATE_BY, text: out.ask });
  return { bounced: true };
}

/** 回合落定 (五条路径都走这里, 最后放在忙时拦下的催促 #2350): 拒绝接活的改记失败, 出错的记进派活没接成 (#1294), 推进工作流 (#819), 经切点 agent.turn.settled 让插件跟着变 (任务面板), 再经切点 agent.turn.receipt 给派活的 Agent 发回执; 发不发按 receiptTo 与 receiptWanted。 */
export async function turnSettled(core: Core, b: Bridge, settled: ReceiptState, now = Date.now(), cause?: TurnSettleCause): Promise<void> {
  const decline = settled === "done" ? await refused(core, b, now) : null;
  const refuse = decline?.why ?? "";
  const state: ReceiptState = refuse ? "error" : settled;
  const g0 = state === "done" ? core.ctx.store.grant(b.gid) : null;
  const gate = g0 ? await turnGate(core, g0, b, now).catch((e: unknown) => (console.warn("完成门没过成:", e), { bounced: false } as { bounced: boolean; mark?: string })) : { bounced: false };
  if (gate.bounced) return;
  await flowSettled(core, b, state);
  try {
    const g = core.ctx.store.grant(b.gid);
    const failWhy = refuse || (state === "error" ? (core.ctx.store.bridgeOf(b.gid, b.seq)?.reason || b.reason) : "");
    // 单任务预算 (#2424): 议题写了预算才记, 超了转 failed:budget, 之后急停门拒这个议题的派活与转发
    if (g) await budgetTurn(core, g, now).catch((e: unknown) => console.warn("预算没记上:", e));
    void handoffSettled(core, b, state, failWhy, now).catch((e: unknown) => console.warn("交接观测落定没记上:", e)); // #2420 只记不拦, 与回执并行不拖长落定
    if (g && state === "error") await noteTurnFail(core, g, b, decline, failWhy, now).catch((e: unknown) => console.warn("派活没接成没记上:", e));
    // #2234: 拒接 / 工作区未装不当终态, 马上规范初始化重接 (重接过的换人); 动态引入避开 auto-swap → dispatch 的环
    if (g && decline) await import("./auto-swap").then((m) => m.swapDeclined(core, b)).catch((e: unknown) => console.warn("拒接二次调度没成:", e));
    // 插件跟着回合落定走 (#1358, 如待办插件改挂起任务面板上的活); 内核这层什么也不做, board 是要进回执的标题
    const board = g ? (await aop.run(core, "agent.turn.settled", { grant: g, state, reason: failWhy, now, ...(cause ? { cause } : {}) }, async () => ({ board: [] as string[] })).catch((e: unknown) => (console.warn("回合落定切点失败:", e), { board: [] as string[] }))).board : [];
    const ref = await core.store.bySeq(b.seq);
    const from = g && receiptTo(core, g, ref, now);
    const room = ref && groupOf(ref);
    // 该不该回执在这里记下 (#1736 二期), 观测只认它, 不在读时按此刻订阅反推
    if (!g || !ref || !room || !from) return await noteReceiptDue(core, b.gid, b.seq, false, now);
    const reason = failWhy;
    const said = state === "done" ? (await turnOutput(core, b, TURN_KEY, receiptProse)) || (await turnOutput(core, b, TURN_KEY)) : "";
    const reply = gate.mark ? `${gate.mark}\n${said}`.trim() : said;
    const delivery = state === "done" ? turnDelivery(turnDelivery(said).length ? said : await turnOutput(core, b, TURN_KEY, (t) => turnDelivery(t).length > 0)) : [];
    const x = { grant: g, channel: room, seq: b.seq, state, from, reason, reply, ms: now - b.at, board, segs: await turnSegs(core, g, b), ...(cause ? { cause } : {}), delivery };
    const out = await aop.run(core, POINT, x, async (y) => ((await subscribed(core, y.from, y.grant.id, y.channel)) ? { text: "" } : coreReceipt(y)));
    await noteReceiptDue(core, b.gid, b.seq, !!(out.to && out.text), now);
    if (out.to && out.text) await sendReceipt(core, g, ref, room, state, out.to, out.text);
  } catch (e) {
    console.warn("回合回执没发出去:", e);
  } finally { // 在忙时拦下的催促 (#2350): 回执之后放有新内容的那条; 动态引入避开 nudge → receipt 的环
    await import("./nudge").then((m) => m.releaseNudges(core, b, now)).catch((e: unknown) => console.warn("拦下的催促没放出去:", e));
  }
}

// 该不该回执在落定时记下 (#1736 二期): 观测与每日汇总只认这份, 不在读时按此刻有没有订阅, 令牌还在不在, 原消息还在不在反推;
// 部署, 重启, 订阅断开重连都不改历史回合的分母。一回合一行 (起回合那条 @ 的 gid + seq), 同转发行 7 天留存, 在每天的令牌清理里删 (pruneGrants);
// 读按主键点查, 查到的 (含查不到) 记在本实例内存, 不在唤醒时整表读
const DUE_TABLE = "CREATE TABLE IF NOT EXISTS ctx_rcpt_due (gid TEXT NOT NULL, seq INTEGER NOT NULL, due INTEGER NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (gid, seq)) WITHOUT ROWID";
const DUE_PUT = "INSERT INTO ctx_rcpt_due (gid, seq, due, at) VALUES (?, ?, ?, ?) ON CONFLICT (gid, seq) DO UPDATE SET due = excluded.due, at = excluded.at";
const DUE_GET = "SELECT due FROM ctx_rcpt_due WHERE gid = ? AND seq = ?";
// 起记时刻: 这之后落定却没有记录的回合 (落定没走 turnSettled) 由调用方按回合本身判 (不看订阅), 之前的算 "没记判定" 不计
const MARK_FROM = "rcpt_due_from";
export const RCPT_DUE_KEEP_MS = 7 * 86_400_000;

type DueMem = { from: number; due: Map<string, boolean | null> };
const dueMem = new WeakMap<SqlStorage, DueMem>();
const dueKey = (gid: string, seq: number) => `${gid}|${seq}`;

function memOf(sql: SqlStorage, now: number): DueMem {
  let m = dueMem.get(sql);
  if (m) return m;
  sql.exec(DUE_TABLE);
  const had = stable<{ v: string }>(sql, "ctx_mark", "SELECT v FROM ctx_mark WHERE k = ?", MARK_FROM)[0]?.v;
  if (!had) sql.exec("INSERT INTO ctx_mark (k, v) VALUES (?, ?) ON CONFLICT (k) DO NOTHING", MARK_FROM, String(now));
  dueMem.set(sql, (m = { from: Number(had ?? now), due: new Map() }));
  return m;
}

/** 落定时记下这一回合该不该回执 (同一回合再落定以最后一次为准)。#23241: 那一回合在桥接叠层里就跟着它的记录存 VPS, 不写库; 不在 (或叠层存不进) 照写 ctx_rcpt_due。 */
export async function noteReceiptDue(core: Core, gid: string, seq: number, due: boolean, now = Date.now()): Promise<void> {
  const store = core.ctx.store, sql = store.sql;
  const m = memOf(sql, now);
  m.due.set(dueKey(gid, seq), due);
  if (store.vp.noteDue(gid, seq, due, now)) await syncBridge(core, store);
  else sql.exec(DUE_PUT, gid, seq, due ? 1 : 0, now);
}

function dueRow(sql: SqlStorage, m: DueMem, gid: string, seq: number, vp?: Pick<BridgeVps, "dueOf">): boolean | null {
  const k = dueKey(gid, seq);
  if (m.due.has(k)) return m.due.get(k)!;
  const held = vp?.dueOf(gid, seq); // 叠层里那一回合记着的 (#23241)
  if (held !== undefined) return held;
  const r = sql.exec<{ due: number }>(DUE_GET, gid, seq).toArray()[0];
  const v = r ? r.due === 1 : null;
  m.due.set(k, v);
  return v;
}

/** 一回合 (并成一回合的几条 @) 落定时的判定: 任一条记了应回执就是应回执; 都记了不应回执就不算; 没有记录时, 起记之后落定的给 null (落定漏走了判定, 调用方按回合本身判), 之前的给 undefined (没记判定, 不计)。 */
export function receiptDueOf(sql: SqlStorage, rows: readonly { gid: string; seq: number }[], done: number, now = Date.now(), vp?: Pick<BridgeVps, "dueOf">): boolean | null | undefined {
  const m = memOf(sql, now);
  const got = rows.map((r) => dueRow(sql, m, r.gid, r.seq, vp)).filter((v): v is boolean => v !== null);
  if (got.length) return got.some(Boolean);
  return done >= m.from ? null : undefined;
}

/** 每天清理: 过了留存的判定删掉 (与转发行同 7 天)。 */
export function pruneReceiptDue(sql: SqlStorage, now = Date.now()): void {
  sql.exec(DUE_TABLE);
  sql.exec("DELETE FROM ctx_rcpt_due WHERE at < ?", now - RCPT_DUE_KEEP_MS);
  dueMem.delete(sql);
}
