import { PATH_CHAT_TOPIC } from "./topic";

// 原话绑定 (#2169): 群里一句原话 (room + seq) 后来对应的议题, issue, PR, 干活的 Agent 与落实到哪一步; 只前进不后退
export const BINDING_STAGES = ["dispatched", "started", "pr", "merged", "deployed", "verified"] as const;
export type BindingStage = (typeof BINDING_STAGES)[number];
// shot 是截图 (ref 为 https 图片地址)
export const BINDING_EVIDENCE_KINDS = ["pr", "ci", "deploy", "verify", "msg", "shot"] as const;
export type BindingEvidence = { kind: (typeof BINDING_EVIDENCE_KINDS)[number]; ref: string; at: number };
export const BINDING_VERDICTS = ["pass", "reject"] as const;
export type BindingVerdict = (typeof BINDING_VERDICTS)[number];
// 主人验收 (#2622): 通过 = 主人说了算, 推进到验收格; 打回带一句话给执行者, 不退阶段
export type BindingReview = { verdict: BindingVerdict; note?: string; by: string; at: number };
// 没有群消息的原话 (手工登记, #2622)
export type BindingSaid = { text: string; name: string; ts: number };
export const REVIEW_PASS_REF = "主人验收通过";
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
  // 登记的原话, 怎么点进去实操 (站内 #/ 路由或 https 地址), 主人验收 (#2622); 空时不写
  said?: BindingSaid;
  entry?: string;
  review?: BindingReview;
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
  | { kind: "deploy" | "verify"; ref: string; at: number }
  | { kind: "register"; text: string; name: string; agents: string[]; issues: number[]; prs: number[]; entry?: string; shots?: string[]; at: number }
  | { kind: "evidence"; entry?: string; shots?: string[]; at: number }
  | { kind: "review"; verdict: BindingVerdict; note?: string; by: string; at: number };

const STAGE_OF: Record<BindingEvent["kind"], BindingStage> = {
  collect: "dispatched",
  dispatch: "dispatched",
  issue: "dispatched",
  "issue-state": "dispatched",
  start: "started",
  pr: "pr",
  deploy: "deployed",
  verify: "verified",
  register: "dispatched",
  evidence: "dispatched",
  review: "dispatched",
};
// 执行者有进展: 打回标记随之清掉, 回到待验收
const PROGRESS: readonly BindingEvent["kind"][] = ["start", "pr", "deploy", "verify", "evidence"];
const rank = (s: BindingStage) => BINDING_STAGES.indexOf(s);
const addTo = <T>(xs: readonly T[], x: T | undefined): T[] => (x === undefined || xs.includes(x) ? [...xs] : [...xs, x]);
const addAll = <T>(xs: readonly T[], ys: readonly T[]): T[] => ys.reduce<T[]>((a, y) => addTo(a, y), [...xs]);

function evidenceOf(ev: BindingEvent): BindingEvidence[] {
  if (ev.kind === "pr" && ev.action !== "closed") return [{ kind: "pr", ref: ev.url || `#${ev.pr}`, at: ev.at }];
  if (ev.kind === "deploy" || ev.kind === "verify") return [{ kind: ev.kind, ref: ev.ref, at: ev.at }];
  if (ev.kind === "register" || ev.kind === "evidence") return (ev.shots ?? []).map((ref) => ({ kind: "shot", ref, at: ev.at }));
  if (ev.kind === "review" && ev.verdict === "pass") return [{ kind: "verify", ref: REVIEW_PASS_REF, at: ev.at }];
  return [];
}

function stageOf(cur: Binding, ev: BindingEvent): BindingStage {
  if (ev.kind === "pr") return ev.action === "merged" ? "merged" : ev.action === "closed" ? cur.stage : "pr";
  if (ev.kind === "register") return ev.prs.length ? "pr" : "dispatched";
  if (ev.kind === "review") return ev.verdict === "pass" ? "verified" : cur.stage;
  return STAGE_OF[ev.kind];
}

// 同一结论同一句话再来一次不改行 (重放幂等)
function reviewOf(cur: Binding, ev: BindingEvent): BindingReview | undefined {
  if (ev.kind !== "review") return cur.review;
  if (cur.review?.verdict === ev.verdict && cur.review.note === ev.note) return cur.review;
  return { verdict: ev.verdict, ...(ev.note ? { note: ev.note } : {}), by: ev.by, at: ev.at };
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
  const target = stageOf(cur, ev);
  const topic = cur.topic ?? (ev.kind === "collect" || ev.kind === "dispatch" ? ev.topic : undefined);
  const proofs = evidenceOf(ev).filter((p, i, all) => !cur.evidence.some((e) => e.kind === p.kind && e.ref === p.ref) && all.findIndex((q) => q.ref === p.ref) === i);
  const reg = ev.kind === "register" ? ev : undefined;
  const entry = (ev.kind === "register" || ev.kind === "evidence") && ev.entry ? ev.entry : cur.entry;
  const said = cur.said ?? (reg ? { text: reg.text, name: reg.name, ts: reg.at } : undefined);
  const review = reviewOf(cur, ev);
  let closed = cur.closedIssues ?? [];
  if (merged) for (const n of ev.closes ?? []) closed = addTo(closed, n);
  if (ev.kind === "issue-state") closed = ev.closed ? addTo(closed, ev.issue) : closed.filter((n) => n !== ev.issue);
  const { closedIssues: _c, mergedPrs: _m, droppedPrs: _d, fake: _f, said: _s, entry: _e, review: _r, ...rest } = cur;
  const next: Binding = {
    ...rest,
    ...(topic !== undefined ? { topic } : {}),
    issues: addAll(addTo(cur.issues, ev.kind === "issue" || ev.kind === "dispatch" ? ev.issue : undefined), reg?.issues ?? []),
    prs: addAll(addTo(cur.prs, ev.kind === "pr" && ev.action !== "closed" ? ev.pr : undefined), reg?.prs ?? []),
    agents: addAll(addTo(cur.agents, ev.kind === "dispatch" || ev.kind === "start" ? ev.agent || undefined : undefined), reg?.agents.filter(Boolean) ?? []),
    stage: rank(target) > rank(cur.stage) ? target : cur.stage,
    evidence: proofs.length ? [...cur.evidence, ...proofs] : cur.evidence,
    ...opt("closedIssues", closed),
    ...opt("mergedPrs", addTo(cur.mergedPrs ?? [], merged ? ev.pr : undefined)),
    ...opt("droppedPrs", addTo(cur.droppedPrs ?? [], ev.kind === "pr" && ev.action === "closed" ? ev.pr : undefined)),
    ...(said ? { said } : {}),
    ...(entry ? { entry } : {}),
    ...(review ? { review } : {}),
  };
  const fake = bindingFake(next);
  if (fake) next.fake = fake;
  if (b && JSON.stringify(next) === JSON.stringify(b)) return b;
  // 打回之后真有进展 (重放不算) 才清掉打回, 通过的留着
  if (b && next.review?.verdict === "reject" && PROGRESS.includes(ev.kind)) delete next.review;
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
