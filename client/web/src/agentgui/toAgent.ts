import { emptyAgentTree, planSnapshotOf, RATE_WINDOW_MS, reduceAgentTree, type AgentTree, type AgentMessage, type AgentPart, type MessageStatus, type PlanItem, type ToolCallData, type ToolStatus } from "@hx/ui/agent";
import { isSpawnTool, ORCH_RESULT, ORCH_SPAWN } from "./orch";
import type { Item, Tool, Turn } from "./reduce";
import { STOPPED_REASONS } from "./timeline-const";
import type { ContentBlock, PlanEntry } from "./types";

// ACP 时间线 (reduce.ts 的轮与项) -> HX-UI Agent 界面的消息模型; 工具按 ACP ToolKind 映射到 HX-UI 内置视图的名字与参数
const KIND_NAME: Record<string, string> = { read: "read", edit: "edit", delete: "delete", move: "move", search: "grep", execute: "bash", fetch: "web_fetch", think: "think" };
const STATUS: Record<string, ToolStatus> = { pending: "running", in_progress: "running", completed: "success", failed: "error", interrupted: "interrupted" };
// 用户拒绝的调用显示 "已拒绝" (不是红色失败); 真做完了照实
const statusOfTool = (t: Tool): ToolStatus => (t.denied && t.status !== "completed" ? "denied" : (STATUS[t.status] ?? "running"));

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" ? (v as Record<string, unknown>) : {});
const str = (v: unknown): string | undefined => (typeof v === "string" && v ? v : undefined);

function textsOf(t: Tool): string {
  return plainOutput(t.content);
}

// 整段包在 ```console / ``` 里的输出 (claude-acp 的 Bash) 去掉围栏
const FENCED = /^```[^\n]*\n([\s\S]*?)\n?```\s*$/;
const unfence = (s: string): string => FENCED.exec(s)?.[1] ?? s;
// 工具输出 (ACP content 数组, 或 hx tool/output 的结果) -> 纯文本: 文字块去围栏, terminal 取输出; 都没有时用 rawOutput
export function plainOutput(content: unknown, raw?: unknown): string {
  if (typeof content === "string") return unfence(content);
  const parts = (Array.isArray(content) ? content : []).flatMap((c): string[] => {
    const o = obj(c);
    const b = o.type === "content" ? obj(o.content) : o;
    if (b.type === "text" && typeof b.text === "string") return [unfence(b.text)];
    if (o.type === "terminal" && typeof o.output === "string") return [o.output];
    return [];
  });
  if (parts.length) return parts.join("\n");
  if (raw === undefined || raw === null) return "";
  if (typeof raw === "string") return unfence(raw);
  const r = obj(raw);
  const std = [str(r.stdout) ?? str(r.output), str(r.stderr)].filter(Boolean).join("\n");
  return std || JSON.stringify(raw, null, 2);
}

function argsOf(t: Tool, cwd?: string): Record<string, unknown> {
  const raw = obj(t.rawInput);
  const path = t.locations[0]?.path ?? str(raw.file_path) ?? str(raw.path);
  const rel = path && cwd && path.startsWith(cwd) ? path.slice(cwd.length).replace(/^\//, "") : path;
  switch (t.kind) {
    case "execute":
      return { ...raw, command: str(raw.command) ?? str(raw.cmd) ?? t.title };
    case "edit": {
      const diffs = t.content.flatMap((c) => (c.type === "diff" ? [c] : []));
      if (diffs.length === 1) {
        const d = diffs[0] as Extract<Tool["content"][number], { type: "diff" }>;
        return { file_path: d.path, old_string: d.oldText ?? "", new_string: d.newText };
      }
      if (diffs.length > 1) return { file_path: rel, edits: diffs.map((d) => ({ old_string: d.oldText ?? "", new_string: d.newText })) };
      return { ...raw, file_path: rel };
    }
    case "search":
      return { ...raw, pattern: str(raw.pattern) ?? str(raw.query) ?? t.title };
    case "fetch":
      return { ...raw, url: str(raw.url) ?? t.title };
    default:
      return { ...raw, ...(rel ? { file_path: rel } : {}), title: t.title };
  }
}

// Claude Code 派子智能体的工具 (Agent / Task) 用 HX-UI 的子智能体视图, 子工具嵌进它的 children
const TXT_PROPOSED_PLAN = "计划";
const TODO_STATUS = new Set(["pending", "in_progress", "completed"]);
// rawInput.todos [{content, status}] (TodoWrite 一类) 或 rawInput.plan [{step, status}] (update_plan 一类) -> 统一的待办
function todosOf(raw: unknown): { content: string; status: string }[] | null {
  const r = obj(raw);
  const list = Array.isArray(r.todos) ? r.todos : Array.isArray(r.plan) ? r.plan : null;
  if (!list?.length) return null;
  const out = list.map((x) => obj(x)).map((x) => ({ content: str(x.content) ?? str(x.step) ?? str(x.title) ?? "", status: str(x.status) ?? "pending" }));
  return out.every((x) => x.content && TODO_STATUS.has(x.status)) ? out : null;
}

const SUBAGENT_TOOLS = new Set(["Agent", "Task"]);
const HANDBACK = "SubagentHandback";
const SUBAGENT_NAME = "子 Agent";

export function toolCall(t: Tool, cwd?: string): ToolCallData {
  const out = textsOf(t);
  const status = statusOfTool(t);
  return {
    id: t.id,
    // 编排的 spawn_agent (#192) 用子 Agent 卡片 (Orch.tsx), 不论 Agent 把工具名写成哪种前缀
    name: isSpawnTool(t) ? ORCH_SPAWN : t.name && SUBAGENT_TOOLS.has(t.name) ? "agent" : (KIND_NAME[t.kind] ?? (t.title || "tool")),
    status,
    args: argsOf(t, cwd),
    output: t.kind === "execute" ? plainOutput(t.content, t.rawOutput) || t.term?.out || undefined : undefined,
    exitCode: t.term?.exit?.exitCode ?? undefined,
    result: t.rawOutput ?? (out || undefined),
    error: status === "error" ? out || str(obj(t.rawOutput).error) || "失败" : undefined,
    startedAt: t.start,
    endedAt: t.end,
    meta: { acp: t, title: t.title, kind: t.kind },
  };
}

function itemPart(it: Item, cwd?: string, live = false): AgentPart | null {
  switch (it.t) {
    case "msg":
      return { type: "text", id: it.key, text: it.text, streaming: live };
    case "thought":
      return { type: "reasoning", id: it.key, text: it.text, startedAt: it.start, endedAt: it.end, streaming: live && !it.end };
    case "tool": {
      // 待办 / 计划类工具 (没发 ACP plan 更新的 Agent): 渲染成计划卡, 输入框上方的计划条也认它
      const todos = todosOf(it.tool.rawInput);
      if (todos) return { type: "tool", id: it.key, call: { id: it.key, name: "todo_write", status: statusOfTool(it.tool), args: { todos } } };
      // 计划模式提交的方案 (rawInput.plan 是 markdown): 直接当正文显示
      const plan = str(obj(it.tool.rawInput).plan);
      if (plan) return { type: "text", id: it.key, text: `**${TXT_PROPOSED_PLAN}**\n\n${plan}`, streaming: false };
      return { type: "tool", id: it.key, call: toolCall(it.tool, cwd) };
    }
    case "plan":
      return { type: "tool", id: it.key, call: { id: it.key, name: "todo_write", status: "success", args: { todos: it.entries.map((e) => ({ content: e.content, status: e.status })) } } };
    case "error":
      return { type: "notice", id: it.key, kind: "error", text: it.msg, detail: it.code !== undefined ? String(it.code) : undefined };
    case "note":
      return { type: "notice", id: it.key, kind: "info", text: it.text };
    case "warn":
      return { type: "notice", id: it.key, kind: "stopped", text: it.text };
    case "perm":
      return { type: "notice", id: it.key, kind: "info", text: it.text, detail: it.at ? clock(it.at) : undefined };
    case "media":
      return blockPart(it.block, it.key);
  }
}

const clock = (at: number): string => new Date(at).toLocaleTimeString("zh-CN", { hour12: false });

function blockPart(b: ContentBlock, id: string): AgentPart | null {
  if (b.type === "image" && b.data) return { type: "file", id, name: b.name ?? "图片", mediaType: b.mimeType, url: `data:${b.mimeType};base64,${b.data}` };
  if (b.type === "image" && b.uri) return { type: "file", id, name: b.name ?? "图片", mediaType: b.mimeType, url: b.uri };
  if (b.type === "resource_link" || b.type === "resource" || b.type === "audio") return { type: "file", id, name: b.name ?? b.uri ?? b.resource?.uri ?? "文件", mediaType: b.mimeType, url: b.uri && /^https?:/.test(b.uri) ? b.uri : undefined };
  return null;
}

function userParts(blocks: ContentBlock[], key: string): AgentPart[] {
  return blocks.flatMap((b, i): AgentPart[] => {
    const id = `${key}-u${i}`;
    if (b.type === "text" && b.text) return [{ type: "text", id, text: b.text }];
    const p = blockPart(b, id);
    return p ? [p] : [];
  });
}

function statusOf(t: Turn): MessageStatus {
  if (t.running) return "streaming";
  if (t.stop && STOPPED_REASONS.has(t.stop)) return "stopped";
  if (t.items.some((i) => i.t === "error")) return "error";
  return "done";
}

// 归约器只替换改到的轮, 按轮缓存让没变的消息保持同一引用 (MessageList 按引用跳过重渲染)
const cache = new WeakMap<Turn, { cwd?: string; msgs: AgentMessage[] }>();

export function toMessages(turns: Turn[], cwd?: string): AgentMessage[] {
  return turns.flatMap((t) => {
    const hit = cache.get(t);
    if (hit && hit.cwd === cwd) return hit.msgs;
    const msgs = turnMessages(t, cwd);
    cache.set(t, { cwd, msgs });
    return msgs;
  });
}

function turnMessages(t: Turn, cwd?: string): AgentMessage[] {
  const out: AgentMessage[] = [];
  if (t.user) out.push({ id: `${t.key}-u`, role: "user", parts: userParts(t.user, t.key), createdAt: t.start, status: "done" });
  // 这一轮结束后才记的切换 (换模型 / 强度 / Agent): 单独一行挂在这一轮后面, 不折进 "思考过程"
  let end = t.items.length;
  while (!t.running && end > 0 && t.items[end - 1]?.t === "note") end--;
  const after: AgentMessage[] = t.items.slice(end).map((it) => ({ id: `${t.key}-${it.key}`, role: "system", parts: [{ type: "text", id: it.key, text: it.t === "note" ? it.text : "" }], status: "done" }));
  const items = t.items.slice(0, end);
  const last = items.length - 1;
  // upTo[i] = 前 i 项折成了几个部件, 采样按它切出 "这次请求时" 的构成
  const parts: AgentPart[] = [];
  // 子 Agent 交回的结果 (#192): 不是用户消息, 单独一条 "子 Agent 结果" 卡放在这一轮回答前面, 不算进这一轮的 "n 次调用"
  if (t.orch) out.push({ id: `${t.key}-o`, role: "assistant", parts: [{ type: "tool", id: `${t.key}-o`, call: { id: `${t.key}-o`, name: ORCH_RESULT, status: "success", args: { children: t.orch.children, text: t.orch.text } } }], status: "done" });
  const upTo: number[] = [parts.length];
  const calls = new Map<string, ToolCallData>();
  items.forEach((it, i) => {
    const p = itemPart(it, cwd, t.running && i === last);
    const parent = it.t === "tool" && it.tool.parent ? calls.get(it.tool.parent) : undefined;
    if (p?.type === "tool") calls.set(p.call.id, p.call);
    // 子智能体交回的结果显示成一段文字: 父调用在这一轮就进它的时间线, 后台子智能体在后面的轮交回时单独一段
    const msg = it.t === "tool" && it.tool.name === HANDBACK ? str(obj(it.tool.rawInput).message) : undefined;
    const q: AgentPart | null = msg && p ? { type: "text", id: p.id, text: parent ? msg : `子 Agent 交回:\n\n${msg}` } : p;
    if (q && parent) parent.children = [...(parent.children ?? []), q];
    else if (q) parts.push(q);
    upTo.push(parts.length);
  });
  const contextSamples = t.ctx?.map((s) => ({ at: s.at, tokens: s.tokens, parts: upTo[s.items] ?? parts.length }));
  if (parts.length === 0 && !t.running) return [...out, ...after];
  const u = t.usage;
  out.push({
    id: `${t.key}-a`,
    role: "assistant",
    parts,
    status: statusOf(t),
    startedAt: t.start,
    endedAt: t.end,
    // 没有逐 token 的流, 已结束的轮按整轮起止算均速
    meter: t.end && t.start ? { firstTokenAt: t.start, lastTokenAt: t.end, samples: [], streamedTokens: 0, exact: true } : undefined,
    // 没有 token 数的轮 (停止时 Agent 回 usage:null) 不带 usage: HX-UI 见 usage 就画用量胶囊, 会写成 "0 tokens"
    usage: u ? { inputTokens: (u.input ?? 0) + (u.cacheRead ?? 0) + (u.cacheWrite ?? 0), outputTokens: u.output, cachedInputTokens: u.cacheRead, cacheWriteTokens: u.cacheWrite, ...(contextSamples?.length ? { contextTokens: contextSamples[contextSamples.length - 1]?.tokens } : {}) } : undefined,
    contextSamples,
  });
  return [...out, ...after];
}

// ACP 计划条目 -> HX-UI 计划树 (右栏计划页用)
export const planItems = (entries: PlanEntry[]): PlanItem[] => planSnapshotOf({ args: { todos: entries.map((e) => ({ content: e.content, status: e.status })) } }) ?? [];

// 探针的实时上下文与 ACP 的累计费用并进最后一条助手消息, HX-UI 的用量条与上下文环从消息里读
export type Live = { ctx?: readonly [number, number] | null; cost?: number; tps?: number };

const lastIndex = <T>(xs: readonly T[], f: (x: T) => boolean): number => {
  for (let i = xs.length - 1; i >= 0; i--) if (f(xs[i] as T)) return i;
  return -1;
};
const liveTarget = (m: AgentMessage): boolean => m.status === "streaming" || (m.usage?.inputTokens ?? 0) + (m.usage?.outputTokens ?? 0) > 0;

export function withLive(msgs: AgentMessage[], live: Live): AgentMessage[] {
  if (!live.ctx && live.cost === undefined && !live.tps) return msgs;
  // 挂到最后一条在跑或有 token 数的助手消息上; 停止的轮没有 token 数, 挂上去会多出 "0 tokens" 胶囊。都没有时退回最后一条助手消息
  let i = lastIndex(msgs, (x) => x.role === "assistant" && liveTarget(x));
  if (i < 0) i = lastIndex(msgs, (x) => x.role === "assistant");
  const m = msgs[i];
  if (!m) return msgs;
  const usage = { ...m.usage, ...(live.ctx ? { contextTokens: live.ctx[0], contextWindow: live.ctx[1] } : {}), ...(live.cost !== undefined ? { cost: live.cost } : {}) };
  // 生成中的实时速率取探针的 stats.tps, 折成滑动窗口里的一个采样
  const now = Date.now();
  const meter = live.tps && m.status === "streaming" ? { firstTokenAt: m.startedAt, lastTokenAt: now, samples: [{ at: now, tokens: Math.round((live.tps * RATE_WINDOW_MS) / 1000) }], streamedTokens: 0, exact: false } : m.meter;
  return [...msgs.slice(0, i), { ...m, usage, meter }, ...msgs.slice(i + 1)];
}

// Claude Code 的子智能体 (Agent / Task 调用) -> HX-UI 的 Agent 树: 会话里渲染编排块 (派生树 / 泳道 / 卡片墙), 点开看子 Agent 自己的轨迹
// 后台子智能体 (run_in_background) 的调用立刻返回, 真正结束看后面的 SubagentHandback
export function agentTreeOf(turns: readonly Turn[]): AgentTree {
  const tools = turns.flatMap((t) => t.items.flatMap((it) => (it.t === "tool" ? [{ t, it, tool: it.tool }] : [])));
  // 交回结果的时刻才是子智能体真正结束的时刻 (后台的调用本身早就返回了)
  const back = new Map(tools.filter((x) => x.tool.name === HANDBACK && x.tool.parent).map((x) => [x.tool.parent as string, x.tool.start]));
  let tree = emptyAgentTree();
  for (const { t, it, tool } of tools) {
    if (!tool.name || !SUBAGENT_TOOLS.has(tool.name) || tool.parent) continue;
    const raw = obj(tool.rawInput);
    tree = reduceAgentTree(tree, {
      type: "agent-spawn",
      agentId: tool.id,
      name: str(raw.subagent_type) ?? str(raw.description) ?? SUBAGENT_NAME,
      role: str(raw.description),
      kind: "subagent",
      task: str(raw.prompt) ?? str(raw.description),
      status: "running",
      at: tool.start,
      messageId: `${t.key}-a`,
      callId: it.key,
    });
    const bg = raw.run_in_background === true;
    const done = back.has(tool.id) ? back.get(tool.id) : tool.status === "completed" && !bg ? tool.end : undefined;
    if (tool.status === "failed") tree = reduceAgentTree(tree, { type: "agent-status", agentId: tool.id, status: "error", at: tool.end });
    else if (done !== undefined || back.has(tool.id)) tree = reduceAgentTree(tree, { type: "agent-status", agentId: tool.id, status: "done", at: done });
  }
  return tree;
}
