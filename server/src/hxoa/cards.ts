import {
  CTX_SOURCE_TYPE,
  PROGRESS_DEDUPE_PREFIX,
  PROGRESS_THROTTLE_MS,
  ckptHuman,
  closesIssues,
  ctxSourceId,
  issueOfBranch,
  issueOfText,
  laneDigest,
  progressText,
  sameCard,
  sessionViaOf,
  type EventInput,
  type HxoaActivity,
  type MappedAgent,
  type Mapping,
  type MappingStatus,
  type ProgressAgentEvent,
  type ProgressCard,
  type ProgressDigest,
  type ProgressEvent,
  type SourceRef,
} from "@hx-aioa/protocol";
import { randomId } from "../auth";
import type { Core } from "../core";
import { cardUpdate, issueRead, type GrantAdvices } from "../ctx/grant-points";
import { ctxSource } from "../ctx/mention";
import type { CardRow } from "./card-store";
import { roomMapping } from "./mapping-api";
import type { HxoaHub } from "./plugin";

const CARD_ID_PREFIX = "card_";

// Agent 的一次进度: 群工作区状态的一行, 加上 activity 才有的人话进度 (切点 workspace.progress.digest) 与卡点; ws 用来核对 Hark 的群映射的是不是这个工作区
export type AgentObs = MappedAgent & { ws: string; stepTitle?: string; blocker?: string; digest?: ProgressDigest };

async function sourceOf(core: Core, row: CardRow): Promise<SourceRef> {
  const g = core.ctx.store.grant(row.grant);
  return g ? ctxSource(core, g, row.channel) : { id: ctxSourceId(row.grant), name: row.card.agent, type: CTX_SOURCE_TYPE };
}

/**
 * 卡片发进群: 同一张卡用同一个 dedupeKey, 换内容时同一个消息 id 重发; 旧客户端看到一行 "#12 标题 · 在做 · 第 2/3 步"。
 * 响不响交给规则引擎 (推送切点): 新卡照群消息, 换内容是 "同一事件更新" 静默。
 */
async function post(core: Core, row: CardRow): Promise<void> {
  const input: EventInput = { kind: "event", channel: row.channel, dedupeKey: PROGRESS_DEDUPE_PREFIX + row.id, data: { title: progressText(row.card), severity: "info", progress: row.card } };
  await core.pipeline.fromInput(input, { source: await sourceOf(core, row) });
}

export type NewCard = Omit<CardRow, "id" | "created" | "wrote" | "dirty" | "done">;

/** 开一张卡并发进群。 */
export async function openCard(core: Core, hub: HxoaHub, c: NewCard, now: number): Promise<CardRow> {
  const row: CardRow = { ...c, id: randomId(CARD_ID_PREFIX), created: now, wrote: now, dirty: false, done: c.card.state === "done" };
  hub.cards.put(row);
  await post(core, row);
  return row;
}

/**
 * 一个事件过切点 workspace.card.update 得到新卡; 没变不发。状态变了与 PR 事件立即发, 只是进度变了至少隔 30 秒,
 * 期间的新内容记成 dirty, 下一个事件 (心跳每分钟一次) 到时补发。返回发没发。
 */
export async function applyCard(core: Core, hub: HxoaHub, row: CardRow, event: ProgressEvent, now: number): Promise<boolean> {
  const next = await cardUpdate(core, { card: row.card, event });
  const changed = !sameCard(row.card, next);
  if (!changed && !row.dirty) return false;
  if (event.kind === "agent" && next.state === row.card.state && now - row.wrote < PROGRESS_THROTTLE_MS) {
    if (changed) hub.cards.put({ ...row, card: next, dirty: true });
    return false;
  }
  const out: CardRow = { ...row, card: next, wrote: now, dirty: false, done: next.state === "done" };
  hub.cards.put(out);
  await post(core, out);
  return true;
}

/** 一行进度换成卡片事件; 派活之前的检查点不算 (那是上一件活的)。 */
function agentEvent(a: AgentObs, since: number, now: number): ProgressAgentEvent {
  const ckAt = a.ckpt ? Date.parse(a.ckpt.at) : NaN;
  // 只有状态词的检查点 (hxoa step a5 start) 不进卡片
  const ckpt = a.ckpt && Number.isFinite(ckAt) && ckAt >= since && ckptHuman(a.ckpt.phase, a.ckpt.decision) ? { phase: a.ckpt.phase, text: a.ckpt.decision, at: ckAt } : undefined;
  const d = a.digest;
  const step = d?.step ?? (a.planTotal ? { done: a.planStep ?? 0, total: a.planTotal, ...(a.stepTitle ? { title: a.stepTitle } : {}) } : undefined);
  return {
    kind: "agent",
    at: now,
    ...(a.state === "working" ? { working: true } : {}),
    ...(step ? { step } : {}),
    ...(d?.prev ? { prev: d.prev } : {}),
    ...(d?.act && d.act.at >= since ? { act: d.act } : {}),
    ...(ckpt ? { ckpt } : {}),
    ...(a.branch ? { branch: a.branch } : {}),
    ...(a.blocker ? { blocker: a.blocker } : {}),
  };
}

/** Hark 这类只在自己对话里干活的: 分支名 hxoa/<身份>-<N>-... 或检查点里写了 #N, 就在它接入的群 (要映射到同一个工作区) 出一张卡。 */
async function harkCard(core: Core, hub: HxoaHub, conn: string, a: AgentObs, now: number): Promise<void> {
  const issue = issueOfBranch(a.branch) ?? issueOfText(a.ckpt?.decision);
  const g = a.grant ? core.ctx.store.grant(a.grant) : null;
  if (!issue || !g || sessionViaOf(g.product, g.target) !== "manual" || g.scope.kind !== "room") return;
  const channel = g.scope.channel;
  const hit = roomMapping(core, hub, channel);
  if (!hit || hit.mapping.conn !== conn || hit.mapping.ws !== a.ws || hub.cards.find(channel, issue, g.id)) return;
  const info = await issueRead(core, { uid: g.uid, number: issue });
  const card: ProgressCard = { issue, ...(info.title ? { title: info.title } : {}), ...(info.url ? { url: info.url } : {}), agent: g.name, state: "queued", origin: "hark", at: now };
  const first = await cardUpdate(core, { card, event: agentEvent(a, 0, now) });
  await openCard(core, hub, { channel, issue, grant: g.id, conn, tok: a.tok, u: hit.mapping.owner, card: first }, now);
}

/** 一批 Agent 进度 (推送心跳或轮询的群工作区状态): 每个连接令牌只有最新一张开着的卡跟进度; 没有卡的看是不是 Hark 的活。 */
export async function observeAgents(core: Core, hub: HxoaHub, conn: string, obs: readonly AgentObs[], now: number): Promise<void> {
  for (const a of obs) {
    const row = hub.cards.openOf(conn, a.tok)[0];
    if (!row) await harkCard(core, hub, conn, a, now);
    else if (a.last === undefined || a.last >= row.created) await applyCard(core, hub, row, agentEvent(a, row.created, now), now);
  }
}

/** 轮询的群工作区状态加上 activity: 人话进度经切点 workspace.progress.digest (core: laneDigest), 卡点取 hxoa 还开着的第一条 attention。 */
export function obsOfStatus(m: Mapping, s: MappingStatus, act: HxoaActivity | null): AgentObs[] {
  return s.agents.map((a) => {
    const lane = act?.agents.filter((l) => l.tok === a.tok && l.ws === m.ws).sort((x, y) => Date.parse(y.last) - Date.parse(x.last))[0];
    const title = lane?.plan?.steps[Math.min(lane.plan.done, lane.plan.steps.length - 1)];
    const blocker = lane?.attention[0]?.text;
    const digest = lane ? laneDigest(lane) : undefined;
    return { ...a, ws: m.ws, ...(title ? { stepTitle: title } : {}), ...(blocker ? { blocker } : {}), ...(digest ? { digest } : {}) };
  });
}

/** 切点 vcs.pr.event 上 hxoa 插件的一层: PR 正文 Closes #N 指向的开着的卡 (映射主人收得到这个仓库的事件) 填 PR, 合入收卡。 */
export const CARD_ASPECTS: GrantAdvices<HxoaHub> = {
  "vcs.pr.event": async (hub, jp, next, ctx) => {
    const x = jp.input;
    const before = await next();
    const core = ctx.core();
    let n = 0;
    for (const issue of closesIssues(x.body)) {
      for (const row of hub.cards.openByIssue(issue)) {
        if (x.users.length && !x.users.includes(row.u)) continue;
        if (await applyCard(core, hub, row, { kind: "pr", at: x.at, action: x.action, pr: { number: x.number, url: x.url } }, x.at)) n++;
      }
    }
    return { cards: before.cards + n };
  },
};
