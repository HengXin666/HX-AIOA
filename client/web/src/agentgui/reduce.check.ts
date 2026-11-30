// 归约自测: node --import tsx client/web/src/agentgui/reduce.check.ts (不进应用包)
import { lineDiff, mergeTools, parseUnified, Reducer, segments, type Item } from "./reduce";
import { SessionStore } from "./session";
import { toMessages } from "./toAgent";
import type { JsonRpc, LogItem } from "./types";

let n = 0;
function ok(cond: unknown, what: string): void {
  n++;
  if (!cond) throw new Error(`失败: ${what}`);
}

const upd = (update: Record<string, unknown>): JsonRpc => ({ jsonrpc: "2.0", method: "session/update", params: { sessionId: "s", update } });
const text = (t: string) => ({ type: "text", text: t });
const log = (ms: JsonRpc[]): LogItem[] => ms.map((m, i) => ({ seq: i + 1, m, at: 1000 * (i + 1) }));

const items = log([
  { jsonrpc: "2.0", id: 7, method: "session/prompt", params: { sessionId: "s", prompt: [text("修 bug")] } },
  upd({ sessionUpdate: "agent_thought_chunk", content: text("先") }),
  upd({ sessionUpdate: "agent_thought_chunk", content: text("看看") }),
  upd({ sessionUpdate: "tool_call", toolCallId: "a", title: "读 x", kind: "read", status: "pending", locations: [{ path: "x.ts" }] }),
  upd({ sessionUpdate: "tool_call_update", toolCallId: "a", status: "completed" }),
  upd({ sessionUpdate: "tool_call", toolCallId: "b", title: "读 x", kind: "read", status: "completed", locations: [{ path: "x.ts" }] }),
  upd({ sessionUpdate: "tool_call", toolCallId: "c", kind: "edit", status: "completed", locations: [{ path: "x.ts" }], content: [{ type: "diff", path: "x.ts", oldText: "a\nb", newText: "a\nc\nd" }] }),
  upd({ sessionUpdate: "plan", entries: [{ content: "一", status: "completed" }, { content: "二", status: "pending" }] }),
  upd({ sessionUpdate: "plan", entries: [{ content: "一", status: "completed" }, { content: "二", status: "completed" }] }),
  upd({ sessionUpdate: "agent_message_chunk", content: text("好了") }),
  upd({ sessionUpdate: "agent_message_chunk", content: text(", 改完") }),
  upd({ sessionUpdate: "available_commands_update", availableCommands: [{ name: "compact", description: "压缩" }] }),
  upd({ sessionUpdate: "current_mode_update", currentModeId: "plan" }),
  upd({ sessionUpdate: "usage_update", used: 10, size: 100 }),
  { jsonrpc: "2.0", id: 7, result: { stopReason: "end_turn", usage: { inputTokens: 5, outputTokens: 2 } } },
  { jsonrpc: "2.0", id: 8, method: "session/prompt", params: { sessionId: "s", prompt: [text("再来")] } },
  { jsonrpc: "2.0", id: 8, error: { code: -32000, message: "usage limit", data: { kind: "usage_limit" } } },
]);

const r = new Reducer(items);
const v = r.view;
ok(v.turns.length === 2, "两轮");
const t0 = v.turns[0]!;
ok(t0.user?.[0]?.text === "修 bug", "用户消息");
ok(!t0.running && t0.stop === "end_turn" && t0.usage?.input === 5, "第一轮结束带 usage");
const kinds = t0.items.map((i: Item) => i.t).join(",");
ok(kinds === "thought,tool,tool,tool,plan,msg", `项顺序 ${kinds}`);
ok(t0.items[0]?.t === "thought" && t0.items[0].text === "先看看", "思考合并");
const tool = t0.items[1];
ok(tool?.t === "tool" && tool.tool.status === "completed" && tool.tool.title === "读 x", "tool_call_update 按 id 合并");
const plan = t0.items[4];
ok(plan?.t === "plan" && plan.entries[1]?.status === "completed", "计划原地更新");
ok(t0.items[5]?.t === "msg" && t0.items[5].text === "好了, 改完", "回答合并");
ok(v.commands[0]?.name === "compact" && v.modes?.currentModeId === "plan" && v.usage?.size === 100, "命令, 模式, 用量");
const t1 = v.turns[1]!;
ok(!t1.running && t1.items[0]?.t === "error", "出错结束一轮");
const segs = segments(t0.items);
ok(segs.length === 3 && segs[0]?.t === "group" && segs[0].items.length === 4, "工作组");
const tools = t0.items.flatMap((i) => (i.t === "tool" ? [i.tool] : []));
const rows = mergeTools(tools);
ok(rows.length === 2 && rows[0]?.tools.length === 2, "同文件连读合并");
const d = lineDiff("a\nb", "a\nc\nd");
ok(d.filter((l) => l.op === "+").length === 2 && d.filter((l) => l.op === "-").length === 1, "行 diff");
const u = parseUnified("diff --git a/x b/x\n--- a/x\n+++ b/x\n@@ -1 +1 @@\n-a\n+b\n");
ok(u.length === 1 && u[0]?.add === 1 && u[0].del === 1, "统一 diff 解析");

// 重放: 增量 push 与一次性重建结果一致
const inc = new Reducer();
for (const it of items) inc.push(it);
ok(JSON.stringify(inc.view) === JSON.stringify(v), "增量与重建一致");

// session/load 回放用户消息
const load = new Reducer(log([upd({ sessionUpdate: "user_message_chunk", content: text("你") }), upd({ sessionUpdate: "user_message_chunk", content: text("好") }), upd({ sessionUpdate: "agent_message_chunk", content: text("嗨") })]));
ok(load.view.turns.length === 1 && load.view.turns[0]?.user?.[0]?.text === "你好", "user_message_chunk 合并");

// 本地占位的 prompt 被探针回显后去重; 乱序到达后重算
const st = new SessionStore("s");
st.window(1, log([items[0]!.m, items[14]!.m]), true);
const mine: JsonRpc = { jsonrpc: "2.0", id: 1, method: "session/prompt", params: { sessionId: "s", prompt: [text("新问题")] } };
st.localPrompt(mine);
ok(st.snapshot().view.turns.length === 2 && st.snapshot().view.turns[1]?.local, "本地占位");
st.acp(3, mine);
ok(st.snapshot().view.turns.length === 2 && !st.snapshot().view.turns[1]?.local, "回显去重");
st.acp(5, upd({ sessionUpdate: "agent_message_chunk", content: text("B") }));
st.acp(4, upd({ sessionUpdate: "agent_message_chunk", content: text("A") }));
const lastTurn = st.snapshot().view.turns[1]!;
ok(lastTurn.items[0]?.t === "msg" && lastTurn.items[0].text === "AB", "乱序重算");
ok(st.since() === 5 && st.snapshot().more, "补帧起点与更多");

// usage_update 记成这一轮的上下文采样, 上下文检视器 "每次请求的构成" 按它出柱 (#181)
const us = new Reducer(log([{ jsonrpc: "2.0", id: 9, method: "session/prompt", params: { sessionId: "s", prompt: [text("问")] } }, upd({ sessionUpdate: "agent_message_chunk", content: text("答") }), upd({ sessionUpdate: "usage_update", used: 1200, size: 200000 }), upd({ sessionUpdate: "agent_message_chunk", content: text("再答") }), upd({ sessionUpdate: "usage_update", used: 1500, size: 200000 })]));
const ctx = us.view.turns[0]?.ctx ?? [];
ok(ctx.length === 2 && ctx[0]?.tokens === 1200 && ctx[1]?.tokens === 1500 && ctx[0]?.at === 3000, "usage_update 记采样");

// 会话中途换模型 / 权限模式: 时间线留一条中文记录; 还没有轮次时 (新建会话带的配置) 不记 (#126)
const cfgNew: JsonRpc = { jsonrpc: "2.0", id: 1, result: { sessionId: "s", configOptions: [{ id: "model", name: "Model", category: "model", type: "select", currentValue: "a", options: [{ value: "a", name: "甲" }, { value: "b", name: "乙模型" }] }], modes: { currentModeId: "default", availableModes: [{ id: "default", name: "Default" }, { id: "plan", name: "Plan" }] } } };
const sw = new Reducer(
  log([
    cfgNew,
    { jsonrpc: "2.0", id: 2, method: "session/set_config_option", params: { sessionId: "s", configId: "model", value: "a" } },
    { jsonrpc: "2.0", id: 3, method: "session/prompt", params: { sessionId: "s", prompt: [text("问")] } },
    { jsonrpc: "2.0", id: 4, method: "session/set_config_option", params: { sessionId: "s", configId: "model", value: "b" } },
    { jsonrpc: "2.0", id: 5, method: "session/set_mode", params: { sessionId: "s", modeId: "plan" } },
  ]),
);
const notes = sw.view.turns.flatMap((t) => t.items).filter((x) => x.t === "note");
ok(notes.length === 2, "切换记录条数");
ok(notes[0]?.t === "note" && notes[0].text === "已切换模型: 乙模型", "切换模型记录");
ok(notes[1]?.t === "note" && notes[1].text === "已切换权限模式: 计划", "切换权限模式记录用中文名");
// 窗口没带到当时的选项 (换过 Agent 后重连): 按 configId 猜类别, 仍是中文 "推理强度: 高", 不是 "effort: high"
const guess = new Reducer(log([{ jsonrpc: "2.0", id: 3, method: "session/prompt", params: { sessionId: "s", prompt: [text("问")] } }, { jsonrpc: "2.0", id: 4, method: "session/set_config_option", params: { sessionId: "s", configId: "effort", value: "high" } }]));
const gNote = guess.view.turns.flatMap((t) => t.items).find((x) => x.t === "note");
ok(gNote?.t === "note" && gNote.text === "已切换推理强度: 高", "找不到选项时强度记录仍用中文");

// 没发 plan 更新的 Agent: 待办类工具 (todos / plan 数组) 渲染成计划卡, 计划模式的方案当正文 (#195)
const tp = new Reducer(log([
  { jsonrpc: "2.0", id: 1, method: "session/prompt", params: { sessionId: "s", prompt: [text("做")] } },
  upd({ sessionUpdate: "tool_call", toolCallId: "t1", title: "update_plan", kind: "other", status: "completed", rawInput: { plan: [{ step: "读代码", status: "completed" }, { step: "改", status: "in_progress" }] } }),
  upd({ sessionUpdate: "tool_call", toolCallId: "t2", title: "ExitPlanMode", kind: "switch_mode", status: "pending", rawInput: { plan: "1. 先读\n2. 再改" } }),
]));
const tpParts = toMessages(tp.view.turns).flatMap((m) => m.parts);
ok(tpParts.some((p) => p.type === "tool" && p.call.name === "todo_write" && (p.call.args as { todos: unknown[] }).todos.length === 2), "待办工具变计划卡");
ok(tpParts.some((p) => p.type === "text" && p.text.includes("2. 再改")), "计划模式方案当正文");

// 会话中途换 Agent: 时间线留交接记录, 交接块不显示, 新 Agent 的选项整套替换 (#126)
const ho = new Reducer(log([
  cfgNew,
  { jsonrpc: "2.0", id: 2, method: "session/prompt", params: { sessionId: "s", prompt: [text("第一问")] } },
  { jsonrpc: "2.0", method: "_hx/handoff_start", params: { from: "Claude Code", to: "OMP" } },
  { jsonrpc: "2.0", id: "h1", method: "initialize", params: {} },
  { jsonrpc: "2.0", id: "h3", method: "session/set_config_option", params: { sessionId: "n", configId: "thinking", value: "low" } },
  { jsonrpc: "2.0", id: "h2", result: { sessionId: "n", configOptions: [{ id: "thinking", name: "Thinking", category: "thought_level", type: "select", currentValue: "low", options: [{ value: "low", name: "low" }, { value: "high", name: "high" }] }] } },
  { jsonrpc: "2.0", method: "_hx/handoff", params: { from: "Claude Code", to: "OMP" } },
  { jsonrpc: "2.0", id: 3, method: "session/set_config_option", params: { sessionId: "s", configId: "thinking", value: "high" } },
  { jsonrpc: "2.0", id: 4, method: "session/prompt", params: { sessionId: "s", prompt: [{ type: "text", text: "之前的记录", _meta: { hxHandoff: true } }, text("接着做")] } },
  upd({ sessionUpdate: "user_message_chunk", content: text("之前的记录") }),
  upd({ sessionUpdate: "user_message_chunk", content: text("接着做") }),
  upd({ sessionUpdate: "session_info_update", title: "[HX-AIOA 交接] 这段对话..." }),
]));
ok(ho.view.title === undefined, "换 Agent 后不用新 Agent 起的标题");

// 换 Agent 失败: 选项换回旧 Agent 的, 留一行说明
const hf = new Reducer(log([
  cfgNew,
  { jsonrpc: "2.0", id: 2, method: "session/prompt", params: { sessionId: "s", prompt: [text("问")] } },
  { jsonrpc: "2.0", method: "_hx/handoff_start", params: { from: "Claude Code", to: "OMP" } },
  { jsonrpc: "2.0", id: "h2", result: { sessionId: "n", configOptions: [] } },
  { jsonrpc: "2.0", method: "_hx/handoff_failed", params: { from: "Claude Code", to: "OMP", err: "起不来" } },
]));
ok(hf.view.config.length === 1 && hf.view.config[0]?.id === "model" && hf.view.modes?.currentModeId === "default", "换失败后选项换回旧 Agent");
ok(hf.view.turns.flatMap((t) => t.items).some((x) => x.t === "note" && x.text.startsWith("换到 OMP 没成功")), "换失败留说明");
// 恢复会话 (没有换 Agent 标记) 的回包只带 modes 时不清掉配置
const rs = new Reducer(log([cfgNew, { jsonrpc: "2.0", id: "h1", method: "initialize", params: {} }, { jsonrpc: "2.0", id: "h2", result: { sessionId: "s", modes: { currentModeId: "plan", availableModes: [] } } }]));
ok(rs.view.config.length === 1, "恢复会话不清配置");
const hoNotes = ho.view.turns.flatMap((t) => t.items).filter((x) => x.t === "note").map((x) => (x.t === "note" ? x.text : ""));
ok(hoNotes[0]?.startsWith("已从 Claude Code 换到 OMP"), "换 Agent 留交接记录");
ok(hoNotes.length === 2, "新 Agent 启动时的初始设置不记成切换");
ok(hoNotes[1] === "已切换推理强度: 高", "强度记录用中文档名");
ok(ho.view.turns.length === 2 && JSON.stringify(ho.view.turns[1]?.user) === JSON.stringify([text("接着做")]), "交接块不显示在用户消息里");
ok(ho.view.modes === null && ho.view.config.length === 1 && ho.view.config[0]?.id === "thinking", "换 Agent 后选项整套换成新 Agent 的");
const hoMsgs = toMessages(ho.view.turns);
ok(hoMsgs.some((m) => m.role === "system" && m.parts.some((x) => x.type === "text" && x.text.startsWith("已从 Claude Code"))), "轮结束后的切换记录单独一行显示");

console.log(`归约自测通过 ${n} 项`);
