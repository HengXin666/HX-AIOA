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
  // 已关的 issue, 已合入与没合就关的 PR (空时不写, 老行原样); fake 是假完成的原因 (#2171), reducer 每次重算
  closedIssues?: number[];
  mergedPrs?: number[];
  droppedPrs?: number[];
  fake?: BindingFake;
};
// 假完成 (#2171): issue 全关了, 但还有开着的 PR (实测之前), 或还没部署
export type BindingFake = "open-pr" | "no-deploy";
export type BindingList = { bindings: Binding[] };

// 议题下的绑定 (给落实 tab #2170 读)
export const PATH_CHAT_TOPIC_BINDINGS = `${PATH_CHAT_TOPIC}/bindings`;

// 写绑定的事件: 开议题收原话, 派活, 认出 issue, 进度卡开工, PR 打开 / 合入, 部署与实测证据
export type BindingEvent =
  | { kind: "collect"; topic: number; at: number }
  | { kind: "dispatch"; agent: string; topic?: number; issue?: number; at: number }
  | { kind: "issue"; issue: number; at: number }
  | { kind: "start"; agent?: string; at: number }
  | { kind: "pr"; action: "opened" | "merged" | "closed"; pr: number; url: string; closes?: number[]; at: number }
  | { kind: "issue-state"; issue: number; closed: boolean; at: number }
  | { kind: "deploy" | "verify"; ref: string; at: number };

const STAGE_OF: Record<BindingEvent["kind"], BindingStage> = { collect: "dispatched", dispatch: "dispatched", issue: "dispatched", "issue-state": "dispatched", start: "started", pr: "pr", deploy: "deployed", verify: "verified" };
const rank = (s: BindingStage) => BINDING_STAGES.indexOf(s);
const addTo = <T>(xs: readonly T[], x: T | undefined): T[] => (x === undefined || xs.includes(x) ? [...xs] : [...xs, x]);

function evidenceOf(ev: BindingEvent): BindingEvidence | undefined {
  if (ev.kind === "pr" && ev.action !== "closed") return { kind: "pr", ref: ev.url || `#${ev.pr}`, at: ev.at };
  if (ev.kind === "deploy" || ev.kind === "verify") return { kind: ev.kind, ref: ev.ref, at: ev.at };
  return undefined;
}

// 空集合不写进行, 老行重放时 JSON 不变
const opt = <K extends "closedIssues" | "mergedPrs" | "droppedPrs">(k: K, xs: number[]): Partial<Binding> => (xs.length ? { [k]: xs } : {});

/** 假完成的原因 (#2171): issue 全关了, 还有开着的 PR 且没实测是 open-pr, 没开着的但还没部署是 no-deploy; 证据补齐就没有。 */
export function bindingFake(b: Binding): BindingFake | undefined {
  const closed = b.closedIssues ?? [];
  if (!b.issues.length || !b.issues.every((n) => closed.includes(n))) return undefined;
  const shut = [...(b.mergedPrs ?? []), ...(b.droppedPrs ?? [])];
  if (b.prs.some((n) => !shut.includes(n)) && rank(b.stage) < rank("verified")) return "open-pr";
  return rank(b.stage) < rank("deployed") ? "no-deploy" : undefined;
}

/** 一个事件并进绑定: 集合只增, 议题先到先得, 阶段取较高的, 证据按 kind + ref 去重; 没变时原样返回同一个对象 (重放幂等, 存储据此不写)。
 * 实测只认部署之后的 (合入前跑的测试不算线上实测, 合入未部署要停在黄), 部署之前来的 verify 原样返回。
 * PR 没合就关, issue 关与重开只改认得的那几个, 不推进阶段; 合入带的 closes 是 GitHub 随合入关掉的 issue。 */
export function applyBindingEvent(b: Binding | undefined, key: { room: string; seq: number }, ev: BindingEvent): Binding {
  const cur: Binding = b ?? { room: key.room, seq: key.seq, issues: [], prs: [], agents: [], stage: "dispatched", evidence: [], updatedAt: ev.at };
  if (ev.kind === "verify" && rank(cur.stage) < rank("deployed")) return b ?? cur;
  if (ev.kind === "pr" && ev.action === "closed" && !cur.prs.includes(ev.pr)) return b ?? cur;
  if (ev.kind === "issue-state" && !cur.issues.includes(ev.issue)) return b ?? cur;
  const merged = ev.kind === "pr" && ev.action === "merged";
  const target = merged ? "merged" : ev.kind === "pr" && ev.action === "closed" ? cur.stage : STAGE_OF[ev.kind];
  const topic = cur.topic ?? (ev.kind === "collect" || ev.kind === "dispatch" ? ev.topic : undefined);
  const proof = evidenceOf(ev);
  let closed = cur.closedIssues ?? [];
  if (merged) for (const n of ev.closes ?? []) closed = addTo(closed, n);
  if (ev.kind === "issue-state") closed = ev.closed ? addTo(closed, ev.issue) : closed.filter((n) => n !== ev.issue);
  const { closedIssues: _c, mergedPrs: _m, droppedPrs: _d, fake: _f, ...rest } = cur;
  const next: Binding = {
    ...rest,
    ...(topic !== undefined ? { topic } : {}),
    issues: addTo(cur.issues, ev.kind === "issue" || ev.kind === "dispatch" ? ev.issue : undefined),
    prs: addTo(cur.prs, ev.kind === "pr" && ev.action !== "closed" ? ev.pr : undefined),
    agents: addTo(cur.agents, ev.kind === "dispatch" || ev.kind === "start" ? ev.agent || undefined : undefined),
    stage: rank(target) > rank(cur.stage) ? target : cur.stage,
    evidence: proof && !cur.evidence.some((e) => e.kind === proof.kind && e.ref === proof.ref) ? [...cur.evidence, proof] : cur.evidence,
    ...opt("closedIssues", closed),
    ...opt("mergedPrs", addTo(cur.mergedPrs ?? [], merged ? ev.pr : undefined)),
    ...opt("droppedPrs", addTo(cur.droppedPrs ?? [], ev.kind === "pr" && ev.action === "closed" ? ev.pr : undefined)),
  };
  const fake = bindingFake(next);
  if (fake) next.fake = fake;
  if (b && JSON.stringify(next) === JSON.stringify(b)) return b;
  return { ...next, updatedAt: b ? Math.max(b.updatedAt, ev.at) : ev.at };
}

// 前进到这几步才告诉说原话的人 (主人: "一有结论就通知我, 上线了也通知")
const NOTICE_STAGES: readonly BindingStage[] = ["merged", "deployed", "verified"];
export type BindingNotice = { stage?: BindingStage; fake?: BindingFake };

/** 一次写入该不该提醒: 阶段前进到合入 / 部署 / 实测, 或新标上假完成 (换了原因也算); 合入当下还没部署是常态, 只标不提。重放返回同一对象, 这里给 null。 */
export function bindingNotice(was: Binding | undefined, now: Binding): BindingNotice | null {
  if (was === now) return null;
  const up = rank(now.stage) > rank(was?.stage ?? "dispatched") && NOTICE_STAGES.includes(now.stage) ? now.stage : undefined;
  const fresh = now.fake && now.fake !== was?.fake ? now.fake : undefined;
  const fake = fresh === "no-deploy" && up === "merged" ? undefined : fresh;
  return up || fake ? { ...(up ? { stage: up } : {}), ...(fake ? { fake } : {}) } : null;
}

const QUOTE_MAX = 20;
const STAGE_TEXT: Partial<Record<BindingStage, string>> = { merged: "已合入", deployed: "已部署上线", verified: "已线上实测" };
const prList = (ns: number[]) => ns.map((n) => `PR #${n}`).join(", ");

/** 提醒正文: 你 12-27 说的「原话前 20 字」已合入 PR #2214 · 议题#23915 · issue #2169; 假完成另写原因。 */
export function bindingNoticeText(b: Binding, n: BindingNotice, when: string, said: string): string {
  const flat = said.replace(/\s+/g, " ").trim();
  const quote = flat.length > QUOTE_MAX ? `${flat.slice(0, QUOTE_MAX)}…` : flat;
  const merged = b.mergedPrs ?? [];
  const open = b.prs.filter((x) => !merged.includes(x) && !(b.droppedPrs ?? []).includes(x));
  const head = n.stage ? `${STAGE_TEXT[n.stage]}${merged.length ? ` ${prList(merged)}` : ""}` : "的 issue 都关了";
  // 前进时还挂着开着的 PR 也带上, 合入当下的还没部署不带
  const fake = n.fake ?? (b.fake === "open-pr" ? b.fake : undefined);
  const why = fake === "open-pr" ? `假完成: ${prList(open)} 还开着` : fake === "no-deploy" ? "假完成: 还没部署上线" : "";
  const refs = [...(b.topic ? [`议题#${b.topic}`] : []), ...(b.issues.length ? [b.issues.map((x) => `issue #${x}`).join(", ")] : [])];
  return `你 ${when} 说的「${quote}」${head}${refs.length ? ` · ${refs.join(" · ")}` : ""}${why ? `; ${why}` : ""}`;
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
