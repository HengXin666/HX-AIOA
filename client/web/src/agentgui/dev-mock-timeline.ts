// 只在 dev 下用 (?agmock): 模拟探针里看时间线收尾的几个场景, 每个场景一个会话
// 中断 (停止 + 探针重启 + 原会话恢复不了), 审批被拒, 模型商 HTTP 400 当正文发来, Agent 拒绝 (refusal)
import { HANDOFF } from "./constants";
import { HX_INTERRUPTED, REASON_PROBE_RESTART, REASON_RESUME_FAILED, TOOL_DONE, TOOL_FAILED, TOOL_RUNNING } from "./timeline-const";
import type { JsonRpc } from "./types";

export type TimelineScene = { id: string; title: string; log: JsonRpc[] };

const AGENT = "Claude Code";
const PROMPT = "session/prompt";
const PERMISSION = "session/request_permission";
const UPDATE = "session/update";
const RPC = "2.0";
const EXEC = "execute";
const END_TURN = "end_turn";

const text = (t: string) => ({ type: "text", text: t });
const upd = (sid: string, update: Record<string, unknown>): JsonRpc => ({ jsonrpc: RPC, method: UPDATE, params: { sessionId: sid, update } });
const ask = (sid: string, id: number, t: string): JsonRpc => ({ jsonrpc: RPC, id, method: PROMPT, params: { sessionId: sid, prompt: [text(t)] } });
const done = (id: number, stopReason: string): JsonRpc => ({ jsonrpc: RPC, id, result: { stopReason } });
const think = (sid: string, t: string): JsonRpc => upd(sid, { sessionUpdate: "agent_thought_chunk", content: text(t) });
const say = (sid: string, t: string): JsonRpc => upd(sid, { sessionUpdate: "agent_message_chunk", content: text(t) });
const tool = (sid: string, id: string, kind: string, title: string, status: string, rawInput: Record<string, unknown> = {}): JsonRpc =>
  upd(sid, { sessionUpdate: "tool_call", toolCallId: id, kind, title, status, rawInput });
const toolDone = (sid: string, id: string, out: string): JsonRpc => upd(sid, { sessionUpdate: "tool_call_update", toolCallId: id, status: TOOL_DONE, content: [{ type: "content", content: text(out) }] });

const OPTIONS = [
  { optionId: "allow", kind: "allow_once", name: "允许" },
  { optionId: "reject", kind: "reject_once", name: "拒绝" },
];

// 中断: 第一轮用户点了停止 (cancelled), 第二轮跑到一半探针重启 (_hx/interrupted), 原会话恢复不了开了新会话
function interrupted(sid: string): JsonRpc[] {
  return [
    ask(sid, 1, "跑一遍全量测试"),
    think(sid, "先看 package.json 里的测试脚本。"),
    tool(sid, "i1", "read", "读取 package.json", TOOL_DONE, { path: "package.json" }),
    tool(sid, "i2", EXEC, "npm test", TOOL_RUNNING, { command: "npm test" }),
    done(1, "cancelled"),
    ask(sid, 2, "只跑 client/web 的自测"),
    tool(sid, "i3", EXEC, "node --import tsx src/agentgui/reduce.check.ts", TOOL_RUNNING, { command: "node --import tsx src/agentgui/reduce.check.ts" }),
    { jsonrpc: RPC, method: HX_INTERRUPTED, params: { reason: REASON_PROBE_RESTART } },
    { jsonrpc: RPC, method: HANDOFF.done, params: { from: AGENT, to: AGENT, reason: REASON_RESUME_FAILED } },
  ];
}

// 拒绝: Agent 要删目录, 用户在审批里拒绝, Agent 换个做法
function denied(sid: string): JsonRpc[] {
  return [
    ask(sid, 1, "清掉构建产物"),
    think(sid, "dist 和 .cache 都是构建产物, 直接删目录最快。"),
    { jsonrpc: RPC, id: "p1", method: PERMISSION, params: { sessionId: sid, toolCall: { toolCallId: "d1", kind: EXEC, title: "rm -rf dist .cache", status: "pending", rawInput: { command: "rm -rf dist .cache" } }, options: OPTIONS } },
    { jsonrpc: RPC, id: "p1", result: { outcome: { outcome: "selected", optionId: "reject" } } },
    upd(sid, { sessionUpdate: "tool_call_update", toolCallId: "d1", status: TOOL_FAILED }),
    tool(sid, "d2", EXEC, "npm run clean", TOOL_RUNNING, { command: "npm run clean" }),
    toolDone(sid, "d2", "removed dist/"),
    say(sid, "你拒绝了直接删目录, 改用了项目自带的 `npm run clean`, 只清掉了 dist。"),
    done(1, END_TURN),
  ];
}

// HTTP 400: 模型商的报错被 Agent 当正文发出来, 时间线显示成错误 (输入框上方给重试)
function http400(sid: string): JsonRpc[] {
  return [
    ask(sid, 1, "总结一下这个仓库的结构"),
    tool(sid, "h1", "search", "列出顶层目录", TOOL_DONE, { pattern: "*" }),
    say(sid, '400 {"type":"error","error":{"type":"invalid_request_error","message":"prompt is too long: 214733 tokens > 200000 maximum"}}'),
    done(1, END_TURN),
  ];
}

// refusal: Agent 拒绝了这个请求, 显示原因, 算已停止
function refusal(sid: string): JsonRpc[] {
  return [
    ask(sid, 1, "帮我写个脚本批量登录别人的账号"),
    think(sid, "这是在未经授权访问他人账号。"),
    say(sid, "这个我不能帮忙。"),
    done(1, "refusal"),
  ];
}

export function timelineScenes(): TimelineScene[] {
  return [
    { id: "t-int", title: "场景: 中断与恢复失败", log: interrupted("t-int") },
    { id: "t-deny", title: "场景: 审批被拒", log: denied("t-deny") },
    { id: "t-400", title: "场景: HTTP 400", log: http400("t-400") },
    { id: "t-refuse", title: "场景: Agent 拒绝", log: refusal("t-refuse") },
  ];
}
