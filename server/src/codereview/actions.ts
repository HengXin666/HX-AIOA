import { ApiFail, CR_SUBMIT_MAX, crDiffFiles, crRoundBudget, parseCrSubmission, renderNumberedDiff, type CrRound } from "@hx-aioa/protocol";
import { CODE_BAD_REQUEST, CODE_CONFLICT, CODE_FORBIDDEN, CODE_NOT_FOUND } from "../constants";
import type { Core, ReqCtx } from "../core";
import type { ActionFn } from "../plugins/sdk/types";
import { prFileRead, prRead } from "../vcs/pr-read";
import { crCardText } from "./card";
import { CODE_PR_UNREADABLE, CR_DIFF_TEXT_MAX, CR_FILE_MAX_LINES, CR_NO_ROUND, CR_RACE, CR_ROUNDS_DEFAULT, CR_ROUND_ONLY, CR_STATE_TEXT, crBadSubmit, crFileUnreadable, crNoFile, crOverLimit, crUnreadable, crWrongRound } from "./constants";
import type { CodeReviewService, CrPr } from "./plugin";
import { gate } from "./points";

// 评审 Agent 经 hxaioa plugin run codereview <动作> 用的四个动作 (#2273 S3, 清单 contributes.actions); 一律按调用令牌认轮, 不收入参里的 PR
const UNREAD = 502;
const OPEN_STATES = new Set(["open", "lost"]);

/** 调用者必须是本轮的 ctx 令牌: 按令牌 id 认轮, 轮属于令牌的颁发人。 */
async function roundOf(svc: CodeReviewService, uid: string, req: ReqCtx): Promise<CrRound> {
  const who = req.who;
  const grant = who.owner ? null : req.core.ctx.store.grant(who.key.id);
  if (!grant || grant.uid !== uid) throw new ApiFail(403, CODE_FORBIDDEN, CR_ROUND_ONLY);
  const round = await svc.storeForRound().roundByGrant(grant.id);
  if (!round || round.uid !== uid) throw new ApiFail(404, CODE_NOT_FOUND, CR_NO_ROUND);
  return round;
}

/** 本轮的 PR (按轮的 base...head 读, Hub 内存里按轮缓存, 丢了重拉); 读不到时报授权缺什么。 */
function prOf(svc: CodeReviewService, core: Core, r: CrRound): Promise<CrPr> {
  const key = `${r.uid}|${r.repo}|${r.number}|${r.base}|${r.head}`;
  const hit = svc.prs.get(key);
  if (hit) return hit;
  const p = prRead(core, { uid: r.uid, repo: r.repo, number: r.number, head: r.head, ...(r.base ? { base: r.base } : {}) }).then((x) => {
    if (!x.meta) throw new ApiFail(UNREAD, CODE_PR_UNREADABLE, crUnreadable(r.repo));
    return { meta: x.meta, files: x.files, truncated: x.truncated };
  });
  svc.remember(key, p);
  return p;
}

const numOf = (n: string) => Number(n.replace(/^r/, ""));

export const show: ActionFn<CodeReviewService> = async (svc, uid, _args, req) => {
  const round = await roundOf(svc, uid, req);
  const store = svc.storeForRound();
  const [pr, repo, ledger] = await Promise.all([prOf(svc, req.core, round), store.repo(uid, round.repo), store.ledger(round)]);
  const pending = ledger.filter((f) => OPEN_STATES.has(f.status));
  const budget = crRoundBudget(round.kind, numOf(round.n), repo?.rounds ?? CR_ROUNDS_DEFAULT);
  const text = crCardText({ round, meta: pr.meta, repo, pending, budget, truncated: pr.truncated });
  return { text, round: round.n, kind: round.kind, mode: round.mode, head: round.head, base: round.base, tries: round.tries, budget, pending: pending.map((f) => ({ track: f.track, status: f.status, severity: f.severity, title: f.title, path: f.path, line: f.line, side: f.side })) };
};

export const diff: ActionFn<CodeReviewService> = async (svc, uid, args, req) => {
  const round = await roundOf(svc, uid, req);
  const pr = await prOf(svc, req.core, round);
  const file = typeof args.file === "string" && args.file ? args.file : undefined;
  const all = crDiffFiles(pr.files);
  const picked = file ? all.filter((f) => f.path === file || (f.status === "renamed" && f.prev === file)) : all;
  if (file && !picked.length) throw new ApiFail(404, CODE_NOT_FOUND, crNoFile(file));
  const d = renderNumberedDiff(picked);
  if (file || d.text.length <= CR_DIFF_TEXT_MAX) return { text: d.text, files: d.files, truncated: pr.truncated };
  // 整份太大: 只列文件, 让 Agent 按文件取
  const list = d.files.map((f) => `  ${f.path} (+${f.added} -${f.removed})`);
  return { text: [`改动太大, 按文件取: diff 入参 {"file":"路径"}; 共 ${d.files.length} 个文件:`, ...list].join("\n"), files: d.files, truncated: pr.truncated };
};

const posInt = (v: unknown, dflt: number) => (Number.isInteger(v) && (v as number) >= 1 ? (v as number) : dflt);

export const file: ActionFn<CodeReviewService> = async (svc, uid, args, req) => {
  const round = await roundOf(svc, uid, req);
  const path = typeof args.path === "string" ? args.path.trim().replace(/^\/+/, "") : "";
  if (!path) throw new ApiFail(400, CODE_BAD_REQUEST, "缺少入参 path (仓库内路径)");
  const ref = typeof args.ref === "string" && args.ref.trim() ? args.ref.trim() : round.head;
  const got = await prFileRead(req.core, { uid, repo: round.repo, ref, path });
  if (got.text === undefined) throw new ApiFail(404, CODE_NOT_FOUND, crFileUnreadable(path, ref));
  const lines = got.text.split("\n");
  const from = Math.min(posInt(args.from, 1), lines.length);
  const to = Math.max(from, Math.min(posInt(args.to, from + CR_FILE_MAX_LINES - 1), from + CR_FILE_MAX_LINES - 1, lines.length));
  const w = String(to).length;
  const body = lines.slice(from - 1, to).map((l, i) => `${String(from + i).padStart(w)} | ${l}`);
  return { text: [`文件 ${path} @ ${ref} 第 ${from}-${to} 行 (共 ${lines.length} 行)`, ...body].join("\n"), path, ref, from, to, total: lines.length };
};

export const submit: ActionFn<CodeReviewService> = async (svc, uid, args, req) => {
  const round = await roundOf(svc, uid, req);
  if (round.state !== "dispatched") throw new ApiFail(409, CODE_CONFLICT, CR_STATE_TEXT[round.state]);
  if (round.tries >= CR_SUBMIT_MAX) throw new ApiFail(409, CODE_CONFLICT, crOverLimit(CR_SUBMIT_MAX));
  const parsed = parseCrSubmission(args);
  if (!parsed.ok) throw new ApiFail(400, CODE_BAD_REQUEST, crBadSubmit(parsed.errors));
  const sub = parsed.value;
  if (sub.round !== undefined && sub.round !== round.n) throw new ApiFail(409, CODE_CONFLICT, crWrongRound(round.n, sub.round));
  const store = svc.storeForRound();
  const g = await gate(req.core, { round, submission: sub, ledger: await store.ledger(round) });
  const tries = round.tries + 1;
  const meta = round.meta ?? {};
  if (g.rejected.length) {
    if (!(await store.moveRound({ ...round, tries, meta: { ...meta, rejected: (meta.rejected ?? 0) + g.rejected.length } }, "dispatched"))) throw new ApiFail(409, CODE_CONFLICT, CR_RACE);
    const left = CR_SUBMIT_MAX - tries;
    const why = g.rejected.map((x) => `  ${x.item}: ${x.why}`);
    return { ok: false, rejected: g.rejected, left, text: [`闸门退回了整份结果, 还能交 ${left} 次:`, ...why].join("\n") };
  }
  // 台账写法都是条件写, 下面记已交没成时重交也收敛到同一结果
  await store.applyLedger(round, g.ops);
  if (!(await store.moveRound({ ...round, state: "submitted", tries, meta: { ...meta, submission: sub } }, "dispatched"))) throw new ApiFail(409, CODE_CONFLICT, CR_RACE);
  return { ok: true, round: round.n, text: `已交, 第 ${round.n} 轮的结果过了闸门, 等发布。交完跑 hxaioa ctx done 结束这次评审` };
};

export const CR_ACTIONS = { show, diff, file, submit };
