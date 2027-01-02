import { CAP_AGENT_GATEWAY, CTX_BRIDGE_TIMEOUT_MS, CTX_WORK_SHOW_MS, IDLE_SOURCE, TURN_PROBE_TTL_MS, ctxSourceId, gatewayProbe, gatewayRunAt, isNudgeNote, nudgeCore, nudgeNote, turnStateOf, type CtxGrant, type Envelope, type NudgeFacts, type TurnProbe } from "@hx-aioa/protocol";
import { messageInput } from "../api-events";
import { aop } from "../aop/run";
import { isBotSource, senderUid } from "../bots";
import type { CloudAgentHub } from "../cloud-agent/plugin";
import type { Core } from "../core";
import { eventText } from "../event-text";
import { capOn } from "../plugins/caps";
import { hintRoute } from "../rules/engine";
import { forwardMention } from "./grant-points";
import { botName } from "./mention";
import { pushMention } from "./mention-status";
import { receiptTo } from "./receipt";
import { postTurn } from "./send";
import type { Bridge } from "./store";
import { TURN_KEY, ownSessions, postInTurn, titleOf, turnAnchor } from "./supplement";
import { loadTurn } from "./turn-store";

// 在忙时拦下 Agent 催促 (#2350 P4): 令牌来源的 @ 遇它在本群的回合在忙 (turnStateOf) 不转发, 插进回合卡时间线并当场回状态行; 回合落定后经切点 agent.mention.nudge 把有新内容的合成一条转过去
const POINT = "agent.mention.nudge";
const ROUTE = hintRoute("quiet", IDLE_SOURCE.name);
const OPEN = new Set<Bridge["state"]>(["forwarded", "watching", "queued"]);
// 合成转发的那条跳过拦截; 同一回合卡同时只放一次
const releasing = new Set<string>();
const releasingCards = new Set<string>();
// 拦下的: 令牌 id | seq -> 插进的那一回合 (投递状态先看它, DO 重启后回卡上找)
const held = new Map<string, number>();
// 按需核实网关 (令牌 id | 群): 结论管 TURN_PROBE_TTL_MS
const probes = new Map<string, TurnProbe>();
const keyOf = (gid: string, n: number | string): string => `${gid}|${n}`;

// seq (#2403): 判在忙时它开着的那一回合 (转发记录的 seq), 插完再核一次它是不是已经落定
export type NudgeHold = { facts: NudgeFacts; anchor: number; seq: number };

/** 它在本群开着的最新一回合 (排队, 等回调, 盯梢), 不算 skip 那条; 读工作状态同一份窗口 (内存), 不另读库。 */
function openTurn(core: Core, gid: string, room: string, skip: number, now: number): Bridge | null {
  const rows = core.ctx.store.bridgeRoom(room, now - CTX_BRIDGE_TIMEOUT_MS - CTX_WORK_SHOW_MS, now - CTX_WORK_SHOW_MS);
  return rows.filter((r) => r.gid === gid && r.seq !== skip && OPEN.has(r.state)).reduce<Bridge | null>((a, r) => (!a || r.at > a.at ? r : a), null);
}

/** 问一次网关这个群的对话还在不在跑 (心跳超过 2 分钟又要据此决定时才问); 不知道对话或取不到算没问到, 列表里缺它或没状态只记问到 (#2403 三态, 不当成停了; Loai 判据见 gatewayRunAt)。 */
async function probeOf(core: Core, g: CtxGrant, room: string, now: number): Promise<TurnProbe> {
  const k = keyOf(g.id, room), hit = probes.get(k);
  if (hit && now - hit.at < TURN_PROBE_TTL_MS) return hit;
  const t = g.target, s = t && ownSessions(g) ? core.ctx.store.session(g.id, room) : null;
  const acc = s?.accountId ?? t?.accountId, pid = s ? s.projectId : t?.projectId;
  const svc = t && acc && pid ? capOn<CloudAgentHub>(core, CAP_AGENT_GATEWAY, g.uid)?.of(g.uid) : undefined;
  const { list, run } = svc && t ? await gatewayRunAt(svc, t.gateway, acc, pid) : { list: null, run: "unknown" as const };
  const p = gatewayProbe(list, run, now);
  probes.set(k, p);
  return p;
}

const nameOf = (core: Core, ev: Envelope): string => ev.source.name || core.ctx.store.grant(ev.source.id.replace(/^ctx:/, ""))?.name || ev.source.id;

/** 这条 @ 要不要按催促判: 令牌来源 (Agent, 巡检) 且它在本群有开着的回合时给事实 (心跳旧了先核实), 人发的与它闲着时给 null。 */
export async function nudgeOf(core: Core, g: CtxGrant, room: string, seq: number, now = Date.now()): Promise<NudgeHold | null> {
  if (releasing.has(keyOf(g.id, seq))) return null;
  const ev = await core.store.bySeq(seq);
  const row = ev && isBotSource(ev.source) ? openTurn(core, g.id, room, seq, now) : null;
  if (!ev || !row) return null;
  let turn = turnStateOf(row, {}, now);
  if (turn.verify) turn = turnStateOf(row, { probe: await probeOf(core, g, room, now) }, now);
  const anchor = await turnAnchor(core, g, row.seq, TURN_KEY);
  const to = receiptTo(core, g, await core.store.bySeq(anchor), now);
  return { anchor, seq: row.seq, facts: { from: { id: ev.source.id, name: nameOf(core, ev), receipt: to?.id === ev.source.id }, turn, name: await botName(core, g, room), now } };
}

/** 拦下: 插进那一回合卡的时间线 (标催促, 未转发, 落库), 有状态行就以调度提醒身份静音 @ 发 @ 的 Agent (同议题), 推投递状态。 */
export async function holdNudge(core: Core, g: CtxGrant, room: string, seq: number, h: NudgeHold, line: string): Promise<void> {
  const ev = await core.store.bySeq(seq);
  if (!ev) return;
  held.set(keyOf(g.id, seq), h.anchor);
  const sid = ctxSourceId(g.id), key = `${TURN_KEY}${h.anchor}`;
  const cards = await loadTurn(core, { grant: g, room, sid, key });
  const head = { title: cards[0]?.card.face?.title || titleOf(await core.store.bySeq(h.anchor)), who: sid, src: h.anchor };
  // hold (#2403): 没转发的催促只记在时间线上, 卡已落定时不翻回工作中
  await postTurn(core, g, room, key, { op: "insert", seq, by: h.facts.from.name, text: nudgeNote(eventText(ev)), at: ev.ts, hold: true }, head, h.anchor, Date.now(), { durable: true });
  await settledMeanwhile(core, g, room, h);
  const input = line ? messageInput({ text: line }) : null;
  if (input && typeof input !== "string") await core.pipeline.fromInput({ ...input, channel: room, mentions: [ev.source.id], ...(ev.topic ? { topic: ev.topic } : {}) }, { source: { ...IDLE_SOURCE }, sourceInfo: null }, ROUTE);
  void pushMention(core, g.id, room, seq);
}

/**
 * 判在忙到插进卡之间那一回合落定了 (#2403, 落定写卡与改转发记录之间, 或回合落定后才插): 卡上要么是刚开出来只装着这句的工作中卡, 要么落定后放催促那一步已经跑过没看到它;
 * 这里补上: 卡按那一回合的结果落定 (同一回合里别的转发还开着就不落, 同 postInTurn), 再放一次拦下的话 (放过的不再放)。回合还开着什么也不做, 落定时照常放。
 */
async function settledMeanwhile(core: Core, g: CtxGrant, room: string, h: NudgeHold): Promise<void> {
  const b = core.ctx.store.bridgeOf(g.id, h.seq);
  if (!b || OPEN.has(b.state)) return;
  await postInTurn(core, g, room, b.seq, async (s) => titleOf(await core.store.bySeq(s)), TURN_KEY, { op: "settle", state: b.state === "failed" ? "error" : "done" });
  await releaseNudges(core, b);
}

/** 投递状态 (agent.mention.status 的 core 用): 这条是在忙时拦下的; 内存没有时回它之前那一回合的卡上找。 */
export async function nudgeHeld(core: Core, g: CtxGrant, room: string, ev: Envelope): Promise<boolean> {
  if (held.has(keyOf(g.id, ev.seq))) return true;
  const prev = isBotSource(ev.source) ? core.ctx.store.bridgeBefore(g.id, room, ev.seq) : null;
  if (!prev) return false;
  const anchor = await turnAnchor(core, g, prev.seq, TURN_KEY);
  return (await loadTurn(core, { grant: g, room, sid: ctxSourceId(g.id), key: `${TURN_KEY}${anchor}` })).some((s) => s.card.parts.some((p) => isNudgeNote(p) && p.type === "note" && p.ins === ev.seq));
}

/** 回合落定后 (turnSettled 调): 那一回合卡上拦下的话经切点 agent.mention.nudge, 有新内容的合成一条以最后一条的 seq 转给它; 已放过 (留下的有了转发记录) 不再放, 纯催丢弃。 */
export async function releaseNudges(core: Core, b: Pick<Bridge, "gid" | "seq" | "room">, now = Date.now()): Promise<void> {
  const g = core.ctx.store.grant(b.gid);
  if (!g || g.expires <= now) return;
  const anchor = await turnAnchor(core, g, b.seq, TURN_KEY);
  const ck = keyOf(g.id, `${b.room}#${anchor}`);
  if (releasingCards.has(ck)) return;
  releasingCards.add(ck);
  try {
    const slots = await loadTurn(core, { grant: g, room: b.room, sid: ctxSourceId(g.id), key: `${TURN_KEY}${anchor}` });
    const seqs = [...new Set(slots.flatMap((s) => (s.ev.deleted ? [] : s.card.parts.flatMap((p) => (isNudgeNote(p) && p.type === "note" && p.ins ? [p.ins] : [])))))];
    if (!seqs.length || seqs.some((s) => core.ctx.store.bridgeOf(g.id, s))) return;
    seqs.forEach((s) => held.delete(keyOf(g.id, s)));
    const evs = (await Promise.all(seqs.map((s) => core.store.bySeq(s)))).filter((e): e is Envelope => !!e && !e.deleted);
    if (!evs.length) return;
    const items = evs.map((e) => ({ seq: e.seq, from: e.source.id, name: nameOf(core, e), text: eventText(e) }));
    const out = await aop.run(core, POINT, { grant: g, channel: b.room, seq: anchor, items }, async (y) => nudgeCore(y.items));
    const last = evs.filter((e) => out.keep.includes(e.seq)).at(-1);
    if (!last || !out.text.trim()) return;
    releasing.add(keyOf(g.id, last.seq));
    try {
      await forwardMention(core, { grant: g, channel: b.room, seq: last.seq, by: senderUid(core, last) ?? "", text: out.text });
    } finally {
      releasing.delete(keyOf(g.id, last.seq));
    }
  } finally {
    releasingCards.delete(ck);
  }
}
