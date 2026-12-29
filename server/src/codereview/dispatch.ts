import { crAuthorSession, type CrRepo, type CrRound, type CrRoundMeta, type CrRoundNo, type CrRoundState, type CrRun, type CtxGrant } from "@hx-aioa/protocol";
import { CLI_INSTALL } from "../agent-prompt";
import type { Core } from "../core";
import { storedBase } from "../ctx/dispatch";
import { grantLogins, revokeGrant, sendSession } from "../ctx/grant-points";
import type { PluginContext } from "../plugins/sdk/types";
import { agentBook, say } from "../prompts/book";
import { CR_DEBOUNCE_MS, CR_DUE_TIMER, CR_GRANT_TTL_MS, CR_MISS_MAX, CR_NO_AGENT, CR_NO_BASE, CR_RETRY_MS, CR_ROUND, CR_ROUND_TIMEOUT_MS, CR_RUN, CR_RUN_ENDED, CR_SESSION_PROMPT, CR_SUPERSEDED, CR_TIMED_OUT, CR_WS_NO_LOGIN, crSendFail, crSessionTitle, crStopNote } from "./constants";
import { relocate, talksOf } from "./follow";
import { pickCore } from "./pick";
import type { CodeReviewService } from "./plugin";
import { pick } from "./points";
import { noteStopped, publish } from "./publish";
import type { D1ReviewStore } from "./d1-store";

// 开轮 (#2273 S4): 防抖到点的 run 占一轮, 过 codereview.reviewer.pick 铸令牌选人, 先把令牌记进轮再发会话; 没开成, 超时与被顶掉都收回令牌
type Store = D1ReviewStore;
const MIN_MS = 60_000;
const KIND = { full: "首轮全量", follow: "跟进", reply: "只答线程" } as const;
const MODE = { workspace: "工作区", diff: "只看 diff" } as const;
const LIVE = new Set<CrRun["state"]>([CR_RUN.queued, CR_RUN.running]);
// 到点后还要看多远的 due 来挂下一次闹钟: 防抖与重试里较长的那个
const HORIZON_MS = Math.max(CR_DEBOUNCE_MS, CR_RETRY_MS);
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

async function revokeRound(core: Core, r: CrRound): Promise<void> {
  const g = r.grant ? core.ctx.store.grant(r.grant) : null;
  if (g) await revokeGrant(core, g, "end").catch((e: unknown) => console.warn(`收回评审令牌 ${r.grant} 失败:`, e));
}

/** 一轮记成 failed / expired 并收回令牌; 条件写没成 (刚交上来) 时什么都不做, 回 false。 */
async function endRound(core: Core, store: Store, r: CrRound, state: Extract<CrRoundState, "failed" | "expired">, why: string, now: number): Promise<boolean> {
  if (!(await store.moveRound({ ...r, state, done: now, meta: { ...(r.meta ?? {}), why } }, r))) return false;
  await revokeRound(core, r);
  return true;
}

/** 没审完记一次: 连续 CR_MISS_MAX 次就停, 总评写明原因; 否则排 due 重开 (在排的取更早的那个)。只动在排或在跑的 run。 */
async function missed(ctx: PluginContext, store: Store, run: CrRun, r: CrRound, why: string, due: number, now: number): Promise<void> {
  if (!LIVE.has(run.state)) return;
  const misses = run.misses + 1;
  const stop = misses >= CR_MISS_MAX;
  const at = stop ? 0 : run.state === CR_RUN.queued && run.due > 0 ? Math.min(run.due, due) : due;
  const next: CrRun = { ...run, misses, state: stop ? CR_RUN.stopped : CR_RUN.queued, due: at, updated: now };
  if (!(await store.putRun(next, run.state))) return;
  if (!stop) return void (await ctx.timers.set(CR_DUE_TIMER, at, true));
  await noteStopped(ctx.core(), store, next, r, crStopNote(misses, why)).catch((e: unknown) => console.warn(`代码评审停开的总评没更新 ${run.repo}#${run.number}:`, e));
}

/** 评审会话的第一条 (提示词 codereview-session, 主人可在提示词页覆盖); 工作区模式带 hxoa 登录段, 拿不到登录段时这一轮按只看 diff。 */
async function sessionOf(core: Core, r: CrRound, g: CtxGrant, token: string, base: string, notes: string): Promise<{ text: string; mode: CrRound["mode"] }> {
  const { logins, vars = {} } = r.mode === "workspace" ? await grantLogins(core, g, token) : { logins: [] as string[], vars: {} as Record<string, string> };
  const mode = logins.length > 0 ? r.mode : "diff";
  const text = say(agentBook(core.prompts, g), CR_SESSION_PROMPT, { repo: r.repo, number: String(r.number), round: r.n, kind: KIND[r.kind], mode: MODE[mode], head: r.head, base, token, install: CLI_INSTALL, ttl: String(CR_GRANT_TTL_MS / MIN_MS), workspace: mode === "workspace" ? "1" : "", workspaces: vars.workspaces ?? "", notes: notes.trim() });
  return { text, mode };
}

/** 选人 (只在仓库配置的分组 pool 里), 记令牌, 发会话 (带本仓评审要点 notes); 没成的记一次没审完。 */
async function launch(core: Core, ctx: PluginContext, store: Store, run: CrRun, r: CrRound, config: Pick<CrRepo, "pool" | "notes">, exclude: string[], now: number): Promise<boolean> {
  const fail = async (round: CrRound, why: string) => (await endRound(core, store, round, CR_ROUND.failed, why, now), await missed(ctx, store, run, round, why, now + CR_RETRY_MS, now), false);
  const base = storedBase(core.ctx.store.sql);
  if (!base) return fail(r, CR_NO_BASE);
  const p = await pick(core, { uid: r.uid, repo: r.repo, number: r.number, n: r.n, mode: r.mode, pool: config.pool, exclude }, pickCore(core)).catch((e: unknown) => ({ mode: r.mode, why: errText(e), grant: undefined, token: undefined, name: undefined }));
  const t = p.grant?.target;
  if (!p.grant || !p.token || !t) return fail(r, p.why ?? CR_NO_AGENT);
  const picked: CrRound = { ...r, mode: p.mode, grant: p.grant.id, gateway: t.gateway, account: t.accountId ?? t.agentId };
  const s = await sessionOf(core, picked, p.grant, p.token, base, config.notes).catch((e: unknown) => crSendFail(e));
  if (typeof s === "string") return (await revokeRound(core, picked), fail(r, s));
  const wsBlock = p.why ?? (s.mode !== picked.mode ? CR_WS_NO_LOGIN : undefined);
  // 先把令牌记进轮再发会话: Agent 一登录就取任务卡, 那时这把令牌必须认得出轮
  const bound: CrRound = { ...picked, mode: s.mode, meta: { ...(r.meta ?? {}), ...(p.name ? { agent: p.name } : {}), ...(wsBlock ? { wsBlock } : {}) } };
  if (!(await store.moveRound(bound, r))) return (await revokeRound(core, bound), false);
  try {
    const out = await sendSession(core, { uid: r.uid, gateway: t.gateway, agentId: t.agentId, ...(t.accountId ? { accountId: t.accountId } : {}), title: crSessionTitle(r.repo, r.number, r.n), text: s.text });
    const cur = out.projectId ? await store.round(r, r.n) : null;
    if (cur?.state === CR_ROUND.dispatched) await store.moveRound({ ...cur, project: out.projectId! }, cur);
    return true;
  } catch (e) {
    return fail(bound, crSendFail(e));
  }
}

/** PR 正文 `作者会话: <令牌 id>` 那把令牌绑的网关账号; 读不到 PR 就不排除。 */
async function authorAccounts(svc: CodeReviewService, core: Core, run: CrRun): Promise<string[]> {
  const pr = await svc.prFor(core, run).catch(() => null);
  const id = pr ? crAuthorSession(pr.meta.body) : undefined;
  const t = id ? core.ctx.store.grant(id)?.target : undefined;
  return t ? [t.accountId ?? t.agentId] : [];
}

/** 跟进轮与答复轮开轮前: 跟进轮先在新提交里重找锚 (找不到进 lost); 读讨论串记下 seen 与有新回复的跟踪号。答复轮没有新回复回 null (不开)。 */
async function prepare(svc: CodeReviewService, core: Core, r: CrRound): Promise<CrRoundMeta | null> {
  const store = svc.store!;
  let ledger = await store.ledger(r);
  // 读得到这一轮的 PR 才重找: 读不到时文件也读不到, 不能据此判锚丢了
  if (r.kind === "follow" && (await svc.prFor(core, r).then(() => true, () => false))) {
    const ops = await relocate(core, r, ledger);
    if (ops.length) (await store.applyLedger(r, ops), (ledger = await store.ledger(r)));
  }
  const t = await talksOf(svc, core, r, ledger);
  if (r.kind === "reply" && !t.fresh.length) return null;
  return { seen: t.seen, talk: t.fresh };
}

/** 到点的一个 run: 占住 (queued → running), 按轮号新开或重派一轮; 已交还没发布的轮不动 (发布时按 head 再排)。 */
async function openRound(svc: CodeReviewService, core: Core, ctx: PluginContext, queued: CrRun, now: number): Promise<boolean> {
  const store = svc.store!;
  const config = await store.repo(queued.uid, queued.repo);
  if (!config?.enabled) return (await store.putRun({ ...queued, state: CR_RUN.idle, due: 0, updated: now }, CR_RUN.queued), false);
  const run: CrRun = { ...queued, state: CR_RUN.running, due: 0, updated: now };
  if (!(await store.putRun(run, CR_RUN.queued))) return false;
  // 没有没审过的推送就是作者只回复了线程: 开答复轮 (r1 r2, 不占轮次上限)
  const reply = run.round > 0 && run.head === run.reviewed;
  const n = (reply ? `r${run.replies + 1}` : String(run.round + 1)) as CrRoundNo;
  const old = await store.round(run, n);
  // 已交没发布的轮先发掉, 发布时按新 head 再排
  if (old?.state === CR_ROUND.submitted) return (await publish(svc, ctx, old, now).catch((e: unknown) => console.warn("代码评审补发布失败:", e)), false);
  if (old?.state === CR_ROUND.published) return false;
  // 旧 head 上还在跑的这一轮被新提交顶掉: 记 failed 收回令牌, 不算没审完
  if (old?.state === CR_ROUND.dispatched && !(await endRound(core, store, old, CR_ROUND.failed, CR_SUPERSEDED, now))) return false;
  const draft: CrRound = { uid: run.uid, repo: run.repo, number: run.number, n, kind: reply ? "reply" : run.round === 0 ? "full" : "follow", head: run.head, prev: run.reviewed, base: run.base, mode: config.context, state: CR_ROUND.dispatched, grant: "", gateway: "", account: "", project: "", tries: 0, review: "", meta: null, at: now, done: 0 };
  const meta = draft.kind === "full" ? null : await prepare(svc, core, draft);
  if (draft.kind === "reply" && !meta) return (await store.putRun({ ...run, state: CR_RUN.idle, updated: now }, CR_RUN.running), false);
  const fresh: CrRound = { ...draft, meta };
  const was = old ? { state: old.state === CR_ROUND.dispatched ? CR_ROUND.failed : old.state, tries: old.tries } : null;
  if (!(was ? await store.moveRound(fresh, was) : await store.claimRound(fresh))) return false;
  // 重派时不再选上一次没审完的那个账号; 写这个 PR 的 Agent (正文的作者会话) 所在账号也不选
  const exclude = [...(old?.account && old.state !== CR_ROUND.dispatched ? [old.account] : []), ...(await authorAccounts(svc, core, run))];
  return launch(core, ctx, store, run, fresh, config, exclude, now);
}

/** 软闹钟到点 (或 cron 兜底): 开到点的轮, 再按库里最近的 due 挂下一次。 */
export async function tick(svc: CodeReviewService, ctx: PluginContext, now = Date.now()): Promise<number> {
  const store = svc.store;
  if (!store) return 0;
  const core = ctx.core();
  let opened = 0;
  for (const run of await store.due(now)) opened += Number(await openRound(svc, core, ctx, run, now).catch((e: unknown) => (console.error(`代码评审开轮失败 ${run.repo}#${run.number}:`, e), false)));
  const later = (await store.due(now + HORIZON_MS)).filter((r) => r.due > now);
  if (later.length) await ctx.timers.set(CR_DUE_TIMER, Math.min(...later.map((r) => r.due)), true);
  return opened;
}

/** 每 30 分钟: 已交没发布的轮重发; 派出超过 45 分钟没交的轮记 expired, 收回令牌, 换个账号马上重开 (连续没审完到上限就停); PR 已关或已停的轮直接收掉。 */
export async function sweep(svc: CodeReviewService, ctx: PluginContext, now = Date.now()): Promise<{ expired: number; opened: number }> {
  const store = svc.store;
  if (!store) return { expired: 0, opened: 0 };
  const core = ctx.core();
  let expired = 0;
  for (const r of await store.openRounds()) {
    if (r.state === CR_ROUND.submitted) {
      await publish(svc, ctx, r, now).catch((e: unknown) => console.warn(`代码评审补发布失败 ${r.repo}#${r.number}:`, e));
      continue;
    }
    if (r.state !== CR_ROUND.dispatched) continue;
    const run = await store.run(r);
    const late = now - r.at > CR_ROUND_TIMEOUT_MS;
    if (run && LIVE.has(run.state) && !late) continue;
    if (!(await endRound(core, store, r, CR_ROUND.expired, late ? CR_TIMED_OUT : CR_RUN_ENDED, now))) continue;
    expired++;
    if (run && late) await missed(ctx, store, run, r, CR_TIMED_OUT, now, now);
  }
  return { expired, opened: await tick(svc, ctx, now) };
}
