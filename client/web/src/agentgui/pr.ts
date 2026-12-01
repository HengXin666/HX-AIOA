// PR 列表 / 详情的数据形状 (探针 pr/list, pr/view), 与显示用的小工具
export type PrChecks = { pass: number; fail: number; pending: number; skip: number };
export type PrRow = { number: number; title: string; author: string; head: string; base: string; state: string; draft: boolean; updated: number; url: string; review: string; checks: PrChecks; adds: number; dels: number };
export type PrDetail = PrRow & {
  body: string;
  mergeable?: string;
  mergeState?: string;
  runs: { name: string; state: string; url: string }[];
  reviews: { author: string; state: string; body: string; at: number }[];
  comments: { author: string; body: string; at: number }[];
  files: { path: string; add: number; del: number }[];
  commits: number;
};
export type PrState = "open" | "merged" | "closed" | "all";
export type MergeMethod = "merge" | "squash" | "rebase";

export const PR_STATES: { value: PrState; label: string }[] = [
  { value: "open", label: "打开的" },
  { value: "merged", label: "已合并" },
  { value: "closed", label: "已关闭" },
  { value: "all", label: "全部" },
];
export const MERGE_METHODS: { value: MergeMethod; label: string; description: string }[] = [
  { value: "squash", label: "压成一个提交", description: "squash merge" },
  { value: "merge", label: "合并提交", description: "merge commit" },
  { value: "rebase", label: "变基合并", description: "rebase merge" },
];
// 合并方式记在本机 (t3code 的 pullRequestMergeMethod 设置)
export const STORAGE_PR_MERGE = "aioa.ag.prMerge";
export const mergeMethod = (): MergeMethod => {
  const v = localStorage.getItem(STORAGE_PR_MERGE);
  return MERGE_METHODS.some((m) => m.value === v) ? (v as MergeMethod) : "squash";
};

export const REVIEW_ZH: Record<string, string> = { APPROVED: "已批准", CHANGES_REQUESTED: "要求修改", REVIEW_REQUIRED: "待评审", COMMENTED: "已评论", DISMISSED: "已撤销", PENDING: "未提交" };
export const STATE_ZH: Record<string, [string, string]> = { OPEN: ["打开", "text-success"], MERGED: ["已合并", "text-info"], CLOSED: ["已关闭", "text-destructive"] };

/** 检查一栏的一句话与颜色: 有失败先说失败, 再说进行中, 全过说通过 */
export function checksText(c: PrChecks): { text: string; tone: string } | null {
  const total = c.pass + c.fail + c.pending + c.skip;
  if (!total) return null;
  if (c.fail) return { text: `${c.fail} 个失败`, tone: "text-destructive" };
  if (c.pending) return { text: `${c.pending} 个进行中`, tone: "text-warning" };
  return { text: `${c.pass} 个通过`, tone: "text-success" };
}

/** 单个检查的状态 -> 三类 */
export function runTone(state: string): "pass" | "fail" | "pending" | "skip" {
  const v = state.toUpperCase();
  if (v === "SUCCESS" || v === "NEUTRAL") return "pass";
  if (v === "SKIPPED") return "skip";
  if (["FAILURE", "ERROR", "TIMED_OUT", "CANCELLED", "ACTION_REQUIRED", "STARTUP_FAILURE"].includes(v)) return "fail";
  return "pending";
}
