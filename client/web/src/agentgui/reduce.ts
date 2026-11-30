import { EFFORT_LABEL } from "@hx/ui/agent";
import { CKPT_NOTE, noteText } from "./ckpt";
import { CAT_MODE, CAT_MODEL, CAT_THOUGHT, HANDOFF, isHandoffBlock, modeZh, STEER_METHOD } from "./constants";
import { HX_INTERRUPTED, isProviderError, isReject, PERM_VERDICT, REASON_PROBE_RESTART, REASON_RESUME_FAILED, STOP_CANCELLED, STOP_ERROR, STOP_INTERRUPTED, TOOL_DONE, TOOL_FAILED, TOOL_INTERRUPTED, TOOL_OPEN, TXT_PERM_CANCELLED, TXT_PROBE_RESTART, TXT_RESUME_FAILED, TXT_TURN_INTERRUPTED, UNFINISHED_STOP } from "./timeline-const";
import { claudeRateLimit, mergeWin, type LimitWin } from "./limits";
import { orchBody, orchMetaOf } from "./orch";
import { termMeta, termV2, TERM_CHUNK, TERM_UPDATE, type TermMeta } from "./term-meta";
import { answerText, elicitOf, type Elicit } from "./elicit";
import type { ConfigOption, ConfigValue, ContentBlock, JsonRpc, LogItem, ModeState, ModelState, PlanEntry, SlashCommand, ToolContent, ToolLocation, Usage } from "./types";

export { diffStat, lineDiff, mergeTools, parseUnified, segments, type DiffLine, type DiffStat, type FileDiff, type Segment, type ToolRow } from "./reduce-diff";

// 原始 ACP 消息 -> 时间线模型。纯函数式数据, 每次 push 只替换改到的轮与项, React 按引用比较
export type Tool = {
  id: string;
  kind: string;
  title: string;
  status: string;
  content: ToolContent[];
  locations: ToolLocation[];
  rawInput?: unknown;
  rawOutput?: unknown;
  start?: number;
  end?: number;
  // Claude Code 适配器的 _meta.claudeCode: 原工具名 (Agent / SubagentHandback ...) 与派它的父调用 (子智能体里的工具)
  name?: string;
  parent?: string;
  // 用户在审批里拒绝了它 (显示 "已拒绝", 不是失败)
  denied?: boolean;
  // Agent 自己跑的命令的输出与退出码 (codex-acp 的 _meta.terminal_output_delta / terminal_exit)
  term?: TermMeta;
};
export type Item =
  | { t: "msg"; key: string; text: string; mid?: string }
  // Agent 回答里的非文字块 (图片, 文件链接)
  | { t: "media"; key: string; block: ContentBlock }
  | { t: "thought"; key: string; text: string; start?: number; end?: number }
  | { t: "tool"; key: string; tool: Tool }
  | { t: "plan"; key: string; entries: PlanEntry[] }
  | { t: "error"; key: string; msg: string; code?: number | string; data?: unknown }
  | { t: "note"; key: string; text: string }
  // 没做完就结束 (refusal / max_tokens / max_turn_requests) 的说明
  | { t: "warn"; key: string; text: string }
  // 一次审批: 对哪个调用, 选了什么, 什么时候
  | { t: "perm"; key: string; tool: string; text: string; at?: number };
export type TurnUsage = { input?: number; output?: number; cacheRead?: number; cacheWrite?: number; total?: number };
export type Turn = {
  key: string;
  seq: number;
  user: ContentBlock[] | null;
  items: Item[];
  running: boolean;
  stop?: string;
  start?: number;
  end?: number;
  usage?: TurnUsage;
  // 每次 usage_update 一份: 上下文检视器 "演变" 按它出柱 (items = 当时这一轮已有几项)
  ctx?: { at: number; tokens: number; items: number }[];
  local?: boolean;
  // 跨 CLI 编排 (#192): 探针交回子 Agent 结果的那条消息 (_meta.hxOrch), 不算用户原话, 时间线显示成 "子 Agent 结果"
  orch?: { children: string[]; text: string };
};
export type View = {
  turns: Turn[];
  plan: PlanEntry[] | null;
  commands: SlashCommand[];
  modes: ModeState | null;
  models: ModelState | null;
  config: ConfigOption[];
  usage: Usage | null;
  title?: string;
  // Agent 报的额度窗口 (Claude Code usage_update._meta, limits.ts), 输入框旁显示
  limits?: LimitWin[];
  // Agent 的提问表单 (ACP elicitation) 还没回答的, 输入框上方显示 (elicit.ts, Elicit.tsx)
  elicits?: Elicit[];
};

export const EMPTY_VIEW: View = { turns: [], plan: null, commands: [], modes: null, models: null, config: [], usage: null };
const PROMPT = "session/prompt";
const UPDATE = "session/update";
const PERMISSION = "session/request_permission";
// 会话中途换模型 / 强度 / 权限模式: 在时间线留一条记录 (t3code 同样把模型切换记进会话)
// 交接后新 Agent 按带交接记录的消息起的标题里会有这个
const HANDOFF_TITLE_RE = /HX-AIOA/;
const SWITCHES = new Set(["session/set_config_option", "session/set_mode", "session/set_model"]);
const SWITCH_WHAT: Record<string, string> = { [CAT_MODEL]: "模型", [CAT_THOUGHT]: "推理强度", [CAT_MODE]: "权限模式" };
// 记录里的配置项在当前选项里找不到 (换过 Agent, 或窗口没带到当时的选项): 按 configId 猜类别, 仍显示中文 ("推理强度: 高" 而不是 "effort: high")
const CAT_GUESS: [RegExp, string][] = [[/effort|reason|thought/i, CAT_THOUGHT], [/mode/i, CAT_MODE], [/model/i, CAT_MODEL]];
const guessCat = (id: string): string => CAT_GUESS.find(([re]) => re.test(id))?.[1] ?? "";

const isProbeReq = (m: JsonRpc): boolean => typeof m.id === "string" && m.id.startsWith("h");
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" ? (v as Record<string, unknown>) : {});
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const textOf = (c: unknown): string => {
  const b = obj(c);
  return b.type === "text" ? str(b.text) : "";
};

export class Reducer {
  view: View = EMPTY_VIEW;
  private where = new Map<string, [number, number]>();
  // 还没回包的 session/prompt: 请求 id -> 它开的轮
  private prompts = new Map<string, string>();
  // 一轮取消 / 出错时收尾成中断的工具: 之后迟到的 pending / in_progress 不再把它救活 (t3code interruptedToolIds)
  private dead = new Set<string>();
  // Agent 发来的审批请求: 请求 id -> 调用与选项, 客户端回包时记成一行
  private asks = new Map<string, { tool: string; title: string; options: { optionId?: string; kind?: string; name?: string }[] }>();
  // 换 Agent 开始时记下旧选项: 下一份会话回包整套换成新 Agent 的, 换失败再换回
  private before: Pick<View, "modes" | "models" | "config"> | null = null;
  private swapPending = false;
  // 最近一次 session/prompt 开的轮: 有的 Agent (如 Codex) 会把收到的消息再以 user_message_chunk 回显, 这一轮不再追加
  private promptTurn = "";
  private promptSent = "";
  // 交接后不再用 Agent 起的标题 (它按带交接记录的消息起名, 可能分几次发)
  private skipTitle = false;
  // Agent 自己的终端 id -> 工具调用 id (ACP v2 终端事件按它并进工具行); 提问请求 id -> 问题
  private terms = new Map<string, string>();
  private elicitMsg = new Map<string, string>();

  constructor(items: LogItem[] = []) {
    for (const it of items) this.push(it);
  }

  push(it: LogItem): void {
    const m = it.m;
    const at = it.at;
    if (m.method === PROMPT) return this.prompt(it);
    // 探针自己发的 (id 以 h 开头: 新建 / 恢复 / 换 Agent 时按所选模型做的初始设置) 不算 "中途切换"
    if (m.method && SWITCHES.has(m.method)) return isProbeReq(m) ? undefined : this.switched(m.method, obj(m.params), it.seq, at);
    if (m.method === STEER_METHOD) {
      const t = (Array.isArray(m.params?.prompt) ? (m.params.prompt as ContentBlock[]) : []).map((b) => (b.type === "text" ? b.text : "")).join(" ").trim();
      if (t && this.view.turns.length) this.addItem({ t: "note", key: `s${it.seq}`, text: `插话: ${t}` }, it.seq, at);
      return;
    }
    // 回到某一轮之前 (每轮快照): 留一行
    if (m.method === CKPT_NOTE) return this.view.turns.length ? this.addItem({ t: "note", key: `k${it.seq}`, text: noteText(obj(m.params)) }, it.seq, at) : undefined;
    if (m.method === HANDOFF.start) {
      this.before = { modes: this.view.modes, models: this.view.models, config: this.view.config };
      this.swapPending = true;
      return;
    }
    if (m.method === HANDOFF.failed) {
      const p = obj(m.params);
      if (this.before) this.set(this.before);
      this.before = null;
      this.swapPending = false;
      if (this.view.turns.length) this.addItem({ t: "note", key: `h${it.seq}`, text: `换到 ${str(p.to)} 没成功, 仍是 ${str(p.from)}: ${str(p.err)}` }, it.seq, at);
      return;
    }
    if (m.method === HANDOFF.done) {
      this.before = null;
      this.skipTitle = true;
      const p = obj(m.params);
      // 原会话恢复不了, 探针开了新会话 (from == to): 不是换 Agent
      const text = str(p.reason) === REASON_RESUME_FAILED ? TXT_RESUME_FAILED : `已从 ${str(p.from)} 换到 ${str(p.to)}, 下一条消息会带上前面的对话`;
      if (this.view.turns.length) this.addItem({ t: "note", key: `h${it.seq}`, text }, it.seq, at);
      return;
    }
    if (m.method === UPDATE) return this.update(obj(m.params?.update), at, it.seq);
    const ask = elicitOf(m, it.seq);
    if (ask) {
      this.elicitMsg.set(String(ask.id), ask.message);
      return this.set({ elicits: [...(this.view.elicits ?? []), ask] });
    }
    if (m.method === PERMISSION) {
      const tc = obj(m.params?.toolCall);
      if (tc.toolCallId) this.tool(tc, at, it.seq);
      const tool = str(tc.toolCallId);
      const pos = this.where.get(tool);
      if (m.id !== undefined && tool) this.asks.set(String(m.id), { tool, title: (pos && this.itemAt(pos)?.title) || str(tc.title), options: Array.isArray(m.params?.options) ? (m.params.options as never[]) : [] });
      return;
    }
    // 探针重启时没结束的一轮: 记一行并按中断收尾
    if (m.method === HX_INTERRUPTED) return this.interrupted(obj(m.params), it.seq, at);
    // 探针补的 {result: {stopReason}} 可能不带 id
    if (m.method === undefined && (m.id !== undefined || m.result || m.error)) this.response(m, at, it.seq);
  }

  private interrupted(p: Record<string, unknown>, seq: number, at?: number): void {
    const n = this.view.turns.length;
    if (!n) return;
    const text = str(p.reason) === REASON_PROBE_RESTART || !p.reason ? TXT_PROBE_RESTART : `${TXT_TURN_INTERRUPTED}: ${str(p.reason)}`;
    const t = this.view.turns[n - 1] as Turn;
    this.patchTurn(n - 1, (x) => ({ ...x, items: [...x.items, { t: "note", key: `i${seq}`, text }] }));
    if (t.running || t.stop === STOP_CANCELLED) this.endTurn(n - 1, STOP_INTERRUPTED, at);
  }

  // 结束一轮: 取消 / 中断 / 出错时把还开着的工具收尾 (t3code terminalizeOpenForegroundTools)
  private endTurn(i: number, stop: string | undefined, at?: number, extra: Partial<Turn> = {}): void {
    const dead = stop === STOP_CANCELLED || stop === STOP_INTERRUPTED ? TOOL_INTERRUPTED : stop === STOP_ERROR ? TOOL_FAILED : "";
    this.patchTurn(i, (t) => {
      const items = !dead
        ? t.items
        : t.items.map((it): Item => {
            if (it.t !== "tool" || !TOOL_OPEN.has(it.tool.status)) return it;
            this.dead.add(it.tool.id);
            return { ...it, tool: { ...it.tool, status: dead, end: it.tool.end ?? at } };
          });
      return { ...t, ...extra, items, running: false, stop, end: t.end ?? at };
    });
    // 一轮结束后 Agent 不会再等这一轮的提问
    if (this.view.elicits?.length) this.set({ elicits: [] });
  }

  private turnIndex(key: string): number {
    for (let i = this.view.turns.length - 1; i >= 0; i--) if (this.view.turns[i]?.key === key) return i;
    return -1;
  }

  private switched(method: string, p: Record<string, unknown>, seq: number, at?: number): void {
    if (!this.view.turns.length) return;
    let what = "模型";
    let value = str(p.modelId);
    let name = value;
    if (method === "session/set_mode") {
      what = SWITCH_WHAT[CAT_MODE] as string;
      value = str(p.modeId);
      const m = this.view.modes?.availableModes.find((x) => x.id === value);
      name = modeZh(value, m?.name)?.name ?? m?.name ?? value;
    } else if (method === "session/set_config_option") {
      value = str(p.configId) && typeof p.value === "string" ? p.value : "";
      const o = this.view.config.find((c) => c.id === str(p.configId));
      const cat = o?.category ?? guessCat(str(p.configId));
      what = SWITCH_WHAT[cat] ?? o?.name ?? str(p.configId);
      const v = o?.options.flatMap((x) => ("options" in x ? (x.options as ConfigValue[]) : [x as ConfigValue])).find((x) => x.value === value);
      const effort = cat === CAT_THOUGHT ? (EFFORT_LABEL as Record<string, string>)[value.toLowerCase()] : undefined;
      name = cat === CAT_MODE ? (modeZh(value, v?.name)?.name ?? v?.name ?? value) : (effort ?? v?.name ?? value);
    }
    if (!value) return;
    this.addItem({ t: "note", key: `s${seq}`, text: `已切换${what}: ${name}` }, seq, at);
  }

  private set(p: Partial<View>): void {
    this.view = { ...this.view, ...p };
  }

  private prompt(it: LogItem): void {
    const p = it.m.params ?? {};
    const all = Array.isArray(p.prompt) ? (p.prompt as ContentBlock[]) : [];
    // 换 Agent 时探针加在前面的交接记录 (_meta.hxHandoff) 不显示
    const blocks = all.filter((b) => !isHandoffBlock(b));
    this.promptTurn = `t${it.seq}`;
    this.promptSent = all.map((b) => (b.type === "text" ? (b.text ?? "") : "")).join("\n");
    const orch = orchMetaOf(all);
    const turn: Turn = { key: `t${it.seq}`, seq: it.seq, user: orch ? null : blocks, items: [], running: true, start: it.at, local: it.seq % 1 !== 0 };
    if (orch) turn.orch = { children: orch, text: orchBody(this.promptSent) };
    // 上一轮还在等回包就来了新一轮: 它被打断了 (不是 "已处理"); 回放的历史轮 (没有 prompt) 照旧结束
    const pending = new Set(this.prompts.values());
    this.view.turns.forEach((t, i) => t.running && (pending.has(t.key) ? this.endTurn(i, STOP_INTERRUPTED, it.at) : this.patchTurn(i, (x) => ({ ...x, running: false }))));
    if (it.m.id !== undefined) this.prompts.set(String(it.m.id), turn.key);
    this.set({ turns: [...this.view.turns, turn] });
  }

  private current(seq: number, at?: number): number {
    const n = this.view.turns.length;
    if (n > 0) return n - 1;
    this.set({ turns: [{ key: `t${seq}`, seq, user: null, items: [], running: true, start: at }] });
    return 0;
  }

  private patchTurn(i: number, fn: (t: Turn) => Turn): void {
    const turns = this.view.turns.slice();
    turns[i] = fn(turns[i] as Turn);
    this.set({ turns });
  }

  private addItem(item: Item, seq: number, at?: number): void {
    const i = this.current(seq, at);
    this.patchTurn(i, (t) => ({ ...t, items: [...t.items, item] }));
    if (item.t === "tool") this.where.set(item.tool.id, [i, (this.view.turns[i] as Turn).items.length - 1]);
  }

  // 连续的同类文字块合并成一项; 回答带 messageId 且与上一段不同时另起一段 (t3code adapter appendText)
  private chunk(kind: "msg" | "thought", text: string, seq: number, at?: number, mid?: string): void {
    if (!text) return;
    const i = this.current(seq, at);
    const turn = this.view.turns[i] as Turn;
    const last = turn.items[turn.items.length - 1];
    const same = last?.t === "msg" ? !mid || !last.mid || last.mid === mid : last?.t === kind;
    if (last && last.t === kind && same) {
      const merged = last.t === "thought" ? { ...last, text: last.text + text, end: at ?? last.end } : { ...last, text: last.text + text, mid: (last as { mid?: string }).mid ?? mid };
      this.patchTurn(i, (t) => ({ ...t, items: [...t.items.slice(0, -1), merged as Item] }));
      return;
    }
    this.addItem(kind === "thought" ? { t: "thought", key: `h${seq}`, text, start: at, end: at } : { t: "msg", key: `m${seq}`, text, ...(mid ? { mid } : {}) }, seq, at);
  }

  // 回答里的图片 / 文件链接不丢
  private agentChunk(u: Record<string, unknown>, seq: number, at?: number): void {
    const c = obj(u.content) as ContentBlock;
    if (c.type === "text") return this.chunk("msg", str(c.text), seq, at, str(u.messageId) || undefined);
    if (c.type === "image" || c.type === "resource_link" || c.type === "resource" || c.type === "audio") this.addItem({ t: "media", key: `f${seq}`, block: c }, seq, at);
  }

  private userChunk(content: unknown, seq: number, at?: number): void {
    const block = obj(content) as ContentBlock;
    const n = this.view.turns.length;
    const last = this.view.turns[n - 1];
    // 有的 Agent (如 Codex) 把收到的消息再以 user_message_chunk 回显: 是刚发出的原话就不再追加
    if (last && last.key === this.promptTurn && last.items.length === 0 && block.type === "text" && block.text && this.promptSent.includes(block.text)) return;
    if (last && last.user && last.items.length === 0) {
      const blocks = last.user.slice();
      const tail = blocks[blocks.length - 1];
      if (tail?.type === "text" && block.type === "text") blocks[blocks.length - 1] = { ...tail, text: (tail.text ?? "") + (block.text ?? "") };
      else blocks.push(block);
      return this.patchTurn(n - 1, (t) => ({ ...t, user: blocks }));
    }
    const turns = this.view.turns.map((t) => (t.running ? { ...t, running: false } : t));
    this.set({ turns: [...turns, { key: `t${seq}`, seq, user: [block], items: [], running: true, start: at }] });
  }

  private tool(u: Record<string, unknown>, at: number | undefined, seq: number): void {
    const id = str(u.toolCallId);
    const pos = this.where.get(id);
    const prev = pos ? this.itemAt(pos) : undefined;
    const base: Tool = prev ?? { id, kind: "other", title: "", status: "pending", content: [], locations: [], start: at };
    const next: Tool = { ...base };
    if (typeof u.kind === "string") next.kind = u.kind;
    if (typeof u.title === "string") next.title = u.title;
    // 已按中断收尾的工具: 迟到的 pending / in_progress / failed 不改状态, 真做完 (completed) 才认
    if (typeof u.status === "string" && !(this.dead.has(id) && u.status !== TOOL_DONE)) next.status = u.status;
    if (u.status === TOOL_DONE) this.dead.delete(id);
    if (Array.isArray(u.content)) next.content = u.content as ToolContent[];
    for (const c of next.content) if (obj(c).type === "terminal" && str(obj(c).terminalId)) this.terms.set(str(obj(c).terminalId), id);
    if (Array.isArray(u.locations)) next.locations = u.locations as ToolLocation[];
    if ("rawInput" in u) next.rawInput = u.rawInput;
    if ("rawOutput" in u) next.rawOutput = u.rawOutput;
    const tm = termMeta(next.term, u._meta);
    if (tm) next.term = tm;
    const cc = obj(obj(u._meta).claudeCode);
    if (typeof cc.toolName === "string") next.name = cc.toolName;
    if (typeof cc.parentToolUseId === "string") next.parent = cc.parentToolUseId;
    if ((next.status === TOOL_DONE || next.status === TOOL_FAILED) && next.end === undefined) next.end = at;
    if (pos && prev) {
      const [ti, ii] = pos;
      return this.patchTurn(ti, (t) => {
        const items = t.items.slice();
        items[ii] = { t: "tool", key: (items[ii] as Item).key, tool: next };
        return { ...t, items };
      });
    }
    this.addItem({ t: "tool", key: `c${id}`, tool: next }, seq, at);
  }

  private itemAt([ti, ii]: [number, number]): Tool | undefined {
    const it = this.view.turns[ti]?.items[ii];
    return it?.t === "tool" ? it.tool : undefined;
  }

  private plan(entries: PlanEntry[], seq: number, at?: number): void {
    this.set({ plan: entries });
    const i = this.current(seq, at);
    const turn = this.view.turns[i] as Turn;
    const k = turn.items.findIndex((x) => x.t === "plan");
    if (k < 0) return this.addItem({ t: "plan", key: `p${seq}`, entries }, seq, at);
    this.patchTurn(i, (t) => {
      const items = t.items.slice();
      items[k] = { t: "plan", key: (items[k] as Item).key, entries };
      return { ...t, items };
    });
  }

  private update(u: Record<string, unknown>, at: number | undefined, seq: number): void {
    switch (u.sessionUpdate) {
      case "user_message_chunk":
        return this.userChunk(u.content, seq, at);
      case "agent_message_chunk":
        return this.agentChunk(u, seq, at);
      case "agent_thought_chunk":
        return this.chunk("thought", textOf(u.content), seq, at);
      case "tool_call":
        return this.tool(u, at, seq);
      case "tool_call_update":
        return this.tool(u, at, seq);
      case "plan":
        return this.plan(Array.isArray(u.entries) ? (u.entries as PlanEntry[]) : [], seq, at);
      case "available_commands_update":
        return this.set({ commands: Array.isArray(u.availableCommands) ? (u.availableCommands as SlashCommand[]) : [] });
      case "current_mode_update": {
        const id = str(u.currentModeId) || str(u.modeId);
        const modes = this.view.modes ?? { currentModeId: id, availableModes: [] };
        return this.set({ modes: { ...modes, currentModeId: id } });
      }
      case "config_option_update":
      case "config_options_update":
        if (Array.isArray(u.configOptions)) this.set({ config: u.configOptions as ConfigOption[] });
        return;
      case "usage_update": {
        const used = Number(u.used) || 0;
        const prev = this.view.usage;
        const live = this.view.turns[this.view.turns.length - 1]?.running;
        // claude-acp 每次开始思考发一次 used:0: 运行中不当真; 窗口大小与费用缺省时保留上一份
        if (!(used === 0 && live && prev)) this.set({ usage: { used, size: Number(u.size) || prev?.size || 0, cost: (u.cost as Usage["cost"]) ?? prev?.cost ?? null } });
        const win = claudeRateLimit(u._meta);
        if (win) this.set({ limits: mergeWin(this.view.limits, win) });
        if (used > 0 && at !== undefined && this.view.turns.length) this.patchTurn(this.view.turns.length - 1, (t) => ({ ...t, ctx: [...(t.ctx ?? []), { at, tokens: used, items: t.items.length }] }));
        return;
      }
      case TERM_CHUNK:
      case TERM_UPDATE:
        return this.termEvent(u);
      case "session_info_update":
        // 换过 Agent (或重开了会话) 后, 新 Agent 按带了交接记录的消息起的标题 ("… 会话交接") 都不用, 留原来的 (探针同样定住 info.title)
        if (typeof u.title !== "string" || this.skipTitle || HANDOFF_TITLE_RE.test(u.title)) return;
        this.set({ title: u.title });
        return;
    }
  }

  // session/new, session/load 的回包带 modes / models / configOptions; prompt 回包结束一轮
  private response(m: JsonRpc, at: number | undefined, seq: number): void {
    const r = obj(m.result);
    if (this.swapPending && (r.modes || r.models || Array.isArray(r.configOptions))) {
      this.swapPending = false;
      this.set({ modes: null, models: null, config: [] });
    }
    if (r.modes) this.set({ modes: r.modes as ModeState });
    if (r.models) this.set({ models: r.models as ModelState });
    if (Array.isArray(r.configOptions)) this.set({ config: r.configOptions as ConfigOption[] });
    const id = m.id === undefined ? "" : String(m.id);
    if (this.elicitMsg.has(id)) return this.elicitDone(id, m.result, Boolean(m.error), seq, at);
    if (this.asks.has(id) && !this.prompts.has(id)) return this.answered(id, r, seq, at);
    const key = this.prompts.get(id);
    const isPrompt = key !== undefined || typeof r.stopReason === "string";
    // 回包按请求 id 落到它开的那一轮 (取消后迟到的回包不结束下一轮)
    let i = key !== undefined ? this.turnIndex(key) : this.view.turns.length - 1;
    if (m.error) {
      if (i < 0) i = this.current(seq, at);
      this.patchTurn(i, (t) => ({ ...t, items: [...t.items, { t: "error", key: `e${seq}`, msg: m.error?.message ?? "", code: m.error?.code, data: m.error?.data }] }));
    }
    if (!isPrompt) return;
    this.prompts.delete(id);
    const turn = this.view.turns[i];
    if (!turn) return;
    // 不带 id 的补包只结束还在跑的一轮
    if (key === undefined && !turn.running && !m.error) return;
    const u = obj(r.usage);
    // 停止时有的 Agent 回全 0 的 usage: 当没有, 脚注不写 "0 tokens"
    const usage: TurnUsage | undefined = hasTokens(u)
      ? { input: num(u.inputTokens), output: num(u.outputTokens), cacheRead: num(u.cachedReadTokens), cacheWrite: num(u.cachedWriteTokens), total: num(u.totalTokens) }
      : undefined;
    const reason = str(r.stopReason);
    // 已按中断收尾 (新一轮 / 探针重启) 的轮, 迟到的 cancelled 不改成 "已停止"
    const stop = turn.stop === STOP_INTERRUPTED && (!reason || reason === STOP_CANCELLED) ? STOP_INTERRUPTED : reason || (m.error ? STOP_ERROR : undefined);
    // 模型商的 HTTP 错误被当正文发出来: 改成错误项 (输入框上方给重试)
    const items = turn.items.map((x): Item => (x.t === "msg" && isProviderError(x.text) ? { t: "error", key: x.key, msg: x.text.trim() } : x));
    const warn = UNFINISHED_STOP[reason];
    if (warn) items.push({ t: "warn", key: `w${seq}`, text: warn });
    this.patchTurn(i, (t) => ({ ...t, items }));
    this.endTurn(i, stop, at, usage ? { usage } : {});
  }

  // ACP v2 终端事件: 按 terminalId 找到展示它的工具行, 并进输出与退出码
  private termEvent(u: Record<string, unknown>): void {
    const pos = this.where.get(this.terms.get(str(u.terminalId)) ?? "");
    const tool = pos && this.itemAt(pos);
    if (!pos || !tool) return;
    this.patchTurn(pos[0], (t) => {
      const items = t.items.slice();
      items[pos[1]] = { t: "tool", key: (items[pos[1]] as Item).key, tool: { ...tool, term: termV2(tool.term, u) } };
      return { ...t, items };
    });
  }

  // 网页 (或探针取消时) 对提问的回包: 收起表单, 时间线记一行
  private elicitDone(id: string, r: unknown, error: boolean, seq: number, at?: number): void {
    const msg = this.elicitMsg.get(id) ?? "";
    this.elicitMsg.delete(id);
    this.set({ elicits: (this.view.elicits ?? []).filter((e) => String(e.id) !== id) });
    if (this.view.turns.length) this.addItem({ t: "note", key: `q${seq}`, text: answerText(msg, r, error) }, seq, at);
  }

  // 客户端对审批的回包: 记一行 (选了什么, 什么时候); 拒绝的调用记 denied; 允许的调用从这时开始计时 (不算等审批的时间)
  private answered(id: string, r: Record<string, unknown>, seq: number, at?: number): void {
    const ask = this.asks.get(id);
    this.asks.delete(id);
    if (!ask) return;
    const o = obj(r.outcome);
    const opt = ask.options.find((x) => x.optionId === str(o.optionId));
    const verdict = str(o.outcome) === "selected" ? (PERM_VERDICT[opt?.kind ?? ""] ?? opt?.name ?? str(o.optionId)) : TXT_PERM_CANCELLED;
    const pos = this.where.get(ask.tool);
    const ti = pos ? pos[0] : this.current(seq, at);
    const reject = isReject(opt?.kind);
    if (pos) {
      const [, ii] = pos;
      this.patchTurn(ti, (t) => {
        const items = t.items.slice();
        const it = items[ii];
        if (it?.t === "tool") items[ii] = { ...it, tool: reject ? { ...it.tool, denied: true } : { ...it.tool, start: at ?? it.tool.start } };
        return { ...t, items };
      });
    }
    this.patchTurn(ti, (t) => ({ ...t, items: [...t.items, { t: "perm", key: `a${seq}`, tool: ask.tool, text: ask.title ? `${verdict} · ${ask.title}` : verdict, at }] }));
  }
}

const num = (v: unknown): number | undefined => (typeof v === "number" ? v : undefined);
const USAGE_KEYS = ["inputTokens", "outputTokens", "cachedReadTokens", "cachedWriteTokens", "totalTokens"];
const hasTokens = (u: Record<string, unknown>): boolean => USAGE_KEYS.some((k) => (num(u[k]) ?? 0) > 0);

