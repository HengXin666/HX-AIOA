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

export type HxoaRun = { op: string; target: string; since: string };
export type HxoaPlan = { steps: string[]; done: number; at: string };
export type HxoaCkpt = { phase: string; decision: string; result?: string; at: string };
export type HxoaOp = { at: string; op: string; act?: string; target: string; dur?: number; ok?: boolean };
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
};
export type HxoaActivity = { now: string; agents: HxoaAgentActivity[] };

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const TEXT_MAX = 2000;
const isText = (v: unknown): v is string => typeof v === "string" && v.length <= TEXT_MAX;
const isTime = (v: unknown): v is string => isText(v) && v.length > 0 && Number.isFinite(Date.parse(v));
const isCount = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0;
const isTexts = (v: unknown): v is string[] => Array.isArray(v) && v.every(isText);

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
  need(isTexts(o.steps) && isCount(o.done) && isTime(o.at), at, "要有 steps (字符串数组), done (非负整数) 与 at");
  const steps = (o.steps as string[]).slice(0, HXOA_STEPS_MAX);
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
  need(!opt(o, "act") || isText(o.act), at, "act 是字符串");
  need(!opt(o, "dur") || (typeof o.dur === "number" && Number.isFinite(o.dur) && o.dur >= 0), at, "dur 是非负毫秒数");
  need(!opt(o, "ok") || typeof o.ok === "boolean", at, "ok 是布尔");
  return {
    at: o.at as string,
    op: o.op as string,
    ...(opt(o, "act") && o.act ? { act: o.act as string } : {}),
    target: o.target as string,
    ...(opt(o, "dur") ? { dur: o.dur as number } : {}),
    ...(opt(o, "ok") ? { ok: o.ok as boolean } : {}),
  };
}

function agent(v: unknown, at: string): HxoaAgentActivity {
  need(isObj(v), at, OBJ);
  const o = v as Obj;
  for (const k of ["id", "ws", "tok", "label", "agent"]) need(isText(o[k]), `${at}.${k}`, "要是字符串");
  need(Boolean(o.id), `${at}.id`, "不能为空");
  need(typeof o.home === "boolean", `${at}.home`, "要是布尔");
  need((HXOA_AGENT_STATES as readonly unknown[]).includes(o.state), `${at}.state`, `只能是 ${HXOA_AGENT_STATES.join(" / ")}`);
  need(isCount(o.ops) && isCount(o.writes), at, "ops 与 writes 是非负整数");
  need(isTexts(o.files) && isTexts(o.repos), at, "files 与 repos 是字符串数组");
  need(isTime(o.started) && isTime(o.last), at, "started 与 last 是 RFC3339 时间");
  need(Array.isArray(o.recent), `${at}.recent`, "要是数组");
  need(Array.isArray(o.spark) && (o.spark as unknown[]).every(isCount), `${at}.spark`, "要是非负整数数组");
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
  };
}

/** 校验 hxoa 给的活动; 不合契约时返回指明字段的错误文字。列表按契约上限截断, 免得一台 hxoa 撑爆界面。 */
export function parseHxoaActivity(raw: unknown): HxoaActivity | string {
  try {
    need(isObj(raw), "activity", OBJ);
    const o = raw as Obj;
    need(isTime(o.now), "now", "要是 RFC3339 时间");
    need(Array.isArray(o.agents), "agents", "要是数组");
    return { now: o.now as string, agents: (o.agents as unknown[]).map((a, i) => agent(a, `agents[${i}]`)) };
  } catch (e) {
    if (e instanceof Bad) return e.message;
    throw e;
  }
}

/** 面板上的名字: 有子 Agent 名时是 "身份名/子名", 没有就是身份名本身 (同 hxoa 面板)。 */
export const hxoaAgentName = (a: Pick<HxoaAgentActivity, "label" | "agent">) => (a.agent ? `${a.label}/${a.agent}` : a.label);

/** 计划走到第几步: 正在做的是 done + 1 (都做完时为 null)。 */
export const hxoaPlanNext = (p: HxoaPlan): string | null => (p.done < p.steps.length ? p.steps[p.done]! : null);
