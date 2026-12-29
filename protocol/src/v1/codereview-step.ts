// 发现台账状态机 (#2273 设计第 2.4 节): 一张表 findingStep, 别处不判状态; 评审 Agent 的结论, 服务端的锚丢 / PR 关与重开, 主人在界面关掉都只经这里
import type { CrFinding, CrFindingStatus } from "./codereview";
import { CR_VERDICT_KINDS, type CrVerdictKind } from "./codereview-submit";

// 服务端与主人发起的一步: lose 锚定窗口在新提交里找不到或不止一处; close PR 关掉; restore PR 重开; owner 主人在界面关掉
export const CR_SERVER_STEPS = ["lose", "close", "restore", "owner"] as const;
export type CrServerStep = (typeof CR_SERVER_STEPS)[number];
export type CrStep = CrVerdictKind | CrServerStep;

export const CR_STATUS_LABEL: Record<CrFindingStatus, string> = { open: "未解决", lost: "待重锚", resolved: "已解决", wontfix: "不改", closed: "已关" };

// 从哪个状态走哪一步到哪个状态; close 与 restore 不在表里 (任意非 closed 都能关, 重开回关前状态)
const TABLE: Record<CrFindingStatus, Partial<Record<CrStep, CrFindingStatus>>> = {
  open: { still: "open", resolved: "resolved", wontfix: "wontfix", lose: "lost", owner: "resolved" },
  lost: { reanchor: "open", resolved: "resolved", owner: "resolved" },
  wontfix: { lose: "lost" },
  resolved: { reopen: "open" },
  closed: {},
};

/** 走一步: 回新条目 (状态与关前状态已改好, 别的字段由调用方补), 不许走回 null。 */
export function findingStep(f: CrFinding, step: CrStep): CrFinding | null {
  if (step === "close") return f.status === "closed" ? null : { ...f, status: "closed", body: { ...f.body, prior: f.status } };
  if (step === "restore") {
    if (f.status !== "closed") return null;
    const { prior, ...body } = f.body;
    return { ...f, status: prior && prior !== "closed" ? prior : "open", body };
  }
  const to = TABLE[f.status][step];
  return to ? { ...f, status: to } : null;
}

/** 这个状态的条目评审 Agent 能给哪些结论 (闸门的理由与任务卡用)。 */
export const crVerdictsFor = (status: CrFindingStatus): CrVerdictKind[] => CR_VERDICT_KINDS.filter((k) => TABLE[status][k] !== undefined);
