import type { MsgCardStep } from "./chat-ext";
import { TURN_DETAIL_LINES, type TurnStepKind } from "./msg-card-run";

// 工具名 -> 中文动词 (切点 ui.chat.turn.verb 的 core 默认值, 设计 v5 turn 第 6 节): 两端步骤行与 "正在…" 都按它写, 认不出的写 "调用了 X"
export const TURN_VERB_POINT = "ui.chat.turn.verb";
/** 一种工具: 怎么认 (工具名转成小写下划线后整词匹配), 做完写什么, 进行中写什么, 对象用不用等宽字 (命令, 路径, 地址)。 */
export type TurnVerb = { kind: TurnStepKind; re: RegExp; verb: string; live: string; mono: boolean };
// 顺序就是优先级: 待办 > 批准 > 子任务 > 图片 > 改 > 读 > 搜 > 开网页 > 运行
export const TURN_VERBS: readonly TurnVerb[] = [
  { kind: "plan", re: /(^|_)(update_plan|todo_?write|write_todos|todos?|plan)($|_)/, verb: "更新了计划", live: "正在更新计划", mono: false },
  { kind: "ask", re: /(^|_)(ask|ask_user|request_user_input|approval|request_approval|permission|confirm)($|_)/, verb: "请求了", live: "正在等批准", mono: false },
  { kind: "agent", re: /(^|_)(task|agent|subagent|sub_agent|dispatch|delegate|spawn|run_subagent)($|_)/, verb: "派了子任务", live: "子任务正在做", mono: false },
  { kind: "image", re: /(^|_)(generate_image|image|images|draw|dalle|imagen|picture)($|_)/, verb: "生成了", live: "正在生成图片", mono: false },
  { kind: "edit", re: /(^|_)(edit|multi_edit|write|write_file|apply_patch|patch|create_file|str_replace|replace|update_file|notebook_edit)($|_)/, verb: "修改了", live: "正在修改", mono: true },
  { kind: "read", re: /(^|_)(read|read_file|view|cat|open_file|fs_read|get_file|ls|list_dir|list_files)($|_)/, verb: "读取了", live: "正在读取", mono: true },
  { kind: "search", re: /(^|_)(search|web_search|grep|rg|glob|find|lookup|query)($|_)/, verb: "搜索了", live: "正在搜索", mono: false },
  { kind: "browse", re: /(^|_)(browse|browser|fetch|web_fetch|open_url|navigate|visit|screenshot|playwright)($|_)/, verb: "打开了", live: "正在打开", mono: true },
  { kind: "run", re: /(^|_)(bash|shell|sh|exec|execute|run|command|terminal|python|python3|node|script)($|_)/, verb: "运行了", live: "正在执行", mono: true },
];
const OTHER: TurnVerb = { kind: "other", re: /$^/, verb: "调用了", live: "正在执行", mono: true };

/** 工具名规整: WebFetch / web-fetch / mcp__x__read_file 都转成小写下划线。 */
export const toolKey = (name: string): string => name.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");

/** 一个工具名对应的动词表项; 认不出的是 other。child 为真 (网关标了子任务) 时一律 agent。 */
export function turnVerbOf(name: string, child = false): TurnVerb {
  if (child) return TURN_VERBS.find((v) => v.kind === "agent")!;
  const key = toolKey(name);
  return TURN_VERBS.find((v) => v.re.test(key)) ?? OTHER;
}

/** 步骤的种类: 卡上写了就用, 否则按工具名认。 */
export const turnStepKind = (s: Pick<MsgCardStep, "name" | "kind">): TurnStepKind => s.kind ?? turnVerbOf(s.name).kind;

/** 一行步骤: verb 动词, obj 对象 (mono 时等宽写), tail 尾巴 (失败), detail 细节行, n 并了几步, sub 是子任务的子步骤。 */
export type TurnStepLine = { kind: TurnStepKind; verb: string; obj: string; mono: boolean; tail: string; status: MsgCardStep["status"]; detail: string[]; n: number; sub: boolean; id?: string; at?: number; end?: number };
export const TURN_STEP_FAILED = "失败";

const verbOf = (s: Pick<MsgCardStep, "name" | "kind">): TurnVerb => (s.kind ? (TURN_VERBS.find((v) => v.kind === s.kind) ?? OTHER) : turnVerbOf(s.name));

/** 一步 -> 一行: "运行了 pnpm test", 没有摘要时对象写工具名; 认不出的 "调用了 X" 对象是工具名, 摘要进细节。 */
export function turnStepLine(s: MsgCardStep): TurnStepLine {
  const v = verbOf(s);
  const other = v.kind === "other";
  const obj = other ? s.name : (s.summary ?? (v.kind === "plan" ? "" : s.name));
  const detail = [...(other && s.summary ? [s.summary] : []), ...(s.detail ?? [])];
  return { kind: v.kind, verb: v.verb, obj, mono: v.mono && !!s.summary, tail: s.status === "error" ? TURN_STEP_FAILED : "", status: s.status, detail, n: 1, sub: !!s.parent, ...(s.id ? { id: s.id } : {}), ...(s.at ? { at: s.at } : {}), ...(s.end ? { end: s.end } : {}) };
}

/** 进行中的那一步写什么: "正在执行 pnpm test" / "正在读取 a.ts"; 没有摘要写工具名。 */
export function turnStepLive(s: MsgCardStep): string {
  const v = verbOf(s);
  const what = v.kind === "plan" || v.kind === "ask" ? "" : (s.summary ?? s.name);
  return `${v.live}${what ? ` ${what}` : ""}`.slice(0, 120);
}

/** 步骤行收拢: 连着做完的读文件并成一行 "读取了 N 个文件", 各文件进细节 (并的那行不再有自己的 id)。 */
export function turnStepLines(steps: readonly MsgCardStep[]): TurnStepLine[] {
  const out: TurnStepLine[] = [];
  for (const s of steps) {
    const l = turnStepLine(s);
    const last = out.at(-1);
    const mergeable = (x: TurnStepLine) => x.kind === "read" && x.status === "done" && !x.sub;
    if (last && mergeable(last) && mergeable(l)) {
      const objs = last.n === 1 ? [last.obj] : last.detail;
      out[out.length - 1] = { ...last, n: last.n + 1, obj: `${last.n + 1} 个文件`, mono: false, detail: [...objs, l.obj].slice(-TURN_DETAIL_LINES), ...(l.end ? { end: l.end } : {}) };
      delete out[out.length - 1]!.id;
    } else out.push(l);
  }
  return out;
}
