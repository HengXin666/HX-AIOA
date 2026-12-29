// 代码评审发到 PR 上的文字 (#2273 设计第 9 节) 与结论: 行评, 线程回复, 总评; 不出现规则编号, 跟踪号放页脚
import type { CrContext, CrFinding, CrVerdict } from "./codereview";
import { CR_PENDING } from "./codereview-gate";
import { CR_SEVERITY_LABEL } from "./codereview-submit";

// 总评的隐藏标记 (认哪条评论是总评) 与 review 正文的标记 (发布幂等)
export const CR_SUMMARY_MARK = "<!-- hx-aioa-codereview -->";
export const crReviewMark = (number: number, n: string) => `<!-- cr:${number}:${n} -->`;
export const crThreadMark = (track: string) => `<!-- cr:${track} -->`;
export const CR_THREAD_MARK_RE = /<!-- cr:([0-9a-f]{4,24}) -->/;
// 我们在线程里的回复也带隐藏标记: 评论以主人的账号发出, 认新回复时据它跳过自己
export const crReplyMark = (track: string) => `<!-- cr-reply:${track} -->`;
export const CR_REPLY_MARK_RE = /<!-- cr-reply:[0-9a-f]{4,24} -->/;
/** 这条评论是不是评审自己写的 (行评或线程回复)。 */
export const crOurs = (body: string) => CR_THREAD_MARK_RE.test(body) || CR_REPLY_MARK_RE.test(body);
export const CR_VERDICT_TEXT: Record<Exclude<CrVerdict, "">, string> = { pass: "通过", changes: "需改" };
const MODE: Record<CrContext, string> = { workspace: "工作区", diff: "只看 diff" };
const NIT_SHOWN = 3;
const SHA_SHOWN = 7;
const MIN_MS = 60_000;

const sev = (f: CrFinding) => CR_SEVERITY_LABEL[f.severity];
const pending = (f: CrFinding) => CR_PENDING.includes(f.status);

/** 新行评正文。 */
export function crLineComment(f: CrFinding, seq: number): string {
  const parts = [`**${f.title}**`, `\`${sev(f)}\``, f.body.why];
  if (f.body.suggestion) parts.push(`建议: ${f.body.suggestion}`);
  parts.push(`<sub>跟踪号 ${f.track} · 第 ${seq} 轮 · 在本线程回复, 下一轮会核对</sub>\n${crThreadMark(f.track)}`);
  return parts.join("\n\n");
}

/** 线程里的一两句回复。 */
export const crReplyText = (track: string, body: string, seq: number) => `${body}\n\n<sub>跟踪号 ${track} · 第 ${seq} 轮</sub>\n${crReplyMark(track)}`;

/** 结论: 有待核对的必须改为需改, 否则通过。 */
export function crVerdictOf(ledger: readonly CrFinding[]): Exclude<CrVerdict, ""> {
  return ledger.some((f) => pending(f) && f.severity === "must") ? "changes" : "pass";
}

export type CrSummaryIn = { repo: string; number: number; seq: number; rounds: number; verdict: Exclude<CrVerdict, "">; ledger: readonly CrFinding[]; mode: CrContext; base: string; head: string; agent?: string; ms?: number; note?: string; final?: boolean };

const link = (f: CrFinding) => (f.url ? `[${f.title}](${f.url})` : f.title);
const where = (f: CrFinding) => `\`${f.path}:${f.line}\``;

function item(f: CrFinding, seq: number): string {
  const tags = [f.track, f.status === "lost" ? "待重锚" : "", f.first === seq ? "本轮新发现" : ""].filter(Boolean).join(" · ");
  return `- ${link(f)} · ${where(f)} <sub>${tags}</sub>`;
}

function fold(title: string, rows: string[]): string[] {
  return rows.length ? ["", `<details><summary>${title} ${rows.length} 条</summary>`, "", ...rows, "</details>"] : [];
}

/** 总评 (每个 PR 一条, 每轮原地更新)。 */
export function crSummaryText(x: CrSummaryIn): string {
  const open = x.ledger.filter(pending);
  const must = open.filter((f) => f.severity === "must");
  const should = open.filter((f) => f.severity === "should");
  const nits = open.filter((f) => f.severity === "nit").slice(0, NIT_SHOWN);
  const resolved = x.ledger.filter((f) => f.status === "resolved");
  const wontfix = x.ledger.filter((f) => f.status === "wontfix");
  const fresh = x.ledger.filter((f) => f.first === x.seq && f.severity !== "nit");
  const head = x.verdict === "pass" && should.length ? `${CR_VERDICT_TEXT.pass} · ${should.length} 条建议` : CR_VERDICT_TEXT[x.verdict];
  const lead = x.verdict === "changes" ? `还有 ${must.length} 条必须改, 第 ${x.seq}/${x.rounds} 轮。` : `没有待改的必须改, 第 ${x.seq}/${x.rounds} 轮。`;
  const out = [`## 代码评审 · ${head}`, "", lead];
  if (x.final) out.push("", x.verdict === "changes" ? "最终轮新发现或仍未解决, 不再开轮, 请主人决定。" : "已到轮次上限, 这是最终结论; 剩下的建议改留待后续。");
  if (x.note) out.push("", x.note);
  out.push("", "| 已解决 | 不改 (已说明) | 仍未解决 | 新发现 |", "| :-: | :-: | :-: | :-: |", `| ${resolved.length} | ${wontfix.length} | ${open.length - nits.length} | ${fresh.length} |`);
  if (must.length) out.push("", `**${CR_SEVERITY_LABEL.must}**`, ...must.map((f) => item(f, x.seq)));
  if (should.length) out.push("", `**${CR_SEVERITY_LABEL.should}**`, ...should.map((f) => item(f, x.seq)));
  out.push(...fold(`${CR_SEVERITY_LABEL.nit}`, nits.map((f) => `- ${link(f)} <sub>${f.track}</sub>`)));
  out.push(...fold("已解决", resolved.filter((f) => f.last === x.seq).map((f) => `- ${f.title} <sub>${f.track}</sub>`)));
  out.push(...fold("不改 (作者说明成立)", wontfix.map((f) => `- ${f.title}: ${f.reason.replace(/^评审 · 第 \d+ 轮 · /, "")} <sub>${f.track}</sub>`)));
  const meta = [`模式: ${MODE[x.mode]}`, x.agent ? `评审 Agent: ${x.agent}` : "", x.ms ? `用时 ${Math.max(1, Math.round(x.ms / MIN_MS))} 分钟` : "", `看的提交 ${x.base.slice(0, SHA_SHOWN)}..${x.head.slice(0, SHA_SHOWN)}`].filter(Boolean);
  out.push("", `<sub>${meta.join(" · ")}</sub>`, CR_SUMMARY_MARK);
  return out.join("\n");
}
