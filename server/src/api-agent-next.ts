import {
  AGENT_TRIGGER_MAX,
  PATH_AGENT_PLAN,
  PLAN_DEFAULT_TZ,
  replanDue,
  HANDLED_SET_MAX,
  HEADER_SKILL,
  MENTION_AGENT_PREFIX,
  MENTION_ALL,
  PATH_AGENT_DONE,
  PATH_AGENT_NEXT,
  PATH_AGENT_TRIGGER,
  TRIGGER_TZ_MAX,
  isTimeZone,
  parseSkillHeader,
  type AgentDoneResult,
  type AgentNext,
  type AgentTrigger,
  type ChatAgent,
  type Envelope,
  type MentionDelivery,
  type MentionDeliveryState,
  type Scope,
  MENTION_REASON,
  PATROL_RELAY_MS,
  pollRelays,
  pollTaskTitle,
} from "@hx-aioa/protocol";
import { LEFT_MAX, advance, cursorOf, isHuman, parseEvery, pendingOf, sameCursor, type Cursor } from "./agent-cursor";
import { agentOfKey } from "./agent-sync";
import { withTurn } from "./ctx/turn-view";
import { pushMention } from "./ctx/mention-status";
import { briefOf, expiredOf, putAgent } from "./agent-want";
import { treeSha } from "./space/service";
import { agentByKey } from "./api-chats";
import { notePoll, touchAgent } from "./api-presence";
import { CODE_SKILL_EXPIRED, FLAG_ON, GET, POST, QUERY_BRIEF, QUERY_MEMORY, QUERY_START, QUERY_UPDATE } from "./constants";
import { type Core, type Principal, type ReqCtx, type Route, route } from "./core";
import { fail, json, readJson } from "./http";
import { sayPart } from "./prompts/book";
import { plan } from "./api-agent-plan";
import { refillFor } from "./api-feed-refill";
import { deliverTrigger, workspacesFor } from "./ctx/grant-points";
import { dropSelfMention } from "./ctx/service";
import { say } from "./prompts/book";
import { senderUid } from "./bots";
import { eventText } from "./event-text";
import { groupOf } from "./store";
import { viaOp } from "./aop/op";
import { legacyMeter } from "./legacy-use";

// 云 Agent 一轮的服务端接口 (docs/design/agent-skill.md 实现契约): next, done, trigger, 以及 POST /messages 的 covers
const SEND_SCOPE: Scope = "messages:send";
const PATROL_PROMPT = "agent-patrol-mention";
const ERR_SEQS = `seqs 必须是正整数数组, 最多 ${HANDLED_SET_MAX} 个`;

const withCursor = (a: ChatAgent, c: Cursor): ChatAgent => {
  const { handledSet: _s, ...rest } = a;
  return { ...rest, handled: c.handled, ...(c.handledSet.length ? { handledSet: c.handledSet } : {}) };
};

// 消息 @ 了这个 Agent 或全体 (#131)
const mentions = (ev: Envelope, keyId: string) => (ev.mentions ?? []).some((m) => m === MENTION_ALL || m === MENTION_AGENT_PREFIX + keyId);

async function next(c: ReqCtx): Promise<Response> {
  const { channel, agent } = agentByKey(c);
  const now = Date.now();
  const have = parseSkillHeader(c.req.headers.get(HEADER_SKILL)) ?? agent.skills;
  const dead = expiredOf(c.core, agent, have, now);
  const q = c.url.searchParams;
  // hxaioa update 过期后也要拿到简报才能自己更新, 但不给待处理消息 (#166)
  const updating = q.get(QUERY_UPDATE) === FLAG_ON;
  if (dead && !updating) return fail(409, sayPart(c.core.prompts, "api-errors", "expired", { version: dead.version, until: dead.until }), CODE_SKILL_EXPIRED);
  notePoll(c.core, c.who, channel);
  const cur = await cursorOf(c.core, channel, agent);
  const start = q.get(QUERY_START) === FLAG_ON;
  // 游标第一次初始化, 本轮开始时间与重算后的触发次数合成一次写
  if (agent.handled === undefined || start) {
    putAgent(c.core, channel, agent.keyId, (a) => ({
      ...(a.handled === undefined ? withCursor(a, cur) : a),
      ...(start ? { lastRun: now, ...(a.plan ? { plan: { ...a.plan, runs: a.plan.runs + 1 } } : {}) } : {}),
    }));
  }
  await c.core.chats.feed.load(c.core);
  const meta = c.core.chats.chat(channel);
  const fresh = meta?.agents?.find((a) => a.keyId === agent.keyId) ?? agent;
  const brief = meta ? briefOf(c.core, meta, fresh, have, now) : null;
  // 群映射的全部工作区 (#700), 让它按任务自己挑
  const workspaces = await workspacesFor(c.core, { channel });
  // 补货 (#896) 按这一轮开始前的 lastRun 算
  const refill = dead ? undefined : refillFor(c.core, channel, agent);
  const body: AgentNext = {
    pending: dead ? [] : (await pendingOf(c.core, channel, cur)).map((ev) => withTurn(c.core, mentions(ev, agent.keyId) ? { ...ev, mentioned: true as const } : ev, now)),
    head: await c.core.store.head(),
    cursor: cur.handled,
    briefVersion: brief?.version ?? "",
    ...(brief && q.get(QUERY_BRIEF) !== brief.version ? { brief } : {}),
    ...(q.get(QUERY_MEMORY) === FLAG_ON ? { memory: c.core.chats.memory(agent.sourceId).text } : {}),
    ...(fresh.trigger && replanDue(fresh.plan?.at, now, fresh.trigger.tz ?? PLAN_DEFAULT_TZ) ? { replan: true as const } : {}),
    ...(workspaces ? { workspaces } : {}),
    ...(refill ? { refill } : {}),
    files: { sha: treeSha(c.core, channel) },
  };
  return json(body);
}

function parseSeqs(raw: unknown): number[] | string {
  if (!Array.isArray(raw) || raw.length > HANDLED_SET_MAX || !raw.every((s) => Number.isSafeInteger(s) && s > 0)) return ERR_SEQS;
  return raw as number[];
}

/** 记为已处理并推进游标; 游标与集合只在变化时写。超过当前 head 的 seq 不收。 */
export async function markDone(core: Core, channel: string, keyId: string, seqs: number[]): Promise<AgentDoneResult> {
  const agent = core.chats.chat(channel)?.agents?.find((a) => a.keyId === keyId);
  if (!agent) return { cursor: 0, left: 0 };
  const head = await core.store.head();
  const from = await cursorOf(core, channel, agent);
  const to = await advance(core, channel, from, seqs.filter((s) => s <= head));
  if (agent.handled === undefined || !sameCursor(from, to)) putAgent(core, channel, keyId, (a) => withCursor(a, to));
  // 被 @ 的那几条变成已送达 (#1169): 推给发 @ 的人, 两端不再定时问
  if (!sameCursor(from, to)) for (const s of seqs) void pushMention(core, MENTION_AGENT_PREFIX + keyId, channel, s);
  return { cursor: to.handled, left: (await pendingOf(core, channel, to, LEFT_MAX)).length };
}

async function done(c: ReqCtx): Promise<Response> {
  const { channel, agent } = agentByKey(c);
  const seqs = parseSeqs(((await readJson(c.req)) as { seqs?: unknown } | undefined)?.seqs);
  if (typeof seqs === "string") return fail(400, seqs);
  touchAgent(c.core, agent.keyId);
  return json(await markDone(c.core, channel, agent.keyId, seqs));
}

async function trigger(c: ReqCtx): Promise<Response> {
  const { channel, agent } = agentByKey(c);
  const raw = (await readJson(c.req)) as { expr?: unknown; tz?: unknown } | undefined;
  const expr = typeof raw?.expr === "string" ? raw.expr.trim() : "";
  if (!expr || expr.length > AGENT_TRIGGER_MAX) return fail(400, `需要 {"expr": "定时表达式"}, 最多 ${AGENT_TRIGGER_MAX} 字`);
  const tz = raw?.tz === undefined || raw.tz === "" ? agent.trigger?.tz : raw.tz;
  if (tz !== undefined && (typeof tz !== "string" || !isTimeZone(tz))) return fail(400, `tz 必须是 IANA 时区名, 如 Asia/Shanghai, 最多 ${TRIGGER_TZ_MAX} 字`);
  touchAgent(c.core, agent.keyId);
  if (agent.trigger?.expr === expr && agent.trigger.tz === tz) return json({ trigger: agent.trigger });
  // cron 与间隔写法都按原样记下; every 只给旧客户端推算用
  const every = parseEvery(expr);
  const t: AgentTrigger = { expr, ...(every ? { every } : {}), at: Date.now(), ...(tz ? { tz } : {}) };
  putAgent(c.core, channel, agent.keyId, (a) => ({ ...a, trigger: t }));
  return json({ trigger: t });
}

/** POST /messages 的 covers: 发送前校验 (只给定时巡群的云 Agent), 返回要记的 seq 或错误文字。 */
export function coversOf(core: Core, who: Principal, raw: unknown): { channel: string; keyId: string; seqs: number[] } | string | null {
  if (raw === undefined) return null;
  const hit = who.owner ? null : agentOfKey(core, who.key.id);
  if (!hit) return "covers 只给群里接入的 Agent 用";
  const seqs = parseSeqs(raw);
  return typeof seqs === "string" ? `covers: ${seqs}` : { channel: hit.meta.channel, keyId: hit.agent.keyId, seqs };
}

/** 落库后 (#752): 人发的消息 @ 了本群的定时巡群 Agent, 逐个过切点 agent.trigger.deliver; 接了就记为已处理, 下一轮 next 不再给; 没接或出错照旧等下一轮。 */
export async function relayMentions(core: Core, ev: Envelope): Promise<void> {
  const keys = [...new Set((ev.mentions ?? []).filter((m) => m.startsWith(MENTION_AGENT_PREFIX)).map((m) => m.slice(MENTION_AGENT_PREFIX.length)))];
  const channel = keys.length && isHuman(ev) ? groupOf(ev) : null;
  const meta = channel ? core.chats.chat(channel) : null;
  if (!channel || !meta?.agents?.length) return;
  const by = senderUid(core, ev) ?? "";
  const u = by ? core.users.get(by) : null;
  const from = u ? u.display || u.name : ev.source.name;
  const others = (ev.mentions?.length ?? 0) > 1;
  for (const agent of meta.agents.filter((a) => keys.includes(a.keyId))) {
    const text = dropSelfMention(eventText(ev), agent.name, others);
    const title = pollTaskTitle(agent);
    const prompt = say(core.prompts, PATROL_PROMPT, { title, from, room: meta.title || channel, text, seq: String(ev.seq) });
    try {
      if ((await deliverTrigger(core, { agent, channel, seq: ev.seq, by, text, title, prompt })).handled) await markDone(core, channel, agent.keyId, [ev.seq]);
    } catch (e) {
      console.warn("定时巡群转发失败, 等下一轮:", e);
    }
  }
}

/** 定时巡群的 @ 投递状态 (#752, 切点 agent.mention.status 的 core): 已记为已处理 (转进对话或某一轮处理过) 是已送达; 否则等它来取, 接了网关账号且刚发的写正在转, 其余写下一轮巡群。 */
export async function pollStatus(core: Core, x: { id: string; channel: string; seq: number }): Promise<MentionDelivery> {
  const keyId = x.id.slice(MENTION_AGENT_PREFIX.length);
  const a = core.chats.chat(x.channel)?.agents?.find((y) => y.keyId === keyId);
  const out = (state: MentionDeliveryState, reason?: string): MentionDelivery => ({ id: x.id, name: a?.name ?? keyId, state, ...(reason ? { reason } : {}) });
  if (!a) return out("failed", MENTION_REASON.gone);
  const cur = await cursorOf(core, x.channel, a);
  if (x.seq <= cur.handled || cur.handledSet.includes(x.seq)) return out("delivered");
  const ev = await core.store.bySeq(x.seq);
  return out("waiting", pollRelays(a) && ev && Date.now() - ev.ts < PATROL_RELAY_MS ? MENTION_REASON.relaying : MENTION_REASON.patrol);
}

export const AGENT_NEXT_ROUTES: Route[] = [
  route(GET, PATH_AGENT_NEXT, SEND_SCOPE, legacyMeter("next", viaOp("patrol.next", next))),
  route(POST, PATH_AGENT_DONE, SEND_SCOPE, legacyMeter("done", viaOp("patrol.done", done))),
  route(POST, PATH_AGENT_TRIGGER, SEND_SCOPE, legacyMeter("trigger", viaOp("patrol.trigger", trigger))),
  route(POST, PATH_AGENT_PLAN, SEND_SCOPE, viaOp("patrol.plan", plan)),
];
