// 输入框 @#号 引用 issue (#221, 对齐 t3code 的 issue 引用): 候选排序, 从正文认出号, 发送时把 issue 内容带成资源块
import { kindOf, KIND_ZH, matches, type IssueDetail, type IssueRow } from "./issue";
import type { ContentBlock } from "./types";

/** @ 后面以它开头就是在找 issue (插进去是 @#123) */
export const ISSUE_MARK = "#";
export const ISSUE_REFS_MAX = 5;
export const ISSUE_PICK_MAX = 8;
/** @ 后还没打字时, 文件候选后面顺带列几个最近的 issue, 让人知道能引用 */
export const ISSUE_PEEK = 3;
const BODY_MAX = 6000;
const COMMENTS_MAX = 5;
const COMMENT_MAX = 1200;
const REF_RE = /(?:^|\s)@#(\d{1,7})(?=\s|$)/g;
const NUM_RE = /^#\d+$/;

/** @#123 这种词不是文件路径 */
export const isIssueToken = (tok: string): boolean => NUM_RE.test(tok);

/** @ 后的查询是不是在找 issue; 是就返回去掉 # 的部分 */
export const issueQuery = (q: string): string | null => (q.startsWith(ISSUE_MARK) ? q.slice(ISSUE_MARK.length) : null);

/** 候选: 号完全对上的排最前, 再是号开头对上的, 其余按标题 / 作者 / 标签匹配; 同一档保持列表原顺序 (最近更新) */
export function rankIssues(list: IssueRow[], q: string, max = ISSUE_PICK_MAX): IssueRow[] {
  const s = q.trim();
  const num = /^\d+$/.test(s);
  const tier = (i: IssueRow) => (num && String(i.number) === s ? 0 : num && String(i.number).startsWith(s) ? 1 : matches(i, s) ? 2 : 3);
  return list
    .map((i, at) => ({ i, at, t: tier(i) }))
    .filter((x) => x.t < 3)
    .sort((a, b) => a.t - b.t || a.at - b.at)
    .slice(0, max)
    .map((x) => x.i);
}

/** 正文里引用的 issue 号 (去重, 按出现顺序, 最多 ISSUE_REFS_MAX 个) */
export function issueRefs(text: string): number[] {
  const out: number[] = [];
  for (const m of text.matchAll(REF_RE)) {
    const n = Number(m[1]);
    if (n > 0 && !out.includes(n)) out.push(n);
  }
  return out.slice(0, ISSUE_REFS_MAX);
}

const cut = (s: string, max: number) => (s.length > max ? `${s.slice(0, max)}…` : s);

/** 给 Agent 看的 issue 全文: 标题, 链接, 状态与标签, 正文, 最近几条评论 */
export function issueText(i: IssueDetail): string {
  const meta = [`状态: ${KIND_ZH[kindOf(i)]}`, i.labels.length ? `标签: ${i.labels.map((l) => l.name).join(", ")}` : "", i.assignees.length ? `指派: ${i.assignees.join(", ")}` : ""].filter(Boolean).join(" · ");
  const thread = i.thread.slice(-COMMENTS_MAX).map((c) => `- ${c.author}: ${cut(c.body.trim(), COMMENT_MAX)}`);
  return [`# #${i.number} ${i.title}`, i.url, meta, "", cut(i.body.trim(), BODY_MAX) || "(没有正文)", ...(thread.length ? ["", "## 最近评论", ...thread] : [])].join("\n");
}

/** 资源块: Agent 不收内嵌资源时探针展开成文字 (同附件) */
export function issueBlock(i: IssueDetail): ContentBlock {
  return { type: "resource", name: `#${i.number} ${i.title}`, resource: { uri: i.url, mimeType: "text/markdown", text: issueText(i) } };
}
