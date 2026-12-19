import { WF_CHANGES, WF_PASS, type WfRun } from "@hx-aioa/protocol";

// 云 Agent 工作流 (#768) 的阶段图: 调研 → 开发 → 测试 → 提 PR → 评审 → 合入; 评审需改滚回开发
// 现在只有评审节点接上了 (#769), 其余阶段画出来标 "未接入"
export type StageId = "research" | "dev" | "test" | "pr" | "review" | "ship";
export type StageState = "off" | "idle" | "going" | "pass" | "changes" | "failed";
export type Stage = { id: StageId; title: string; does: string; live: boolean };

export const STAGES: Stage[] = [
  { id: "research", title: "调研", does: "需求原话 → 调研稿", live: false },
  { id: "dev", title: "开发", does: "调研稿 → 分支与提交", live: false },
  { id: "test", title: "测试", does: "提交 → 证据与截图", live: false },
  { id: "pr", title: "提 PR", does: "→ PR 与改动", live: false },
  { id: "review", title: "独立评审", does: "新会话, 只看交接物", live: true },
  { id: "ship", title: "合入部署", does: "检查全过 + 评审通过", live: false },
];

export const STATE_TEXT: Record<StageState, string> = { off: "未接入", idle: "待触发", going: "进行中", pass: "通过", changes: "需改", failed: "失败" };

/** 一次评审运行的状态。 */
export function runState(r: WfRun): StageState {
  if (r.state === "failed") return "failed";
  if (r.state === "started") return "going";
  return r.verdict === WF_CHANGES ? "changes" : r.verdict === WF_PASS ? "pass" : "going";
}

/** 阶段图上每个阶段现在的状态: 评审看最近一次运行, 没接上的阶段是 未接入。 */
export function stageStates(runs: readonly WfRun[]): Record<StageId, StageState> {
  const out = Object.fromEntries(STAGES.map((s) => [s.id, s.live ? "idle" : "off"])) as Record<StageId, StageState>;
  const last = [...runs].sort((a, b) => b.at - a.at)[0];
  if (last) out.review = runState(last);
  return out;
}

export const ROUTE_TEXT = { done: "结束", rollback: "退回作者修", alert: "告警到群" } as const;
