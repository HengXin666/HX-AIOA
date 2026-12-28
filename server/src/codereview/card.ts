import { CR_SEVERITY_LABEL, CR_SUBMIT_MAX, crBudgetText, type CrBudget, type CrFinding, type CrRepo, type CrRound, type CrRoundKind, type VcsPrMeta } from "@hx-aioa/protocol";
import { CR_PR_BODY_MAX, CR_SHA_SHOWN } from "./constants";

// 任务卡 (show 动作的 text, #2273 S3): 只陈述这一轮的事实与交结果的口子
const KIND: Record<CrRoundKind, string> = { full: "首轮全量", follow: "跟进", reply: "只答线程" };
const MODE = { workspace: "工作区", diff: "只看 diff" } as const;
const STATUS: Partial<Record<CrFinding["status"], string>> = { open: "未解决", lost: "待重锚 (锚定窗口在新提交里找不到, 给新锚或关掉)" };

export type CrCard = { round: CrRound; meta: VcsPrMeta; repo: CrRepo | null; pending: CrFinding[]; budget: CrBudget; truncated: boolean };

const sha = (s: string) => s.slice(0, CR_SHA_SHOWN);
const clip = (s: string, max: number) => ([...s].length > max ? `${[...s].slice(0, max).join("")} …(正文过长, 后面略)` : s);

function pendingLine(f: CrFinding): string {
  const hint = f.hint === "gh-resolved" ? " · GitHub 上被标了已解决, 优先核对" : "";
  return `  ${f.track} ${CR_SEVERITY_LABEL[f.severity]} · ${STATUS[f.status] ?? f.status} · ${f.path}:${f.line} · ${f.title}${hint}`;
}

/** 任务卡正文。 */
export function crCardText(c: CrCard): string {
  const r = c.round;
  const lines = [
    `代码评审 ${r.repo}#${r.number} 第 ${r.n} 轮 (${KIND[r.kind]})`,
    `PR: ${c.meta.title}`,
    `作者 @${c.meta.author} · 看的提交 ${sha(r.base)}..${sha(r.head)} · 模式: ${MODE[r.mode]}${c.truncated ? " · 文件太多, diff 只含前面一部分" : ""}`,
    "",
    c.meta.body.trim() ? clip(c.meta.body.trim(), CR_PR_BODY_MAX) : "(PR 没有正文)",
    "",
  ];
  if (c.repo?.notes.trim()) lines.push("本仓评审要点:", c.repo.notes.trim(), "");
  if (c.repo?.ignore.length) lines.push(`不审的路径: ${c.repo.ignore.join(", ")}`);
  lines.push(`允许的新发现: ${crBudgetText(c.budget)}`);
  if (c.pending.length) lines.push("待核对 (每条都要在 submit 的 verdicts 里给结论):", ...c.pending.map(pendingLine));
  else lines.push("待核对: 无");
  lines.push("", `动作: diff 看带行号的改动 (行评只能锚在它给的行号上); file 读文件; submit 交结果, 每轮最多 ${CR_SUBMIT_MAX} 次, 已交 ${r.tries} 次`);
  return lines.join("\n");
}
