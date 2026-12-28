// 评审 Agent 交的结构化结果 (#2273 S3): hxaioa plugin run codereview submit 的入参形状, 服务端只认解析过的; 闸门 (锚点, 证据, 预算) 在切点 codereview.finding.gate
import { CR_SEVERITIES, CR_SIDES, type CrRoundKind, type CrSeverity, type CrSide } from "./codereview";

// 每轮最多交几次 (闸门拒了可改后重交)
export const CR_SUBMIT_MAX = 3;
// still 仍未解决; reanchor 只给 lost 带新锚; reopen 只给 resolved; 哪个跟踪号能给哪种由闸门判
export const CR_VERDICT_KINDS = ["still", "resolved", "wontfix", "reanchor", "reopen"] as const;
export type CrVerdictKind = (typeof CR_VERDICT_KINDS)[number];
const ANCHORED: readonly CrVerdictKind[] = ["reanchor", "reopen"];

export const CR_SEVERITY_LABEL: Record<CrSeverity, string> = { must: "必须改", should: "建议改", nit: "顺手" };
export const CR_VERDICT_LABEL: Record<CrVerdictKind, string> = { still: "仍未解决", resolved: "已解决", wontfix: "不改", reanchor: "重锚", reopen: "重开" };

export const CR_SUBMIT_LIMITS = { title: 60, body: 2000, evidence: 500, suggestion: 2000, note: 500, reply: 1000, summary: 2000, path: 400, findings: 20, verdicts: 100, replies: 50 } as const;
const TRACK_RE = /^[0-9a-f]{4,24}$/;

// 锚点: 新文件行号 (RIGHT) 或删除行的旧文件行号 (LEFT), 只能取 diff 动作给出的行号
export type CrAnchorRef = { path: string; side: CrSide; line: number };
export type CrVerdictItem = { track: string; verdict: CrVerdictKind; note: string; anchor?: CrAnchorRef };
export type CrNewFinding = { anchor: CrAnchorRef; severity: CrSeverity; title: string; body: string; evidence: string; suggestion?: string };
export type CrThreadReply = { track: string; body: string };
// round 可写可不写: 写了要等于令牌所在的轮
export type CrSubmission = { round?: string; verdicts: CrVerdictItem[]; findings: CrNewFinding[]; replies: CrThreadReply[]; summary: string };
export type CrSubmitParse = { ok: true; value: CrSubmission } | { ok: false, errors: string[] };

// 闸门回给 Agent 的一条拒收: item 指哪一条 (findings[0], verdicts[a3f9] 一类), why 一句中文
export type CrGateReject = { item: string; why: string };

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

class Reader {
  readonly errors: string[] = [];

  text(o: Obj, key: string, at: string, max: number, need = true): string | undefined {
    const v = o[key];
    if (v === undefined && !need) return undefined;
    if (typeof v !== "string" || !v.trim()) return void this.errors.push(`${at}.${key} 要是非空文字`);
    if ([...v].length > max) return void this.errors.push(`${at}.${key} 最多 ${max} 字`);
    return v.trim();
  }

  oneOf<T extends string>(o: Obj, key: string, at: string, vals: readonly T[]): T | undefined {
    const v = o[key];
    if (typeof v === "string" && (vals as readonly string[]).includes(v)) return v as T;
    return void this.errors.push(`${at}.${key} 只能是 ${vals.join(" / ")}`);
  }

  track(o: Obj, at: string): string | undefined {
    const v = o.track;
    if (typeof v === "string" && TRACK_RE.test(v)) return v;
    return void this.errors.push(`${at}.track 要是任务卡里的跟踪号 (4 到 24 位十六进制)`);
  }

  anchor(v: unknown, at: string): CrAnchorRef | undefined {
    if (!isObj(v)) return void this.errors.push(`${at} 要是 {path, side, line}`);
    const path = this.text(v, "path", at, CR_SUBMIT_LIMITS.path);
    const side = v.side === undefined ? "RIGHT" : this.oneOf(v, "side", at, CR_SIDES);
    const line = v.line;
    if (!Number.isInteger(line) || (line as number) < 1) this.errors.push(`${at}.line 要是正整数行号`);
    return path && side && Number.isInteger(line) && (line as number) >= 1 ? { path, side, line: line as number } : undefined;
  }

  list(o: Obj, key: string, max: number): unknown[] {
    const v = o[key] ?? [];
    if (!Array.isArray(v)) return this.errors.push(`${key} 要是数组`), [];
    if (v.length > max) return this.errors.push(`${key} 最多 ${max} 条`), [];
    return v;
  }
}

function verdictOf(r: Reader, v: unknown, i: number): CrVerdictItem | undefined {
  const at = `verdicts[${i}]`;
  if (!isObj(v)) return void r.errors.push(`${at} 要是对象`);
  const track = r.track(v, at);
  const verdict = r.oneOf(v, "verdict", at, CR_VERDICT_KINDS);
  const note = r.text(v, "note", at, CR_SUBMIT_LIMITS.note);
  const needAnchor = verdict !== undefined && ANCHORED.includes(verdict);
  if (needAnchor && v.anchor === undefined) r.errors.push(`${at}.anchor: ${CR_VERDICT_LABEL[verdict]}要给锚点`);
  const anchor = v.anchor === undefined ? undefined : r.anchor(v.anchor, `${at}.anchor`);
  if (!track || !verdict || !note || (v.anchor !== undefined && !anchor) || (needAnchor && !anchor)) return undefined;
  return { track, verdict, note, ...(anchor ? { anchor } : {}) };
}

function findingOf(r: Reader, v: unknown, i: number): CrNewFinding | undefined {
  const at = `findings[${i}]`;
  if (!isObj(v)) return void r.errors.push(`${at} 要是对象`);
  const anchor = r.anchor(v.anchor, `${at}.anchor`);
  const severity = r.oneOf(v, "severity", at, CR_SEVERITIES);
  const title = r.text(v, "title", at, CR_SUBMIT_LIMITS.title);
  const body = r.text(v, "body", at, CR_SUBMIT_LIMITS.body);
  const evidence = r.text(v, "evidence", at, CR_SUBMIT_LIMITS.evidence);
  const suggestion = r.text(v, "suggestion", at, CR_SUBMIT_LIMITS.suggestion, false);
  if (!anchor || !severity || !title || !body || !evidence || (v.suggestion !== undefined && !suggestion)) return undefined;
  return { anchor, severity, title, body, evidence, ...(suggestion ? { suggestion } : {}) };
}

function replyOf(r: Reader, v: unknown, i: number): CrThreadReply | undefined {
  const at = `replies[${i}]`;
  if (!isObj(v)) return void r.errors.push(`${at} 要是对象`);
  const track = r.track(v, at);
  const body = r.text(v, "body", at, CR_SUBMIT_LIMITS.reply);
  return track && body ? { track, body } : undefined;
}

const dupes = (xs: string[]) => [...new Set(xs.filter((x, i) => xs.indexOf(x) !== i))];

/** 解析 submit 的入参; 只核形状与长度, 每处不对一句中文。 */
export function parseCrSubmission(raw: unknown): CrSubmitParse {
  if (!isObj(raw)) return { ok: false, errors: ["入参要是 JSON 对象 {verdicts, findings, replies, summary}"] };
  const r = new Reader();
  const round = raw.round === undefined ? undefined : typeof raw.round === "string" || typeof raw.round === "number" ? String(raw.round) : void r.errors.push("round 要是轮号, 如 1 或 r1");
  const rawVerdicts = r.list(raw, "verdicts", CR_SUBMIT_LIMITS.verdicts);
  const verdicts = rawVerdicts.map((v, i) => verdictOf(r, v, i));
  const findings = r.list(raw, "findings", CR_SUBMIT_LIMITS.findings).map((v, i) => findingOf(r, v, i));
  const replies = r.list(raw, "replies", CR_SUBMIT_LIMITS.replies).map((v, i) => replyOf(r, v, i));
  const summary = r.text(raw, "summary", "submit", CR_SUBMIT_LIMITS.summary);
  const twice = dupes(rawVerdicts.flatMap((v) => (isObj(v) && typeof v.track === "string" ? [v.track] : [])));
  if (twice.length) r.errors.push(`同一跟踪号只能给一条结论: ${twice.join(", ")}`);
  if (r.errors.length || summary === undefined) return { ok: false, errors: r.errors };
  const all = <T>(xs: (T | undefined)[]) => xs as T[];
  return { ok: true, value: { ...(round ? { round } : {}), verdicts: all(verdicts), findings: all(findings), replies: all(replies), summary } };
}

// 每轮允许的新发现 (设计第 8.2 节): severities 收哪些档; major 是必须改加建议改的上限, nit 是顺手的上限
export type CrBudget = { severities: CrSeverity[]; major: number; nit: number; final: boolean };

/** 这一轮能提多少新发现: 第 1 轮全档 6 + 3; 跟进轮只收必须改, 第 2 轮 2 条, 之后 1 条, 最后一轮 1 条且标最终; 答复轮 0。 */
export function crRoundBudget(kind: CrRoundKind, n: number, rounds: number): CrBudget {
  if (kind === "reply") return { severities: [], major: 0, nit: 0, final: false };
  if (kind === "full") return { severities: [...CR_SEVERITIES], major: 6, nit: 3, final: false };
  return { severities: ["must"], major: n === 2 && n < rounds ? 2 : 1, nit: 0, final: n >= rounds };
}

/** 任务卡上的一句预算。 */
export function crBudgetText(b: CrBudget): string {
  if (!b.severities.length) return "本轮不收新发现, 只回复有新回复的线程";
  const major = b.severities.filter((s) => s !== "nit").map((s) => CR_SEVERITY_LABEL[s]).join(", ");
  const nit = b.nit ? `; ${CR_SEVERITY_LABEL.nit} 最多 ${b.nit} 条` : "";
  return `新发现只收 ${major}, 最多 ${b.major} 条${nit}${b.final ? "; 最终轮新发现, 不再开轮" : ""}`;
}
