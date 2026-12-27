import { API_V1 } from "./constants";

// hxoa 实时活动 (#438): 连到工作区的每个 Agent (令牌 + 子 Agent 名) 在干什么, 并行几个, 计划走到哪, 改了哪些文件。
// 形状同 hxoa 的 GET /v1/admin/activity (契约 HengXin666/hxoa#14), 服务端在边界用 parseHxoaActivity 校验后才用。
export const HXOA_ACTIVITY_SINCE = "2.14.0";
export const PATH_HXOA_ACTIVITY = `${API_V1}/hxoa/{id}/activity`;
// 活动页: 单独的界面与 app.page 挂载, 轮询它不牵动管理页
export const HXOA_ACTIVITY_VIEW = "hengxin666.hxoa.activity";
export const HXOA_ACTIVITY_MOUNT = "hengxin666.hxoa.activity-page";
export const HXOA_ACTIVITY_OLD = `活动视图需要 hxoa ${HXOA_ACTIVITY_SINCE}+, 先升级那台 hxoa`;

export const HXOA_AGENT_STATES = ["working", "idle", "quiet"] as const;
export type HxoaAgentState = (typeof HXOA_AGENT_STATES)[number];
// 契约给的上限: 最近 40 条, 文件最多 30 个, 30 分钟每分钟一格, 计划最多 20 步
export const HXOA_RECENT_MAX = 40;
export const HXOA_FILES_MAX = 30;
export const HXOA_SPARK_LEN = 30;
export const HXOA_STEPS_MAX = 20;
// Todo 含计划项与没挂计划的检查点步, 留宽一些
export const HXOA_TODO_MAX = 60;
export const HXOA_LINKS_MAX = 20;

export type HxoaRun = { op: string; target: string; since: string };
export type HxoaPlan = { steps: string[]; done: number; at: string };
export type HxoaCkpt = { phase: string; decision: string; result?: string; at: string };
// id: hxoad 2.14.5 起给, 跨 Agent 唯一且一条记录存活期间不变, 用来对比上次看到哪里
export type HxoaOp = { id?: number; at: string; op: string; act?: string; target: string; dur?: number; ok?: boolean };
// 需要人看的原因 (hxoad 2.14.5, activity_attn.go): 命令失败, 提交检查没过, 跳过检查提交, pstack 拒绝, 命令跑太久, 计划没做完就静了
export const HXOA_ATTN_KINDS = ["exec_failed", "gate_failed", "skip_check", "denied", "long_exec", "stalled"] as const;
export type HxoaAttnKind = (typeof HXOA_ATTN_KINDS)[number];
export type HxoaAttn = { kind: HxoaAttnKind; at: string; text: string };
// Todo 的一项 (hxoad 2.18+ steps): src plan 是结构化计划项, title 是计划项标题, note 是 step done 的说明
export const HXOA_STEP_STATES = ["done", "current", "pending", "blocked"] as const;
export type HxoaStepState = (typeof HXOA_STEP_STATES)[number];
export type HxoaStep = { id?: string; title?: string; note?: string; state: HxoaStepState; src: string; summary?: string };
// 提到的 issue / PR (hxoad 2.20+ links): title 与 state 等 GitHub 答复后才有
export type HxoaLink = { repo: string; num: number; kind?: string; title?: string; state?: string; url: string; at: string };
// 总览把它放哪段 (hxoad fate): 在做, 做完 (hidden 是做完超过阈值), 久没动归档, 主人移除
export const HXOA_FATES = ["active", "done", "archived", "dismissed"] as const;
export type HxoaFateStatus = (typeof HXOA_FATES)[number];
export type HxoaFate = { status: HxoaFateStatus; hidden?: boolean };
export type HxoaAgentActivity = {
  id: string;
  ws: string;
  home: boolean;
  tok: string;
  label: string;
  agent: string;
  state: HxoaAgentState;
  current?: HxoaRun;
  plan?: HxoaPlan;
  ckpt?: HxoaCkpt;
  ops: number;
  writes: number;
  files: string[];
  repos: string[];
  started: string;
  last: string;
  recent: HxoaOp[];
  spark: number[];
  // 本条活动开始以来的检查点数与失败数; 老 hxoad 不给时为 0
  ckpts: number;
  fails: number;
  // 还开着的原因, 最早的在前; last_err 是最近一次出错 (已解决也留着)
  attention: HxoaAttn[];
  last_err?: HxoaAttn;
  // 老 hxoad 不给时为空
  steps?: HxoaStep[];
  // 以下老 hxoad 不给: 登录会话名, 提到的 issue / PR, 结构化计划声明的 issue 地址, 总览分段
  session?: string;
  links?: HxoaLink[];
  issue?: string;
  fate?: HxoaFate;
};
// skipped: 不合契约被丢掉的 Agent, 每个一句指明字段的原因 (#1739); 一个 Agent 坏了不让整份活动作废
export type HxoaActivity = { now: string; agents: HxoaAgentActivity[]; skipped?: string[] };

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const TEXT_MAX = 2000;
const isText = (v: unknown): v is string => typeof v === "string" && v.length <= TEXT_MAX;
const isTime = (v: unknown): v is string => isText(v) && v.length > 0 && Number.isFinite(Date.parse(v));
const isCount = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0;
const isTexts = (v: unknown): v is string[] => Array.isArray(v) && v.every(isText);
// hxoad 是 Go 写的: nil 切片序列化成 null (如计划项全删后的 plan.steps), 读成空数组 (#1739)
const arr = (v: unknown): unknown => (v === null ? [] : v);

const OBJ = "要是对象";
class Bad extends Error {}
const need = (ok: boolean, at: string, what: string) => {
  if (!ok) throw new Bad(`${at}: ${what}`);
};
const opt = (o: Obj, k: string) => o[k] !== undefined && o[k] !== null;

function run(v: unknown, at: string): HxoaRun {
  need(isObj(v), at, OBJ);
  const o = v as Obj;
  need(isText(o.op) && isText(o.target) && isTime(o.since), at, "要有 op, target 与 since (RFC3339)");
  return { op: o.op as string, target: o.target as string, since: o.since as string };
}

function plan(v: unknown, at: string): HxoaPlan {
  need(isObj(v), at, OBJ);
  const o = v as Obj;
  const raw = arr(o.steps);
  need(isTexts(raw) && isCount(o.done) && isTime(o.at), at, "要有 steps (字符串数组), done (非负整数) 与 at");
  const steps = (raw as string[]).slice(0, HXOA_STEPS_MAX);
  return { steps, done: Math.min(o.done as number, steps.length), at: o.at as string };
}

function ckpt(v: unknown, at: string): HxoaCkpt {
  need(isObj(v), at, OBJ);
  const o = v as Obj;
  need(isText(o.phase) && isText(o.decision) && isTime(o.at) && (!opt(o, "result") || isText(o.result)), at, "要有 phase, decision 与 at, result 是字符串");
  return { phase: o.phase as string, decision: o.decision as string, ...(opt(o, "result") && o.result ? { result: o.result as string } : {}), at: o.at as string };
}

function op(v: unknown, at: string): HxoaOp {
  need(isObj(v), at, OBJ);
  const o = v as Obj;
  need(isTime(o.at) && isText(o.op) && isText(o.target), at, "要有 at, op 与 target");
  need(!opt(o, "id") || isCount(o.id), at, "id 是非负整数");
  need(!opt(o, "act") || isText(o.act), at, "act 是字符串");
  need(!opt(o, "dur") || (typeof o.dur === "number" && Number.isFinite(o.dur) && o.dur >= 0), at, "dur 是非负毫秒数");
  need(!opt(o, "ok") || typeof o.ok === "boolean", at, "ok 是布尔");
  return {
    ...(opt(o, "id") ? { id: o.id as number } : {}),
    at: o.at as string,
    op: o.op as string,
    ...(opt(o, "act") && o.act ? { act: o.act as string } : {}),
    target: o.target as string,
    ...(opt(o, "dur") ? { dur: o.dur as number } : {}),
    ...(opt(o, "ok") ? { ok: o.ok as boolean } : {}),
  };
}

/** 认不出的 kind (更新的 hxoad) 返回 null, 由调用方丢掉, 不让整份活动作废。 */
function attn(v: unknown, at: string): HxoaAttn | null {
  need(isObj(v), at, OBJ);
  const o = v as Obj;
  need(isText(o.kind) && isTime(o.at) && isText(o.text), at, "要有 kind, at 与 text");
  if (!(HXOA_ATTN_KINDS as readonly unknown[]).includes(o.kind)) return null;
  return { kind: o.kind as HxoaAttnKind, at: o.at as string, text: o.text as string };
}

/** 一项 Todo; 认不出的 (缺 state 或 src) 返回 null 丢掉, 不让整份活动作废。 */
function step(v: unknown): HxoaStep | null {
  if (!isObj(v) || !(HXOA_STEP_STATES as readonly unknown[]).includes(v.state) || !isText(v.src)) return null;
  const s = (k: string) => (isText(v[k]) && v[k] ? { [k]: v[k] as string } : {});
  return { ...s("id"), ...s("title"), ...s("note"), state: v.state as HxoaStepState, src: v.src as string, ...s("summary") };
}

/** 一条 issue / PR; 缺字段的丢掉, 不让整份活动作废。 */
function link(v: unknown): HxoaLink | null {
  if (!isObj(v) || !isText(v.repo) || !isCount(v.num) || !isText(v.url) || !/^https:\/\//.test(v.url) || !isTime(v.at)) return null;
  const s = (k: string) => (isText(v[k]) && v[k] ? { [k]: v[k] as string } : {});
  return { repo: v.repo, num: v.num, ...s("kind"), ...s("title"), ...s("state"), url: v.url, at: v.at };
}

/** 认不出的分段 (更新的 hxoad) 当没给。 */
function fateOf(v: unknown): HxoaFate | null {
  if (!isObj(v) || !(HXOA_FATES as readonly unknown[]).includes(v.status)) return null;
  return { status: v.status as HxoaFateStatus, ...(v.hidden === true ? { hidden: true } : {}) };
}

const count = (o: Obj, k: string, at: string): number => {
  if (!opt(o, k)) return 0;
  need(isCount(o[k]), `${at}.${k}`, "要是非负整数");
  return o[k] as number;
};

function agent(v: unknown, at: string): HxoaAgentActivity {
  need(isObj(v), at, OBJ);
  const o: Obj = { ...(v as Obj) };
  for (const k of ["files", "repos", "recent", "spark", "attention", "steps", "links"]) o[k] = arr(o[k]);
  for (const k of ["id", "ws", "tok", "label", "agent"]) need(isText(o[k]), `${at}.${k}`, "要是字符串");
  need(Boolean(o.id), `${at}.id`, "不能为空");
  need(typeof o.home === "boolean", `${at}.home`, "要是布尔");
  need((HXOA_AGENT_STATES as readonly unknown[]).includes(o.state), `${at}.state`, `只能是 ${HXOA_AGENT_STATES.join(" / ")}`);
  need(isCount(o.ops) && isCount(o.writes), at, "ops 与 writes 是非负整数");
  need(isTexts(o.files) && isTexts(o.repos), at, "files 与 repos 是字符串数组");
  need(isTime(o.started) && isTime(o.last), at, "started 与 last 是 RFC3339 时间");
  need(Array.isArray(o.recent), `${at}.recent`, "要是数组");
  need(Array.isArray(o.spark) && (o.spark as unknown[]).every(isCount), `${at}.spark`, "要是非负整数数组");
  need(!opt(o, "attention") || Array.isArray(o.attention), `${at}.attention`, "要是数组");
  const attention = opt(o, "attention") ? (o.attention as unknown[]).map((x, i) => attn(x, `${at}.attention[${i}]`)).filter((x): x is HxoaAttn => x !== null) : [];
  const lastErr = opt(o, "last_err") ? attn(o.last_err, `${at}.last_err`) : null;
  const links = Array.isArray(o.links) ? (o.links as unknown[]).slice(0, HXOA_LINKS_MAX).map(link).filter((x): x is HxoaLink => x !== null) : [];
  const issue = isObj(o.spec) && isText(o.spec.issue) && /^https:\/\//.test(o.spec.issue) ? o.spec.issue : "";
  const fate = fateOf(o.fate);
  return {
    id: o.id as string,
    ws: o.ws as string,
    home: o.home as boolean,
    tok: o.tok as string,
    label: o.label as string,
    agent: o.agent as string,
    state: o.state as HxoaAgentState,
    ...(opt(o, "current") ? { current: run(o.current, `${at}.current`) } : {}),
    ...(opt(o, "plan") ? { plan: plan(o.plan, `${at}.plan`) } : {}),
    ...(opt(o, "ckpt") ? { ckpt: ckpt(o.ckpt, `${at}.ckpt`) } : {}),
    ops: o.ops as number,
    writes: o.writes as number,
    files: (o.files as string[]).slice(0, HXOA_FILES_MAX),
    repos: o.repos as string[],
    started: o.started as string,
    last: o.last as string,
    recent: (o.recent as unknown[]).slice(0, HXOA_RECENT_MAX).map((x, i) => op(x, `${at}.recent[${i}]`)),
    spark: (o.spark as number[]).slice(-HXOA_SPARK_LEN),
    ckpts: count(o, "ckpts", at),
    fails: count(o, "fails", at),
    attention: attention.slice(0, HXOA_ATTN_KINDS.length),
    ...(lastErr ? { last_err: lastErr } : {}),
    ...(Array.isArray(o.steps) ? { steps: (o.steps as unknown[]).slice(0, HXOA_TODO_MAX).map(step).filter((x): x is HxoaStep => x !== null) } : {}),
    ...(isText(o.session) && o.session ? { session: o.session } : {}),
    ...(links.length ? { links } : {}),
    ...(issue ? { issue } : {}),
    ...(fate ? { fate } : {}),
  };
}

/** 校验 hxoa 给的活动; 整份不合契约 (now, agents) 时返回指明字段的错误文字, 单个 Agent 不合契约只丢它并记进 skipped。列表按契约上限截断, 免得一台 hxoa 撑爆界面。 */
export function parseHxoaActivity(raw: unknown): HxoaActivity | string {
  try {
    need(isObj(raw), "activity", OBJ);
    const o = raw as Obj;
    need(isTime(o.now), "now", "要是 RFC3339 时间");
    need(Array.isArray(o.agents), "agents", "要是数组");
    const agents: HxoaAgentActivity[] = [];
    const skipped: string[] = [];
    (o.agents as unknown[]).forEach((a, i) => {
      try {
        agents.push(agent(a, `agents[${i}]`));
      } catch (e) {
        if (!(e instanceof Bad)) throw e;
        skipped.push(e.message);
      }
    });
    return { now: o.now as string, agents, ...(skipped.length ? { skipped } : {}) };
  } catch (e) {
    if (e instanceof Bad) return e.message;
    throw e;
  }
}

/** 面板上的名字: 有子 Agent 名时是 "身份名/子名", 没有就是身份名本身 (同 hxoa 面板)。 */
export const hxoaAgentName = (a: Pick<HxoaAgentActivity, "label" | "agent">) => (a.agent ? `${a.label}/${a.agent}` : a.label);

/** 计划走到第几步: 正在做的是 done + 1 (都做完时为 null)。 */
export const hxoaPlanNext = (p: HxoaPlan): string | null => (p.done < p.steps.length ? p.steps[p.done]! : null);
