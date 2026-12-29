// 代码评审闸门 (#2273 设计第 8.1 节): 纯函数, 一份结果整份通过才给出台账写法; 有一条拒收就整份退回, 每条一句中文理由
import type { CrFinding, CrFindingStatus, CrLedgerOp, CrRunKey, CrSide } from "./codereview";
import { crAnchorKey, type CrAnchor } from "./codereview-diff";
import { crFp, crTrack, crTrivial, crWindow } from "./codereview-fp";
import { CR_SEVERITY_LABEL, type CrAnchorRef, type CrBudget, type CrGateReject, type CrNewFinding, type CrSubmission, type CrVerdictItem, type CrVerdictKind } from "./codereview-submit";

// 没有触发条件的条目 (切面可换词表)
export const CR_VAGUE = ["请作者确认", "请确认一下", "建议补测试", "建议补充测试", "建议增加测试", "是否考虑"] as const;
// 每条最多重开一次
export const CR_REOPEN_MAX = 1;
// 待核对的状态: 每轮都要给结论
export const CR_PENDING: readonly CrFindingStatus[] = ["open", "lost"];
// 新条目落进这些状态的跟踪号所在块就拒收
const BLOCKING: readonly CrFindingStatus[] = ["open", "lost", "wontfix"];
// 每种状态能给的结论
const ALLOWED: Partial<Record<CrFindingStatus, readonly CrVerdictKind[]>> = { open: ["still", "resolved", "wontfix"], lost: ["reanchor", "resolved"], resolved: ["reopen"] };

export type CrGateIn = {
  key: CrRunKey;
  // 本轮的数字轮号 (答复轮记当前已发布的轮数), 台账 first / last 用
  seq: number;
  submission: CrSubmission;
  index: CrAnchor[];
  ledger: CrFinding[];
  budget: CrBudget;
  ignore: string[];
  // 待核对的跟踪号 (答复轮只算有新回复的); 不给就按台账里的 open 与 lost
  pending?: string[];
  // 新发现能落的锚点 (crAnchorKey); 不给就是本轮行号表的全部
  scope?: string[];
};
export type CrGateOut = { rejected: CrGateReject[]; ops: CrLedgerOp[] };

export const crGateText = {
  noAnchor: "锚点不在本轮行号表里 (只能用 diff 给的行号, 删除行写旧行号并带 side LEFT)",
  trivial: "锚点是只有括号或标点的行, 锚到最近的非平凡行",
  ignored: "这个路径在本仓不审的路径里",
  scope: "本轮只收落在作者本轮新增或修改的行上的新发现",
  evidence: "evidence 要逐字出现在锚点所在的那一块里",
  vague: "没有触发条件的条目不收 (如 请作者确认, 建议补测试), 写清什么情况下会出错",
  severity: (allowed: string) => `本轮新发现只收 ${allowed || "无"}`,
  over: (label: string, max: number, got: number) => `${label}超出本轮预算: 最多 ${max} 条, 交了 ${got} 条, 删掉 ${got - max} 条再交`,
  sameHunk: (track: string) => `这一块已有跟踪号 ${track}, 补充请在结论里写或回复线程`,
  dupFp: (track: string) => `和跟踪号 ${track} 是同一处`,
  dupNew: "和本份里前面一条是同一处",
  missing: (tracks: string[]) => `待核对的跟踪号都要有结论, 缺: ${tracks.join(", ")}`,
  noTrack: "没有这个跟踪号",
  notPending: "这条不在待核对清单里",
  badVerdict: (status: string, allowed: readonly string[]) => `状态是 ${status} 的条目只能给 ${allowed.join(" / ") || "无"}`,
  needCite: "已解决要引用改后的行 (anchor 给本轮行号表里的行)",
  reopenMax: "这条已重开过一次, 不能再重开",
} as const;

type Ctx = { at: Map<string, CrAnchor>; rows: Map<string, CrAnchor[]>; ignore: RegExp[] };
const rowsKey = (path: string, hunk: number, side: CrSide) => `${side}:${hunk}:${path}`;
const hunkKey = (a: Pick<CrAnchor, "path" | "hunk">) => `${a.hunk}:${a.path}`;
const squash = (s: string) => s.replace(/\s+/g, " ").trim();

/** 简单 glob: ** 跨目录, * 与 ? 不跨 /。 */
export function crGlob(glob: string): RegExp {
  const src = glob.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*\*\/?/g, "\u0000").replace(/\*/g, "[^/]*").replace(/\?/g, "[^/]").replace(/\u0000/g, ".*");
  return new RegExp(`^${src}$`);
}

function ctxOf(x: CrGateIn): Ctx {
  const at = new Map<string, CrAnchor>();
  const rows = new Map<string, CrAnchor[]>();
  for (const a of x.index) {
    at.set(crAnchorKey(a.path, a.side, a.line), a);
    // 同一块里同一侧的行: 新文件一侧是上下文与新增, 旧文件一侧是上下文与删除
    const sides: CrSide[] = a.kind === "ctx" ? ["RIGHT", "LEFT"] : [a.side];
    for (const s of sides) {
      const k = rowsKey(a.path, a.hunk, s);
      rows.set(k, [...(rows.get(k) ?? []), a]);
    }
  }
  return { at, rows, ignore: x.ignore.map(crGlob) };
}

/** 锚点过闸门第 1 条; 过了回行号表里的那一行。 */
function anchorWhy(c: Ctx, r: CrAnchorRef): { a?: CrAnchor; why?: string } {
  if (c.ignore.some((g) => g.test(r.path))) return { why: crGateText.ignored };
  const a = c.at.get(crAnchorKey(r.path, r.side, r.line));
  if (!a) return { why: crGateText.noAnchor };
  if (crTrivial(a.text)) return { why: crGateText.trivial };
  return { a };
}

/** 锚点的窗口与指纹 (同一块同一侧的行)。 */
function place(c: Ctx, a: CrAnchor, side: CrSide) {
  const rows = c.rows.get(rowsKey(a.path, a.hunk, side)) ?? [a];
  const i = Math.max(0, rows.indexOf(a));
  const window = crWindow(rows.map((r) => r.text), i);
  return { path: a.path, side, line: a.line, window, fp: crFp(a.path, side, window) };
}

function hunkText(c: Ctx, a: CrAnchor): string {
  return squash([...(c.rows.get(rowsKey(a.path, a.hunk, "RIGHT")) ?? []), ...(c.rows.get(rowsKey(a.path, a.hunk, "LEFT")) ?? [])].map((r) => r.text).join(" "));
}

const vague = (f: CrNewFinding) => CR_VAGUE.some((w) => f.title.includes(w) || f.body.includes(w));

function blank(x: CrGateIn, f: CrNewFinding, p: ReturnType<typeof place>, track: string): CrFinding {
  return { ...x.key, fp: p.fp, track, path: p.path, line: p.line, side: p.side, window: p.window, severity: f.severity, title: f.title, body: { why: f.body, suggestion: f.suggestion ?? "", evidence: f.evidence }, status: "open", first: x.seq, last: x.seq, thread: "", root: 0, url: "", seen: 0, ours: 0, hint: "", reason: "", reopened: 0 };
}

function checkFindings(x: CrGateIn, c: Ctx, rejected: CrGateReject[]): CrFinding[] {
  const out: CrFinding[] = [];
  const scope = x.scope ? new Set(x.scope) : null;
  const fps = new Map(x.ledger.flatMap((f) => [[f.fp, f.track] as const, [crFp(f.path, f.side, f.window), f.track] as const]));
  const blocked = new Map<string, string>();
  for (const f of x.ledger) {
    const a = BLOCKING.includes(f.status) ? c.at.get(crAnchorKey(f.path, f.side, f.line)) : undefined;
    if (a) blocked.set(hunkKey(a), f.track);
  }
  const taken = new Set(x.ledger.map((f) => f.track));
  const seen = new Set<string>();
  x.submission.findings.forEach((f, i) => {
    const item = `findings[${i}]`;
    const no = (why: string) => void rejected.push({ item, why });
    if (!x.budget.severities.includes(f.severity)) return no(crGateText.severity(x.budget.severities.map((s) => CR_SEVERITY_LABEL[s]).join(", ")));
    const { a, why } = anchorWhy(c, f.anchor);
    if (!a) return no(why!);
    if (scope && !scope.has(crAnchorKey(a.path, a.side, a.line))) return no(crGateText.scope);
    if (!hunkText(c, a).includes(squash(f.evidence))) return no(crGateText.evidence);
    if (vague(f)) return no(crGateText.vague);
    const hit = blocked.get(hunkKey(a));
    if (hit) return no(crGateText.sameHunk(hit));
    const p = place(c, a, f.anchor.side);
    const dup = fps.get(p.fp);
    if (dup) return no(crGateText.dupFp(dup));
    if (seen.has(p.fp)) return no(crGateText.dupNew);
    seen.add(p.fp);
    const track = crTrack(p.fp, taken);
    taken.add(track);
    out.push(blank(x, f, p, track));
  });
  const over = (keep: (f: CrFinding) => boolean, max: number, label: string) => {
    const got = out.filter(keep).length;
    if (got > max) rejected.push({ item: "findings", why: crGateText.over(label, max, got) });
  };
  over((f) => f.severity !== "nit", x.budget.major, `${CR_SEVERITY_LABEL.must}加${CR_SEVERITY_LABEL.should}`);
  over((f) => f.severity === "nit", x.budget.nit, CR_SEVERITY_LABEL.nit);
  return out;
}

const reasonOf = (seq: number, note: string) => `评审 · 第 ${seq} 轮 · ${note}`;

/** 一条结论换成台账写法; 不合规回理由。 */
function verdictOp(x: CrGateIn, c: Ctx, v: CrVerdictItem, f: CrFinding, pending: Set<string>): CrLedgerOp | string {
  const allowed = ALLOWED[f.status] ?? [];
  if (!pending.has(f.track) && v.verdict !== "reopen") return crGateText.notPending;
  if (!allowed.includes(v.verdict)) return crGateText.badVerdict(f.status, allowed);
  const base = { ...f, last: x.seq, hint: "" as const };
  const cite = v.anchor ? anchorWhy(c, v.anchor) : null;
  if (cite?.why) return cite.why;
  const moved = cite?.a ? place(c, cite.a, v.anchor!.side) : null;
  const set = (finding: CrFinding): CrLedgerOp => ({ kind: "set", from: f.status, finding });
  switch (v.verdict) {
    case "still":
      return set(base);
    case "wontfix":
      return set({ ...base, status: "wontfix", reason: reasonOf(x.seq, v.note) });
    case "resolved":
      if (f.status === "open" && !moved) return crGateText.needCite;
      return set({ ...base, status: "resolved", reason: reasonOf(x.seq, v.note) });
    case "reanchor":
      return set({ ...base, status: "open", path: moved!.path, side: moved!.side, line: moved!.line, window: moved!.window });
    case "reopen":
      if (f.reopened >= CR_REOPEN_MAX) return crGateText.reopenMax;
      return set({ ...base, status: "open", reopened: f.reopened + 1, reason: "", ...(moved ? { path: moved.path, side: moved.side, line: moved.line, window: moved.window } : {}) });
  }
}

/** 闸门: 先逐条核新发现与结论, 有拒收就整份退回 (ops 为空)。 */
export function gateSubmission(x: CrGateIn): CrGateOut {
  const c = ctxOf(x);
  const rejected: CrGateReject[] = [];
  const byTrack = new Map(x.ledger.map((f) => [f.track, f]));
  const pending = new Set(x.pending ?? x.ledger.filter((f) => CR_PENDING.includes(f.status)).map((f) => f.track));
  const ops: CrLedgerOp[] = [];
  for (const v of x.submission.verdicts) {
    const f = byTrack.get(v.track);
    const op = f ? verdictOp(x, c, v, f, pending) : crGateText.noTrack;
    if (typeof op === "string") rejected.push({ item: `verdicts[${v.track}]`, why: op });
    else ops.push(op);
  }
  const given = new Set(x.submission.verdicts.map((v) => v.track));
  const missing = [...pending].filter((t) => !given.has(t));
  if (missing.length) rejected.push({ item: "verdicts", why: crGateText.missing(missing) });
  const added = checkFindings(x, c, rejected);
  for (const r of x.submission.replies) if (!byTrack.has(r.track)) rejected.push({ item: `replies[${r.track}]`, why: crGateText.noTrack });
  if (rejected.length) return { rejected, ops: [] };
  return { rejected, ops: [...added.map((finding): CrLedgerOp => ({ kind: "add", finding })), ...ops] };
}
