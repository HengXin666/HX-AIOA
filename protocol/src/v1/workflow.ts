import { API_V1 } from "./constants";

// Agent 工作流 (#768) 的第一个节点: 独立评审 (#769); Actions 组交接物签名 POST 一次, 服务端新开评审会话, 回复切段发 PR 评论, 需改回滚或告警
export const PATH_WORKFLOW_REVIEW = `${API_V1}/workflow/review`;
/** GET 主人看工作流运行记录 (#806): 最近的评审运行与是否启用。 */
export const PATH_WORKFLOW_RUNS = `${API_V1}/workflow/runs`;
export const WF_RUNS_LIMIT = 30;
// 签的是 `${秒级时间戳}.${原始正文}`, 签名头写 sha256=<hex>
export const WF_TS_HEADER = "X-Workflow-Timestamp";
export const WF_SIG_HEADER = "X-Workflow-Signature";
export const WF_SIG_PREFIX = "sha256=";
export const WF_MAX_SKEW_MS = 300_000;
// 同一 PR 之前需改到这么多次就不再回滚, 告警群
export const WF_MAX_ROLLBACKS = 2;
export const WF_DIFF_MAX = 60_000;
// 最近 24 小时最多开这么多个评审会话
export const WF_DAILY_MAX = 50;
export const WF_SECTION_IXD = "交互评审";
export const WF_SECTION_CF = "CF 额度评审";
export const WF_SECTION_CODE = "代码评审";
export const WF_SECTIONS = [WF_SECTION_IXD, WF_SECTION_CF, WF_SECTION_CODE] as const;
export const WF_PASS = "通过";
export const WF_CHANGES = "需改";
export const WF_NODE_LABEL = "独立评审节点";
export const WF_AUTHOR_MARK = "作者会话";
const SHA_SHOWN = 7;
const FILES_MAX = 3000;
const ISSUES_MAX = 10;
const SHOTS_MAX = 30;
const TEXT_MAX = 70_000;

export type WfSection = (typeof WF_SECTIONS)[number];
export type WfVerdict = typeof WF_PASS | typeof WF_CHANGES;
export type WfRoute = "done" | "rollback" | "alert";
export type WfPr = { repo: string; number: number; sha: string; url: string; title: string; body: string; author: string };
export type WfIssue = { number: number; title: string; body: string; brief?: string };
// gates: ui 改了两端界面, billing 碰了 CF 计费面 (tools/cf-gate-rules.json), newFiles 新增的行为文件
export type WfGates = { ui: boolean; billing: boolean; newFiles: string[] };
// 交接物: 评审者只拿到它; reviewer 是评审 Agent 的外接令牌 id, alert 是告警群号, authorSession 是作者会话的外接令牌 id (PR 正文写的)
export type WfHandoff = { pr: WfPr; diff: string; diffTruncated: boolean; files: string[]; issues: WfIssue[]; shots: string[]; gates: WfGates; reviewer: string; alert: string; authorSession?: string };
export type WfSession = { gateway: string; accountId: string; projectId: string };
export type WfRunState = "started" | "settled" | "failed";
// 运行记录: 一行一个 repo#pr@sha, 开始与落定各写; uid 是评审令牌颁发人, rollbacks 是落定后这个 PR 累计需改的次数
export type WfRun = {
  key: string;
  repo: string;
  number: number;
  sha: string;
  node: "review";
  attempt: number;
  state: WfRunState;
  session: WfSession;
  uid: string;
  reviewer: string;
  name: string;
  alert: string;
  author?: string;
  url: string;
  title: string;
  verdict?: WfVerdict;
  rollbacks: number;
  route?: WfRoute;
  at: number;
  doneAt?: number;
};
/** GET /api/v1/workflow/runs 的回包: enabled = 服务端配了验签密钥 (Actions 能把 PR 事件送进来)。 */
export type WfRunsResp = { enabled: boolean; runs: WfRun[] };

export type WfReview = { sections: { name: WfSection; body: string }[]; verdict: WfVerdict | null };

// 给蓝图编辑器 (#768 后续) 留的图: 与 @hx/ui/blueprint 图 JSON 同构, exec 引脚是控制流, data 引脚是交接物; 现在只有类型
export type WfNodeKind = "research" | "dev" | "test" | "pr" | "review" | "ship";
export type WfExit = "pass" | "changes" | "failed";
export type WfPin = { node: string; pin: string };
export type WfEdge = { from: WfPin; to: WfPin };
export type WfNode = { id: string; kind: WfNodeKind; agent?: string; prompt?: string; in: string[]; out: string[]; exits: WfExit[]; session: "fresh" };
export type WfGraph = { id: string; name: string; version: number; nodes: WfNode[]; edges: WfEdge[]; limits: { maxRollbacks: number; maxRuns: number }; alert: string };

type Obj = Record<string, unknown>;
const objOf = (v: unknown): Obj | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Obj) : null);
const str = (v: unknown, max = TEXT_MAX): v is string => typeof v === "string" && v.length <= max;
const strs = (v: unknown, max: number): v is string[] => Array.isArray(v) && v.length <= max && v.every((x) => str(x, 2000));
const posInt = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v > 0;
const REPO_RE = /^[\w.-]+\/[\w.-]+$/;
const SHA_RE = /^[0-9a-f]{7,40}$/;
const ID_RE = /^\S{1,200}$/;
const SHOT_RE = /^https:\/\/\S+$/;
const AUTHOR_RE = new RegExp(`^\\s*${WF_AUTHOR_MARK}\\s*[:：]\\s*(\\S+)\\s*$`, "m");
const VERDICT_RE = new RegExp(`^结论\\s*[:：]\\s*(${WF_PASS}|${WF_CHANGES})\\s*$`);

function parsePr(v: unknown): WfPr | string {
  const p = objOf(v);
  if (!p) return "pr 要是对象";
  if (!str(p.repo, 200) || !REPO_RE.test(p.repo)) return "pr.repo 要写 owner/name";
  if (!posInt(p.number)) return "pr.number 要是正整数";
  if (!str(p.sha, 40) || !SHA_RE.test(p.sha)) return "pr.sha 要是小写十六进制提交号";
  for (const k of ["url", "title", "body", "author"] as const) if (!str(p[k])) return `pr.${k} 要是字符串`;
  return { repo: p.repo, number: p.number, sha: p.sha, url: p.url as string, title: p.title as string, body: p.body as string, author: p.author as string };
}

function parseIssue(v: unknown): WfIssue | string {
  const i = objOf(v);
  if (!i || !posInt(i.number) || !str(i.title) || !str(i.body)) return "issues 每项要有 number, title, body";
  if (i.brief !== undefined && !str(i.brief)) return "issues 的 brief 要是字符串";
  return { number: i.number, title: i.title, body: i.body, ...(typeof i.brief === "string" ? { brief: i.brief } : {}) };
}

/** 边界解析交接物: 不认的字段丢掉, 形状不对返回中文原因。 */
export function parseWfHandoff(v: unknown): WfHandoff | string {
  const o = objOf(v);
  if (!o) return "交接物要是 JSON 对象";
  const pr = parsePr(o.pr);
  if (typeof pr === "string") return pr;
  if (!str(o.diff, WF_DIFF_MAX)) return `diff 要是字符串, 最多 ${WF_DIFF_MAX} 字`;
  if (typeof o.diffTruncated !== "boolean") return "diffTruncated 要是布尔";
  if (!strs(o.files, FILES_MAX)) return `files 要是字符串数组, 最多 ${FILES_MAX} 项`;
  if (!Array.isArray(o.issues) || o.issues.length > ISSUES_MAX) return `issues 要是数组, 最多 ${ISSUES_MAX} 项`;
  const issues: WfIssue[] = [];
  for (const x of o.issues) {
    const i = parseIssue(x);
    if (typeof i === "string") return i;
    issues.push(i);
  }
  if (!strs(o.shots, SHOTS_MAX) || !o.shots.every((s) => SHOT_RE.test(s))) return `shots 要是 https 链接数组, 最多 ${SHOTS_MAX} 项`;
  const g = objOf(o.gates);
  if (!g || typeof g.ui !== "boolean" || typeof g.billing !== "boolean" || !strs(g.newFiles, FILES_MAX)) return "gates 要有 ui, billing (布尔) 与 newFiles (字符串数组)";
  if (!str(o.reviewer, 200) || !ID_RE.test(o.reviewer)) return "reviewer 要是评审 Agent 的令牌 id";
  if (!str(o.alert, 200) || !ID_RE.test(o.alert)) return "alert 要是告警群号";
  if (o.authorSession !== undefined && (!str(o.authorSession, 200) || !ID_RE.test(o.authorSession))) return "authorSession 要是令牌 id";
  return { pr, diff: o.diff, diffTruncated: o.diffTruncated, files: o.files, issues, shots: o.shots, gates: { ui: g.ui, billing: g.billing, newFiles: g.newFiles }, reviewer: o.reviewer, alert: o.alert, ...(typeof o.authorSession === "string" ? { authorSession: o.authorSession } : {}) };
}

export const wfRunKey = (repo: string, number: number, sha: string): string => `${repo}#${number}@${sha}`;

const sectionOf = (line: string): WfSection | null => {
  if (!line.startsWith("## ")) return null;
  const name = line.slice(3).trim();
  return (WF_SECTIONS as readonly string[]).includes(name) ? (name as WfSection) : null;
};

/** 评审回复切段: 行首 `## <段名>` 起一段 (只认三个段名, 别的 `## ` 留在上一段里, 同名取第一段); 结论取 `## 代码评审` 段末行 `结论: 通过|需改`。 */
export function parseReview(text: string): WfReview {
  const sections: WfReview["sections"] = [];
  let cur: { name: WfSection; lines: string[] } | null = null;
  const close = () => {
    if (cur && !sections.some((s) => s.name === cur!.name)) sections.push({ name: cur.name, body: cur.lines.join("\n").trim() });
  };
  for (const line of text.replace(/\r\n/g, "\n").split("\n")) {
    const name = sectionOf(line);
    if (name) {
      close();
      cur = { name, lines: [] };
    } else cur?.lines.push(line);
  }
  close();
  const code = sections.find((s) => s.name === WF_SECTION_CODE);
  const last = code?.body.split("\n").filter((l) => l.trim()).pop()?.trim() ?? "";
  const m = VERDICT_RE.exec(last);
  return { sections, verdict: m ? (m[1] as WfVerdict) : null };
}

/** 去向: 通过结束; 需改且之前需改次数没到上限回滚作者; 再需改或认不出结论告警。 */
export function reviewRoute(rollbacks: number, verdict: WfVerdict | null, max = WF_MAX_ROLLBACKS): WfRoute {
  if (verdict === WF_PASS) return "done";
  if (verdict === WF_CHANGES && rollbacks < max) return "rollback";
  return "alert";
}

/** 一段评审发成 PR 评论: 首行段名 (ixd-gate / cf-gate 按首行认), 第二行标明独立评审节点, Agent 名与提交。 */
export const reviewComment = (section: { name: string; body: string }, agentName: string, sha: string): string => `## ${section.name}\n${WF_NODE_LABEL} · ${agentName} · ${sha.slice(0, SHA_SHOWN)}\n\n${section.body}`;

/** PR 正文里写的 `作者会话: <令牌 id>`; 没写返回 undefined。 */
export const authorSessionOf = (prBody: string): string | undefined => AUTHOR_RE.exec(prBody)?.[1];

export const wfSignText = (ts: string, body: string): string => `${ts}.${body}`;

/** 评审会话的标题: `评审 PR #N @<sha 前 7 位>`。 */
export const wfReviewTitle = (number: number, sha: string): string => `评审 PR #${number} @${sha.slice(0, SHA_SHOWN)}`;
