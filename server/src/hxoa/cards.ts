import {
  PROGRESS_BLOCK_PHASES,
  hasBind,
  CTX_SOURCE_TYPE,
  PROGRESS_DEDUPE_PREFIX,
  PROGRESS_THROTTLE_MS,
  ckptHuman,
  closesIssues,
  ctxSourceId,
  issueOfBranch,
  issueOfBranchTail,
  issueOfText,
  laneDigest,
  progressItems,
  progressText,
  sameCard,
  type EventInput,
  type HxoaActivity,
  type MappedAgent,
  type Mapping,
  type AgentProgress,
  type MappingStatus,
  type ProgressAgentEvent,
  type ProgressCard,
  type ProgressDigest,
  type ProgressEvent,
  type SourceRef,
} from "@hx-aioa/protocol";
import { notePrint } from "../ctx/stall";
import { randomId } from "../auth";
import type { Core } from "../core";
import { notifyBindings } from "../topic/binding-notify";
import type { BindingStep } from "../topic/binding-store";
import { adapterFor, cardUpdate, issueRead, type GrantAdvices } from "../ctx/grant-points";
import { ctxSource } from "../ctx/mention";
import type { CardRow } from "./card-store";
import { roomMapping } from "./mapping-api";
import type { HxoaHub } from "./plugin";
import { laneState } from "./push-live";

const CARD_ID_PREFIX = "card_";

// Agent 的一次进度: 群工作区状态的一行, 加上 activity 才有的人话进度 (切点 workspace.progress.digest), 当前步骤的清单与卡点; ws 用来核对 Hark 的群映射的是不是这个工作区
export type AgentObs = MappedAgent & { ws: string; stepTitle?: string; stepItems?: string[]; blocker?: string; digest?: ProgressDigest } & Pick<ProgressAgentEvent, "diffHash" | "testsPassed" | "toolSeq">;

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
 * 期间的新内容记成 dirty (只在内存), 下一个事件 (心跳每分钟一次) 到时补发。只有状态变, PR 事件, 收卡写 p_hengxin666_hxoa_card;
 * 同状态的进度只记内存, 发进群也走 hold 只发实时帧不落 ev (#1424)。返回发没发。
 */
export async function applyCard(core: Core, hub: HxoaHub, row: CardRow, event: ProgressEvent, now: number): Promise<boolean> {
  const next = await cardUpdate(core, { card: row.card, event });
  const changed = !sameCard(row.card, next);
  if (!changed && !row.dirty) return false;
  const sameState = next.state === row.card.state;
  if (row.card.state === "queued" && !sameState) core.chats.bindings.applyIssue(row.issue, { kind: "start", agent: row.card.agent, at: now }, row.channel);
  if (event.kind === "agent" && sameState && now - row.wrote < PROGRESS_THROTTLE_MS) {
    if (changed) hub.cards.hold({ ...row, card: next, dirty: true });
    return false;
  }
  const out: CardRow = { ...row, card: next, wrote: now, dirty: false, done: next.state === "done" };
  if (event.kind === "agent" && sameState) hub.cards.hold(out);
  else hub.cards.put(out);
  await post(core, out);
  return true;
}

/** 一行进度换成卡片事件; 派活之前的检查点不算 (那是上一件活的)。 */
function agentEvent(a: AgentObs, since: number, now: number): ProgressAgentEvent {
  const ckAt = a.ckpt ? Date.parse(a.ckpt.at) : NaN;
  // 只有状态词的检查点 (hxoa step a5 start) 不进卡片
  const ckpt = a.ckpt && Number.isFinite(ckAt) && ckAt >= since && ckptHuman(a.ckpt.phase, a.ckpt.decision) ? { phase: a.ckpt.phase, text: a.ckpt.decision, at: ckAt } : undefined;
  const d = a.digest;
  const base = d?.step ?? (a.planTotal ? { done: a.planStep ?? 0, total: a.planTotal, ...(a.stepTitle ? { title: a.stepTitle } : {}) } : undefined);
  const step = base && a.stepItems ? { ...base, items: a.stepItems } : base;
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
    ...(a.diffHash ? { diffHash: a.diffHash } : {}),
    ...(a.testsPassed !== undefined ? { testsPassed: a.testsPassed } : {}),
    ...(a.toolSeq ? { toolSeq: a.toolSeq } : {}),
  };
}

/** Hark 这类只在自己对话里干活的: 分支名 hxoa/<身份>-<N>-... 或检查点里写了 #N, 就在它接入的群 (要映射到同一个工作区) 出一张卡。 */
async function harkCard(core: Core, hub: HxoaHub, conn: string, a: AgentObs, now: number): Promise<void> {
  const issue = issueOfBranch(a.branch) ?? issueOfText(a.ckpt?.decision);
  const g = a.grant ? core.ctx.store.grant(a.grant) : null;
  if (!issue || !g || g.scope.kind !== "room") return;
  // 只给有自己卡片来源的产品 (适配器 cardOrigin, 如 Hark) 且会话靠主人手动贴的 (#1167)
  const ad = await adapterFor(core, g.product);
  if (!ad.cardOrigin || !ad.manualSession(g.target)) return;
  const channel = g.scope.channel;
  const hit = roomMapping(core, hub, channel);
  if (!hit || !hasBind(hit.mapping, conn, a.ws) || hub.cards.find(channel, issue, g.id)) return;
  const info = await issueRead(core, { uid: g.uid, number: issue });
  const card: ProgressCard = { issue, ...(info.title ? { title: info.title } : {}), ...(info.url ? { url: info.url } : {}), agent: g.name, state: "queued", origin: ad.cardOrigin, at: now };
  const first = await cardUpdate(core, { card, event: agentEvent(a, 0, now) });
  await openCard(core, hub, { channel, issue, grant: g.id, conn, tok: a.tok, u: hit.mapping.owner, card: first }, now);
}

// 进度心跳里已并进原话绑定的 (分支, verify 检查点), 每个连接令牌一条; 只在内存, 同一条不重复读库
const bound = new WeakMap<HxoaHub, Map<string, string>>();

/**
 * 原话绑定走进度心跳 (#2169 第 2, 4 步), 不另起事件: 分支名末尾 -iN 是 hxoa start 开的 issue, 和派活的 issue 不同就回填进那张卡跟的原话;
 * verify 检查点是 Agent 贴的实测, 记进分支与卡的 issue 跟的原话 (部署之后才算, reducer 判)。卡已收 (合入后) 时按 issue 找所有群的原话。
 */
function bindLane(core: Core, hub: HxoaHub, conn: string, a: AgentObs, row: CardRow | undefined, now: number, steps: BindingStep[]): void {
  const tail = issueOfBranchTail(a.branch) ?? issueOfBranch(a.branch);
  // 派活之前的检查点是上一件活的, 不算
  const ck = a.ckpt?.phase.toLowerCase() === "verify" && a.ckpt.decision && Date.parse(a.ckpt.at) >= (row?.created ?? 0) ? a.ckpt : undefined;
  if (!tail && !ck) return;
  const memo = bound.get(hub) ?? new Map<string, string>();
  bound.set(hub, memo);
  const key = `${conn}\u0000${a.tok}`;
  const mark = `${a.branch ?? ""}\u0000${ck ? `${ck.at}\u0000${ck.decision}` : ""}`;
  if (memo.get(key) === mark) return;
  memo.set(key, mark);
  const binds = core.chats.bindings;
  if (row && tail && tail !== row.issue) binds.applyIssue(row.issue, { kind: "issue", issue: tail, at: now }, row.channel);
  if (!ck) return;
  const ref = ck.result ? `${ck.decision} (${ck.result})` : ck.decision;
  for (const issue of new Set([row?.issue, tail].filter((n): n is number => !!n))) binds.applyIssue(issue, { kind: "verify", ref, at: now }, row?.channel, steps);
}

/** 一批 Agent 进度 (推送心跳或轮询的群工作区状态): 每个连接令牌只有最新一张开着的卡跟进度; 没有卡的看是不是 Hark 的活。 */
export async function observeAgents(core: Core, hub: HxoaHub, conn: string, obs: readonly AgentObs[], now: number): Promise<void> {
  for (const a of obs) {
    if (a.stepTitle && a.planStep !== undefined) hub.live.stepTitle(conn, a.tok, a.planStep, a.stepTitle, a.stepItems);
    // 停滞指纹 (#2424) 只记内存, 对账时判
    if (a.grant) notePrint(core, a.grant, { at: now, ...(a.diffHash ? { diffHash: a.diffHash } : {}), ...(a.testsPassed !== undefined ? { testsPassed: a.testsPassed } : {}), ...(a.toolSeq ? { toolSeq: a.toolSeq } : {}) });
    const row = hub.cards.openOf(conn, a.tok)[0];
    const steps: BindingStep[] = [];
    bindLane(core, hub, conn, a, row, now, steps);
    await notifyBindings(core, steps);
    if (!row) await harkCard(core, hub, conn, a, now);
    else if (a.last === undefined || a.last >= row.created) await applyCard(core, hub, row, agentEvent(a, row.created, now), now);
  }
}

/** 活动页 (每 5 秒重取, 只在可见时) 读到的计划顺手记进步骤名缓存 (#879): 心跳不带名字的旧 hxoad 也能在工作中弹层写出这一步叫什么, 不另起请求。 */
export function noteStepTitles(hub: HxoaHub, conn: string, act: HxoaActivity): void {
  for (const l of act.agents) {
    const title = l.plan?.steps[Math.min(l.plan.done, l.plan.steps.length - 1)];
    if (title && l.plan) hub.live.stepTitle(conn, l.tok, l.plan.done, title, progressItems(l.plan.steps));
  }
}

/** 轮询的群工作区状态加上 activity: 人话进度经切点 workspace.progress.digest (core: laneDigest), 卡点取 hxoa 还开着的第一条 attention。 */
export function obsOfStatus(m: Mapping, s: MappingStatus, act: HxoaActivity | null): AgentObs[] {
  return s.agents.map((a) => {
    const lane = act?.agents.filter((l) => l.tok === a.tok && l.ws === m.ws).sort((x, y) => Date.parse(y.last) - Date.parse(x.last))[0];
    const title = lane?.plan?.steps[Math.min(lane.plan.done, lane.plan.steps.length - 1)];
    const blocker = lane?.attention[0]?.text;
    const digest = lane ? laneDigest(lane) : undefined;
    const items = progressItems(lane?.plan?.steps);
    return { ...a, ws: m.ws, ...(title ? { stepTitle: title } : {}), ...(items ? { stepItems: items } : {}), ...(blocker ? { blocker } : {}), ...(digest ? { digest } : {}) };
  });
}

/**
 * 没有进度卡的 Agent 此刻在 hxoa 里的进度 (#807): 这把外接令牌关联的连接令牌里, 心跳新鲜且正在干活的最新一条; 计划第几步, 检查点, 分支,
 * 分支名或检查点里认得出的 issue 号 (本服务端有这个 issue 开着的卡时借它的标题, 链接与 PR)。只读内存与本库, 不发请求, 不发消息, 不落库。
 */
export function liveProgress(hub: HxoaHub, grant: string, now: number): AgentProgress | null {
  const hit = hub.mappings
    .linksByGrant(grant)
    .flatMap((l) => {
      const x = hub.live.lane(l.conn, l.tok, now);
      return x && laneState(x.lane) === "working" ? [x] : [];
    })
    .sort((a, b) => b.at - a.at)[0];
  if (!hit) return null;
  const { lane, at, branch, title, items } = hit;
  const ck = lane.ckpt;
  const issue = issueOfBranch(branch) ?? issueOfText(ck?.decision);
  const known = issue ? hub.cards.openByIssue(issue)[0]?.card : undefined;
  const block = ck && (PROGRESS_BLOCK_PHASES as readonly string[]).includes(ck.phase.toLowerCase()) ? ck.decision || ck.phase : undefined;
  return {
    ...(issue ? { issue } : {}),
    ...(known?.title ? { title: known.title } : {}),
    ...(known?.url ? { url: known.url } : {}),
    ...(known?.pr ? { pr: known.pr } : {}),
    state: block ? "blocked" : "working",
    ...(lane.step && lane.step.total > 0 ? { step: { ...lane.step, ...(title ? { title } : {}), ...(items ? { items } : {}) } } : {}),
    ...(ck ? { ckpt: { phase: ck.phase, text: ck.decision, at } } : {}),
    ...(branch ? { branch } : {}),
    ...(block ? { blocker: block } : {}),
    at,
  };
}

/** 切点 vcs.pr.event 上 hxoa 插件的一层: PR 正文 Closes #N 指向的开着的卡 (映射主人收得到这个仓库的事件) 填 PR, 合入收卡, 重开按打开, 推新提交不动卡; agent.work.card: 里层没给时取这把令牌在本群最新一张开着的卡, 没有卡时给它在 hxoa 里此刻的进度 (#807)。 */
export const CARD_ASPECTS: GrantAdvices<HxoaHub> = {
  "agent.work.card": async (hub, jp, next) => {
    const r = await next();
    if (r.card || r.progress) return r;
    const row = hub.cards.openIn(jp.input.channel, jp.input.grant.id)[0];
    if (row) return { ...r, card: row.card };
    const progress = liveProgress(hub, jp.input.grant.id, Date.now());
    return progress ? { ...r, progress } : r;
  },
  "vcs.pr.event": async (hub, jp, next, ctx) => {
    const x = jp.input;
    const before = await next();
    if (x.action === "synced") return before;
    const action = x.action === "reopened" ? "opened" : x.action;
    const core = ctx.core();
    let n = 0;
    for (const issue of closesIssues(x.body)) {
      for (const row of hub.cards.openByIssue(issue)) {
        if (x.users.length && !x.users.includes(row.u)) continue;
        if (await applyCard(core, hub, row, { kind: "pr", at: x.at, action, pr: { number: x.number, url: x.url } }, x.at)) n++;
      }
    }
    return { cards: before.cards + n };
  },
};
