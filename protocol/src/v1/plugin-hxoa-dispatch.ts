// hxoa 派活上报 (#2622, docs/api/ledger-report.md): hxoad 把 hxoa cloud 派出去的每条活经外推接口报给盘面, 一条派活一行, 键 (接入, id)
export const HXOA_DISPATCH = "dispatch";
export const HXOA_DISPATCH_STATES = ["sent", "connected", "progress", "replied", "stalled", "reconnected", "pr", "merged"] as const;
export type HxoaDispatchState = (typeof HXOA_DISPATCH_STATES)[number];
export const HXOA_DISPATCH_LABEL: Record<HxoaDispatchState, string> = {
  sent: "已发出",
  connected: "已连上",
  progress: "进度",
  replied: "已回复",
  stalled: "可能卡住",
  reconnected: "已重接",
  pr: "PR",
  merged: "已合入",
};
// 盘面改了这条接入的行 (派活上报写了库) 时推给主人界面的 pdata_sync 集合名, 盘面据此重读第一页
export const HXOA_LEDGER_COLL = "ledger";
export type HxoaDispatchStep = { done: number; total: number; title?: string };
export type HxoaDispatch = {
  type: typeof HXOA_DISPATCH;
  at: number;
  server: string;
  id: string;
  state: HxoaDispatchState;
  text?: string;
  agent?: string;
  title?: string;
  session?: string;
  repo?: string;
  issue?: number;
  pr?: number;
  step?: HxoaDispatchStep;
  note?: string;
};

export const HXOA_DISPATCH_TEXT_MAX = 2000;
export const HXOA_DISPATCH_TITLE_MAX = 80;
export const HXOA_DISPATCH_NOTE_MAX = 200;
const ID_MAX = 128;
const AGENT_MAX = 64;
const SESSION_MAX = 256;
const STEP_TITLE_MAX = 60;
const STEP_MAX = 999;
const NUM_MAX = 9_999_999;
const REPO_RE = /^[\w.-]+\/[\w.-]+$/;
const NEED_PR: readonly HxoaDispatchState[] = ["pr", "merged"];

class Bad extends Error {}
type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const isNum = (v: unknown, min: number, max: number): v is number => Number.isInteger(v) && (v as number) >= min && (v as number) <= max;

function str(o: Obj, k: string, max: number): string | undefined {
  const v = o[k];
  if (v === undefined || v === null) return undefined;
  if (typeof v !== "string" || v.length > max) throw new Bad(`${k}: 要是不超 ${max} 字的字符串`);
  return v.trim() || undefined;
}

function num(o: Obj, k: string): number | undefined {
  const v = o[k];
  if (v === undefined || v === null) return undefined;
  if (!isNum(v, 1, NUM_MAX)) throw new Bad(`${k}: 要是正整数`);
  return v;
}

function stepOf(v: unknown): HxoaDispatchStep | undefined {
  if (v === undefined || v === null) return undefined;
  if (!isObj(v) || !isNum(v.total, 1, STEP_MAX) || !isNum(v.done, 0, v.total)) throw new Bad(`step: 要是 { done, total }, 0 <= done <= total, total 为 1 到 ${STEP_MAX}`);
  const title = str(v, "title", STEP_TITLE_MAX);
  return { done: v.done, total: v.total, ...(title ? { title } : {}) };
}

/** 校验一条派活上报 (type 已是 dispatch): 不合格返回指明字段的中文原因; 可省的字段空串当没带, 其余字段丢掉。 */
export function parseHxoaDispatch(o: Obj): HxoaDispatch | string {
  try {
    if (!isNum(o.at, 1, Number.MAX_SAFE_INTEGER)) throw new Bad("at: 要是 unix 毫秒 (正整数)");
    if (typeof o.id !== "string" || !o.id.trim() || o.id.length > ID_MAX) throw new Bad(`id: 要是不超 ${ID_MAX} 字的非空字符串 (派活首发消息的 message_id)`);
    if (!(HXOA_DISPATCH_STATES as readonly unknown[]).includes(o.state)) throw new Bad(`state: 只能是 ${HXOA_DISPATCH_STATES.join(" / ")}`);
    const state = o.state as HxoaDispatchState;
    const repo = str(o, "repo", 200);
    if (repo && !REPO_RE.test(repo)) throw new Bad("repo: 要是 owner/name");
    const pr = num(o, "pr");
    if (NEED_PR.includes(state) && pr === undefined) throw new Bad(`pr: state 为 ${state} 时必带`);
    const x = {
      text: str(o, "text", HXOA_DISPATCH_TEXT_MAX),
      agent: str(o, "agent", AGENT_MAX),
      title: str(o, "title", HXOA_DISPATCH_TITLE_MAX),
      session: str(o, "session", SESSION_MAX),
      repo,
      issue: num(o, "issue"),
      pr,
      step: stepOf(o.step),
      note: str(o, "note", HXOA_DISPATCH_NOTE_MAX),
    };
    const some = Object.fromEntries(Object.entries(x).filter(([, v]) => v !== undefined)) as Partial<HxoaDispatch>;
    return { type: HXOA_DISPATCH, at: o.at, server: typeof o.server === "string" ? o.server : "", id: o.id.trim(), state, ...some };
  } catch (e) {
    if (e instanceof Bad) return e.message;
    throw e;
  }
}
