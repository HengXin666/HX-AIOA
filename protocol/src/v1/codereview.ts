// 代码评审插件 (#2273) 的 id 与数据形状, 存储 (server/src/codereview/store.ts) 只认这些类型; 设计见 docs/design/code-review.md 第 2 节
export const CODEREVIEW_PLUGIN = "hengxin666.codereview";
// PR 正文里一行 `作者会话: <令牌 id>`: 写这个 PR 的 Agent 的令牌, 需改时要点发回它的会话, 选评审人时排除它的账号
export const CR_AUTHOR_MARK = "作者会话";
const AUTHOR_RE = new RegExp(`^\\s*${CR_AUTHOR_MARK}\\s*[:：]\\s*(\\S+)\\s*$`, "m");
export const crAuthorSession = (prBody: string): string | undefined => AUTHOR_RE.exec(prBody)?.[1];
// 部署没绑 REVIEW_DB 时插件不开新轮, 回这个码
export const CR_STORE_MISSING = "review_store_missing";

export const CR_CONTEXTS = ["workspace", "diff"] as const;
export const CR_RUN_STATES = ["idle", "queued", "running", "final", "closed", "stopped"] as const;
export const CR_VERDICTS = ["pass", "changes", ""] as const;
export const CR_ROUND_KINDS = ["full", "follow", "reply"] as const;
export const CR_ROUND_STATES = ["dispatched", "submitted", "published", "expired", "failed"] as const;
export const CR_SIDES = ["RIGHT", "LEFT"] as const;
export const CR_SEVERITIES = ["must", "should", "nit"] as const;
// lost (锚丢了) 不是终态, 与 open 一样待核对; 唯一的终态 closed 随 PR 关掉才有
export const CR_FINDING_STATUSES = ["open", "resolved", "wontfix", "lost", "closed"] as const;
export const CR_HINTS = ["", "gh-resolved"] as const;

export type CrContext = (typeof CR_CONTEXTS)[number];
export type CrRunState = (typeof CR_RUN_STATES)[number];
export type CrVerdict = (typeof CR_VERDICTS)[number];
export type CrRoundKind = (typeof CR_ROUND_KINDS)[number];
export type CrRoundState = (typeof CR_ROUND_STATES)[number];
export type CrSide = (typeof CR_SIDES)[number];
export type CrSeverity = (typeof CR_SEVERITIES)[number];
export type CrFindingStatus = (typeof CR_FINDING_STATUSES)[number];
export type CrHint = (typeof CR_HINTS)[number];
// 正常轮从 "1" 起, 答复轮记 r1 r2, 不占轮次上限
export type CrRoundNo = `${number}` | `r${number}`;

// 一个 PR 的评审; 主键带账号, 两个账号配同一仓库互不覆盖
export type CrRunKey = { uid: string; repo: string; number: number };

export type CrRepo = {
  uid: string;
  repo: string;
  enabled: boolean;
  context: CrContext;
  rounds: number;
  pool: string;
  notes: string;
  ignore: string[];
  updated: number;
};

export type CrRun = CrRunKey & {
  state: CrRunState;
  head: string;
  base: string;
  reviewed: string;
  round: number;
  replies: number;
  misses: number;
  due: number;
  verdict: CrVerdict;
  summary: string;
  updated: number;
};

// files: 文件补丁哈希 (基线丢失时用); ms: 耗时; rejected: 闸门拒了几条; submission: 过了闸门的那份结果, 发布时据它发行评与线程回复
// wsBlock: 工作区不通降级成只看 diff 的原因; why: 本轮没开成, 超时或被新提交顶掉的原因; agent: 选中的评审 Agent 名
// seen: 开轮时每个跟踪号的线程里最后一条评论 id (发布后记回台账); talk: 有新回复的跟踪号 (答复轮只核对它们)
export type CrRoundMeta = { files?: Record<string, string>; ms?: number; rejected?: number; submission?: import("./codereview-submit").CrSubmission; wsBlock?: string; why?: string; agent?: string; seen?: Record<string, number>; talk?: string[] };

export type CrRound = CrRunKey & {
  n: CrRoundNo;
  kind: CrRoundKind;
  head: string;
  prev: string;
  base: string;
  mode: CrContext;
  state: CrRoundState;
  grant: string;
  gateway: string;
  account: string;
  project: string;
  tries: number;
  review: string;
  meta: CrRoundMeta | null;
  at: number;
  done: number;
};

// prior: PR 关掉进 closed 前的状态, 重开时据它恢复 (放在 JSON 列里, 线上表不加列)
export type CrFindingBody = { why: string; suggestion: string; evidence: string; prior?: CrFindingStatus };

// 发现台账, 线程映射并在这一行 (还没发布时 thread / url 为空, root / seen / ours 为 0)
export type CrFinding = CrRunKey & {
  fp: string;
  track: string;
  path: string;
  line: number;
  side: CrSide;
  window: string;
  severity: CrSeverity;
  title: string;
  body: CrFindingBody;
  status: CrFindingStatus;
  first: number;
  last: number;
  thread: string;
  root: number;
  url: string;
  seen: number;
  ours: number;
  hint: CrHint;
  reason: string;
  reopened: number;
};

// 台账的一步: add 只在这条 fp 还没有时插入; set 只在当前状态等于 from 时整条替换; 重跑同一批收敛到同一结果
export type CrLedgerOp = { kind: "add"; finding: CrFinding } | { kind: "set"; from: CrFindingStatus; finding: CrFinding };
