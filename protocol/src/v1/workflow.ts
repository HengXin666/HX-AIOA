import { API_V1 } from "./constants";

// Agent 工作流 (#768) 的第一个节点: 独立评审 (#769); Actions 组交接物签名 POST 一次, 服务端新开评审会话, 回复切段发 PR 评论, 需改回滚或告警
export const PATH_WORKFLOW_REVIEW = `${API_V1}/workflow/review`;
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

export type WfReview = { sections: { name: WfSection; body: string }[]; verdict: WfVerdict | null };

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

// ---- 用户工作流 (#819): 创建者在蓝图上编排, 每个 Agent 节点选本群的桥接云 Agent 写提示词, 运行时在群里依次 @ ----
// 图与 @hx/ui/blueprint 的图 JSON 同构 (节点 type / x / y / values, 连线 from / to 引脚), 编辑器直接读写; 节点参数放 values, 由 flowSpec 在边界解析
export const PATH_FLOWS = `${API_V1}/flows`;
export const PATH_FLOW = `${API_V1}/flows/{id}`;
export const PATH_FLOW_START = `${API_V1}/flows/{id}/run`;
export const PATH_FLOW_RUN_ACT = `${API_V1}/flow-runs/{id}/{act}`;
export const FLOW_QUERY_CHANNEL = "channel";
export const FLOW_RUN_ACTS = ["stop", "continue"] as const;
export type FlowRunAct = (typeof FLOW_RUN_ACTS)[number];
export const FLOW_NAME_MAX = 40;
export const FLOW_NODES_MAX = 40;
export const FLOW_EDGES_MAX = 80;
export const FLOW_TEXT_MAX = 8000;
// 一步输出最多留这么多字传给下一步
export const FLOW_OUTPUT_MAX = 8000;
// 一次运行最多走这么多步 (防发到群之类不 @ 的节点连成环空转)
export const FLOW_STEPS_MAX = 40;
export const FLOW_LOOPS_DEFAULT = 2;
export const FLOW_LOOPS_MAX = 10;
export const FLOW_RUNS_SHOWN = 20;
export const FLOW_VAR_INPUT = "{{输入}}";
export const FLOW_VAR_TRIGGER = "{{触发}}";
export const FLOW_SOURCE_TYPE = "workflow";
export const flowSourceId = (flowId: string): string => `workflow:${flowId}`;
export const flowSourceName = (name: string): string => `工作流 ${name}`;

export const FLOW_IN = "in";
export const FLOW_THEN = "then";
export const FLOW_PASS = "pass";
export const FLOW_CHANGES = "changes";
export const FLOW_OTHER = "other";
// 节点种类表: 进线, 出口引脚与默认参数; 编辑器的节点库与服务端的推进都按它
export const FLOW_KINDS = {
  "wf.trigger": { kind: "trigger", title: "触发", input: false, outs: [FLOW_THEN], values: { mode: "manual", keyword: "" } },
  "wf.agent": { kind: "agent", title: "Agent 做一步", input: true, outs: [FLOW_THEN], values: { agent: "", prompt: FLOW_VAR_INPUT, session: "resume" } },
  "wf.judge": { kind: "judge", title: "判断", input: true, outs: [FLOW_PASS, FLOW_CHANGES, FLOW_OTHER], values: { pass: WF_PASS, changes: WF_CHANGES, maxLoops: FLOW_LOOPS_DEFAULT } },
  "wf.post": { kind: "post", title: "发到群", input: true, outs: [FLOW_THEN], values: { text: FLOW_VAR_INPUT } },
  "wf.confirm": { kind: "confirm", title: "等我确认", input: true, outs: [FLOW_THEN], values: { text: "" } },
} as const;
export type FlowNodeType = keyof typeof FLOW_KINDS;
export const FLOW_NODE_TYPES = Object.keys(FLOW_KINDS) as FlowNodeType[];
export const FLOW_TRIGGER: FlowNodeType = "wf.trigger";

export type FlowPin = { node: string; pin: string };
export type FlowNode = { id: string; type: FlowNodeType; x: number; y: number; title?: string; values?: Record<string, unknown> };
export type FlowEdge = { id: string; from: FlowPin; to: FlowPin };
export type FlowGraph = { nodes: FlowNode[]; edges: FlowEdge[] };
export type FlowTriggerMode = "manual" | "keyword";
export type FlowSession = "fresh" | "resume";
export type FlowSpec =
  | { kind: "trigger"; mode: FlowTriggerMode; keyword: string }
  | { kind: "agent"; agent: string; prompt: string; session: FlowSession }
  | { kind: "judge"; pass: string; changes: string; maxLoops: number }
  | { kind: "post"; text: string }
  | { kind: "confirm"; text: string };
export type FlowKind = FlowSpec["kind"];

// 工作流: owner 是创建者 (只有他改), channel 是在哪个群跑 (群成员可看)
export type Flow = { id: string; name: string; channel: string; owner: string; enabled: boolean; graph: FlowGraph; created: number; updated: number };
// 运行是状态机: running (有一步在跑) → waiting (停在等我确认) → done / failed / stopped (落定, 不再变)
export type FlowRunState = "running" | "waiting" | "done" | "failed" | "stopped";
export const FLOW_RUN_OPEN: readonly FlowRunState[] = ["running", "waiting"];
export type FlowStepState = "running" | "waiting" | "done" | "failed";
// 一步: agent 是令牌 id, seq 是这一步在群里发的那条 (Agent 步骤 = @ 那条, 回合卡引用它), exit 是走的出口, output 是这步交给下一步的文字
export type FlowStep = { node: string; kind: FlowKind; title: string; state: FlowStepState; at: number; end?: number; agent?: string; seq?: number; exit?: string; output?: string; note?: string };
export type FlowTriggerInfo = { mode: FlowTriggerMode; text: string; by: string; seq?: number };
export type FlowRun = { id: string; flow: string; name: string; channel: string; trigger: FlowTriggerInfo; state: FlowRunState; steps: FlowStep[]; loops: Record<string, number>; at: number; end?: number; note?: string };
// 等我确认的卡 (#819): owner 是能点的人 (创建者, 切点 workflow.confirm.answer 可改), by 是点了的人
export const FLOW_CONFIRM_STATES = ["waiting", "continued", "stopped"] as const;
export type FlowConfirmState = (typeof FLOW_CONFIRM_STATES)[number];
export type FlowConfirm = { state: FlowConfirmState; owner: string; ownerName: string; text: string; by?: string; byName?: string };
export const FLOW_CONFIRM_DEDUPE_PREFIX = "flow-confirm:";
export const flowConfirmKey = (run: string, node: string): string => `${FLOW_CONFIRM_DEDUPE_PREFIX}${run}:${node}`;
// 节点库一项 (切点 workflow.node.kinds): 种类, 标题, 一句说明
export type FlowKindInfo = { type: FlowNodeType; title: string; hint: string };
export const FLOW_KIND_HINT: Record<FlowNodeType, string> = {
  "wf.trigger": "手动运行或群里有人说关键词",
  "wf.agent": "在群里 @ 一个云 Agent, 带上提示词",
  "wf.judge": "看上一步的回复走 通过 / 需改",
  "wf.post": "把一段文字发进群",
  "wf.confirm": "停住, 群里出一张卡, 你点 继续 或 停止",
};
/** 节点库的默认项 (切点 workflow.node.kinds 的 core:): 触发每张图只有一个, 不在库里。 */
export const flowPalette = (): FlowKindInfo[] => FLOW_NODE_TYPES.filter((t) => t !== FLOW_TRIGGER).map((t) => ({ type: t, title: FLOW_KINDS[t].title, hint: FLOW_KIND_HINT[t] }));

export type FlowItem = Flow & { trigger: FlowTriggerMode; keyword?: string; canEdit: boolean; last?: Pick<FlowRun, "id" | "state" | "at" | "end"> };
export type FlowsResp = { flows: FlowItem[] };
export type FlowResp = { flow: FlowItem; runs: FlowRun[]; kinds?: FlowKindInfo[] };

const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const text = (v: unknown, fallback: string): string => (typeof v === "string" ? v.slice(0, FLOW_TEXT_MAX) : fallback);
const isType = (v: unknown): v is FlowNodeType => typeof v === "string" && v in FLOW_KINDS;

/** 节点参数 (values) 读成有类型的说明; 缺的取种类默认值, 不认的丢掉。 */
export function flowSpec(n: Pick<FlowNode, "type" | "values">): FlowSpec {
  const v = n.values ?? {};
  const d = FLOW_KINDS[n.type].values as Record<string, unknown>;
  const s = (k: string) => text(v[k], String(d[k] ?? ""));
  switch (FLOW_KINDS[n.type].kind) {
    case "trigger":
      return { kind: "trigger", mode: v.mode === "keyword" ? "keyword" : "manual", keyword: s("keyword").trim() };
    case "agent":
      return { kind: "agent", agent: s("agent"), prompt: s("prompt"), session: v.session === "fresh" ? "fresh" : "resume" };
    case "judge": {
      const max = num(v.maxLoops) ? Math.round(v.maxLoops) : FLOW_LOOPS_DEFAULT;
      return { kind: "judge", pass: s("pass").trim() || WF_PASS, changes: s("changes").trim() || WF_CHANGES, maxLoops: Math.min(FLOW_LOOPS_MAX, Math.max(0, max)) };
    }
    case "post":
      return { kind: "post", text: s("text") };
    case "confirm":
      return { kind: "confirm", text: s("text") };
  }
}

const pinOf = (v: unknown): FlowPin | null => {
  const p = objOf(v);
  return p && str(p.node, 200) && str(p.pin, 200) ? { node: p.node, pin: p.pin } : null;
};

/** 边界解析编辑器存来的图: 只留认得的字段; 恰好一个触发, 节点 id 不重, 连线从出口引脚连到别的节点的进线。 */
export function parseFlowGraph(v: unknown): FlowGraph | string {
  const g = objOf(v);
  if (!g || !Array.isArray(g.nodes) || !Array.isArray(g.edges)) return "图要有 nodes 与 edges";
  if (g.nodes.length > FLOW_NODES_MAX) return `节点最多 ${FLOW_NODES_MAX} 个`;
  if (g.edges.length > FLOW_EDGES_MAX) return `连线最多 ${FLOW_EDGES_MAX} 条`;
  const nodes: FlowNode[] = [];
  for (const x of g.nodes) {
    const n = objOf(x);
    if (!n || !str(n.id, 200) || !ID_RE.test(n.id) || !isType(n.type) || !num(n.x) || !num(n.y)) return "每个节点要有 id, 认得的 type 与坐标";
    if (nodes.some((m) => m.id === n.id)) return `节点 id 重复: ${n.id}`;
    const values = objOf(n.values);
    if (values && JSON.stringify(values).length > FLOW_TEXT_MAX * 2) return "节点参数太长";
    nodes.push({ id: n.id, type: n.type, x: n.x, y: n.y, ...(str(n.title, FLOW_NAME_MAX * 2) && n.title ? { title: n.title } : {}), ...(values ? { values } : {}) });
  }
  if (nodes.filter((n) => n.type === FLOW_TRIGGER).length !== 1) return "要有且只有一个触发节点";
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const edges: FlowEdge[] = [];
  for (const x of g.edges) {
    const e = objOf(x);
    const from = e && pinOf(e.from);
    const to = e && pinOf(e.to);
    if (!e || !str(e.id, 200) || !from || !to) return "每条连线要有 id, from, to";
    const a = byId.get(from.node);
    const b = byId.get(to.node);
    if (!a || !b || !(FLOW_KINDS[a.type].outs as readonly string[]).includes(from.pin) || !FLOW_KINDS[b.type].input || to.pin !== FLOW_IN) return `连线 ${e.id} 要从出口连到进线`;
    if (from.node === to.node) return `连线 ${e.id} 连回了自己`;
    edges.push({ id: e.id, from, to });
  }
  return { nodes, edges };
}

/** 新建的工作流: 画布上只有一个手动运行的触发。 */
export const defaultFlowGraph = (): FlowGraph => ({ nodes: [{ id: "trigger", type: FLOW_TRIGGER, x: 0, y: 0, values: { ...FLOW_KINDS[FLOW_TRIGGER].values } }], edges: [] });

export const flowTriggerNode = (g: FlowGraph): FlowNode | undefined => g.nodes.find((n) => n.type === FLOW_TRIGGER);

/** 从某节点的某个出口往下走到的节点; 一个出口连了几条时按顺序走第一条 (本期不做并行), 没连返回 null。 */
export function flowNext(g: FlowGraph, node: string, pin: string): FlowNode | null {
  const e = g.edges.find((x) => x.from.node === node && x.from.pin === pin);
  return (e && g.nodes.find((n) => n.id === e.to.node)) || null;
}

/** 判断节点的出口: 两个关键词都出现时取最后出现的 (结论一般在末尾), 都没有走 other。 */
export function judgeExit(spec: Extract<FlowSpec, { kind: "judge" }>, input: string): typeof FLOW_PASS | typeof FLOW_CHANGES | typeof FLOW_OTHER {
  const p = input.lastIndexOf(spec.pass);
  const c = input.lastIndexOf(spec.changes);
  if (p < 0 && c < 0) return FLOW_OTHER;
  return c > p ? FLOW_CHANGES : FLOW_PASS;
}

/** 提示词模板: {{输入}} 换成上一步的输出, {{触发}} 换成触发那句话。 */
export const renderFlowText = (tpl: string, vars: { input: string; trigger: string }): string => tpl.split(FLOW_VAR_INPUT).join(vars.input).split(FLOW_VAR_TRIGGER).join(vars.trigger);

/** 关键词触发: 消息正文含关键词 (关键词非空)。 */
export const flowKeywordHit = (spec: FlowSpec, said: string): boolean => spec.kind === "trigger" && spec.mode === "keyword" && !!spec.keyword && said.includes(spec.keyword);

/** 消息 data.flow 读成确认卡: 认不出的当没有。 */
export function flowConfirmOf(v: unknown): { run: string; node: string; confirm: FlowConfirm } | null {
  const m = objOf(v);
  const c = m && objOf(m.confirm);
  if (!m || !c || !str(m.run, 200) || !str(m.node, 200) || !(FLOW_CONFIRM_STATES as readonly unknown[]).includes(c.state) || !str(c.owner, 200)) return null;
  const opt = (k: string) => (typeof c[k] === "string" ? { [k]: c[k] as string } : {});
  return { run: m.run, node: m.node, confirm: { state: c.state as FlowConfirmState, owner: c.owner, ownerName: typeof c.ownerName === "string" ? c.ownerName : c.owner, text: typeof c.text === "string" ? c.text : "", ...opt("by"), ...opt("byName") } };
}

/** 运行开着 (还会变)。 */
export const flowRunOpen = (r: Pick<FlowRun, "state">): boolean => FLOW_RUN_OPEN.includes(r.state);
