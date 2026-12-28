import { PATH_CHAT_TOPIC } from "./topic";

// 原话绑定 (#2169): 群里一句原话 (room + seq) 后来对应的议题, issue, PR, 干活的 Agent 与落实到哪一步; 只前进不后退
export const BINDING_STAGES = ["dispatched", "started", "pr", "merged", "deployed", "verified"] as const;
export type BindingStage = (typeof BINDING_STAGES)[number];
export const BINDING_EVIDENCE_KINDS = ["pr", "ci", "deploy", "verify", "msg"] as const;
export type BindingEvidence = { kind: (typeof BINDING_EVIDENCE_KINDS)[number]; ref: string; at: number };
export type Binding = {
  room: string;
  seq: number;
  topic?: number;
  issues: number[];
  prs: number[];
  agents: string[];
  stage: BindingStage;
  evidence: BindingEvidence[];
  updatedAt: number;
};
export type BindingList = { bindings: Binding[] };

// 议题下的绑定 (给落实 tab #2170 读)
export const PATH_CHAT_TOPIC_BINDINGS = `${PATH_CHAT_TOPIC}/bindings`;

// 写绑定的事件: 开议题收原话, 派活, 认出 issue, 进度卡开工, PR 打开 / 合入, 部署与实测证据
export type BindingEvent =
  | { kind: "collect"; topic: number; at: number }
  | { kind: "dispatch"; agent: string; topic?: number; issue?: number; at: number }
  | { kind: "issue"; issue: number; at: number }
  | { kind: "start"; agent?: string; at: number }
  | { kind: "pr"; action: "opened" | "merged"; pr: number; url: string; at: number }
  | { kind: "deploy" | "verify"; ref: string; at: number };

const STAGE_OF: Record<BindingEvent["kind"], BindingStage> = { collect: "dispatched", dispatch: "dispatched", issue: "dispatched", start: "started", pr: "pr", deploy: "deployed", verify: "verified" };
const rank = (s: BindingStage) => BINDING_STAGES.indexOf(s);
const addTo = <T>(xs: readonly T[], x: T | undefined): T[] => (x === undefined || xs.includes(x) ? [...xs] : [...xs, x]);

function evidenceOf(ev: BindingEvent): BindingEvidence | undefined {
  if (ev.kind === "pr") return { kind: "pr", ref: ev.url || `#${ev.pr}`, at: ev.at };
  if (ev.kind === "deploy" || ev.kind === "verify") return { kind: ev.kind, ref: ev.ref, at: ev.at };
  return undefined;
}

/** 一个事件并进绑定: 集合只增, 议题先到先得, 阶段取较高的, 证据按 kind + ref 去重; 没变时原样返回同一个对象 (重放幂等, 存储据此不写)。
 * 实测只认部署之后的 (合入前跑的测试不算线上实测, 合入未部署要停在黄), 部署之前来的 verify 原样返回。 */
export function applyBindingEvent(b: Binding | undefined, key: { room: string; seq: number }, ev: BindingEvent): Binding {
  const cur: Binding = b ?? { room: key.room, seq: key.seq, issues: [], prs: [], agents: [], stage: "dispatched", evidence: [], updatedAt: ev.at };
  if (ev.kind === "verify" && rank(cur.stage) < rank("deployed")) return b ?? cur;
  const target = ev.kind === "pr" && ev.action === "merged" ? "merged" : STAGE_OF[ev.kind];
  const topic = cur.topic ?? (ev.kind === "collect" || ev.kind === "dispatch" ? ev.topic : undefined);
  const proof = evidenceOf(ev);
  const next: Binding = {
    ...cur,
    ...(topic !== undefined ? { topic } : {}),
    issues: addTo(cur.issues, ev.kind === "issue" || ev.kind === "dispatch" ? ev.issue : undefined),
    prs: addTo(cur.prs, ev.kind === "pr" ? ev.pr : undefined),
    agents: addTo(cur.agents, ev.kind === "dispatch" || ev.kind === "start" ? ev.agent || undefined : undefined),
    stage: rank(target) > rank(cur.stage) ? target : cur.stage,
    evidence: proof && !cur.evidence.some((e) => e.kind === proof.kind && e.ref === proof.ref) ? [...cur.evidence, proof] : cur.evidence,
  };
  if (b && JSON.stringify(next) === JSON.stringify(b)) return b;
  return { ...next, updatedAt: b ? Math.max(b.updatedAt, ev.at) : ev.at };
}

const TAIL_ISSUE_RE = /-i(\d{1,7})$/;

/** 分支名末尾 -iN 认的 issue 号 (hxoa worker 分支 hxoa/<身份>-<令牌>-i<N>), 认不出返回 null。 */
export function issueOfBranchTail(branch: string | undefined): number | null {
  const m = branch ? TAIL_ISSUE_RE.exec(branch) : null;
  return m ? Number(m[1]) : null;
}

const SQUASH_PR_RE = /\(#(\d{1,7})\)\s*$/;

/** squash 合入提交标题末尾 "(#N)" 认的 PR 号 (部署跑在这个提交上, 据此连回原话), 认不出返回 null。 */
export function prOfCommitTitle(message: string | undefined): number | null {
  const m = message ? SQUASH_PR_RE.exec(message.split("\n", 1)[0]!) : null;
  return m ? Number(m[1]) : null;
}
