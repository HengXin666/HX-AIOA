// 时间线中断 / 未完成结束 / 审批 / 输出纯文本自测: node --import tsx client/web/src/agentgui/timeline.check.ts (不进应用包)
import { Reducer, type Turn } from "./reduce";
import { sessionUsage } from "@hx/ui/agent";
import { plainOutput, toMessages, withLive } from "./toAgent";
import { TOTALS_ID, withTotals } from "./usage-total";
import { settle, turnError } from "./turn";
import type { JsonRpc, LogItem } from "./types";

let n = 0;
function ok(cond: unknown, what: string): void {
  n++;
  if (!cond) throw new Error(`失败: ${what}`);
}
const upd = (update: Record<string, unknown>): JsonRpc => ({ jsonrpc: "2.0", method: "session/update", params: { sessionId: "s", update } });
const text = (t: string) => ({ type: "text", text: t });
const log = (ms: JsonRpc[]): LogItem[] => ms.map((m, i) => ({ seq: i + 1, m, at: 1000 * (i + 1) }));
const prompt = (id: string, t: string): JsonRpc => ({ jsonrpc: "2.0", id, method: "session/prompt", params: { prompt: [text(t)] } });
const tool = (id: string, status: string): JsonRpc => upd({ sessionUpdate: "tool_call", toolCallId: id, title: id, kind: "execute", status });

// 1. 新一轮开始时上一轮没回包: 中断, 开着的工具收尾, 迟到的更新与回包留在旧轮且不救活
const r1 = new Reducer(log([prompt("p1", "一"), tool("a", "in_progress"), prompt("p2", "二"), upd({ sessionUpdate: "tool_call_update", toolCallId: "a", status: "in_progress" }), { jsonrpc: "2.0", id: "p1", result: { stopReason: "cancelled" } }]));
const [a1, b1] = r1.view.turns as [Turn, Turn];
ok(a1.stop === "interrupted" && !a1.running, "上一轮记为中断");
ok(a1.items[0]?.t === "tool" && a1.items[0].tool.status === "interrupted", "开着的工具收尾成中断, 迟到的 in_progress 不救活");
ok(b1.running && b1.items.length === 0, "迟到的回包不结束新一轮");
ok(toMessages([a1]).find((m) => m.role === "assistant")?.status === "stopped", "中断的轮显示已停止");

// 2. 探针重启标记 + 补的不带 id 的 cancelled
const r2 = new Reducer(log([prompt("p1", "一"), tool("a", "pending"), { jsonrpc: "2.0", method: "_hx/interrupted", params: { reason: "probe_restart" } }, { jsonrpc: "2.0", result: { stopReason: "cancelled" } }]));
const t2 = r2.view.turns[0] as Turn;
ok(t2.stop === "interrupted" && t2.items.some((i) => i.t === "note" && i.text === "探针重启, 这一轮被中断"), "探针重启: 中断 + 系统行");
ok(toMessages([t2]).some((m) => m.role === "system"), "系统行单独一条");
const r2b = new Reducer(log([prompt("p1", "一"), tool("a", "in_progress"), { jsonrpc: "2.0", result: { stopReason: "cancelled" } }]));
const t2b = r2b.view.turns[0] as Turn;
ok(t2b.stop === "cancelled" && t2b.items[0]?.t === "tool" && t2b.items[0].tool.status === "interrupted", "不带 id 的 cancelled 结束并收尾工具");

// 3. 出错时工具记失败; 未完成结束原因给说明
const r3 = new Reducer(log([prompt("p1", "一"), tool("a", "in_progress"), { jsonrpc: "2.0", id: "p1", error: { code: -1, message: "boom" } }]));
const t3 = r3.view.turns[0] as Turn;
ok(t3.items[0]?.t === "tool" && t3.items[0].tool.status === "failed" && t3.stop === "error", "出错收尾成失败");
for (const why of ["refusal", "max_tokens", "max_turn_requests"]) {
  const t = new Reducer(log([prompt("p1", "一"), { jsonrpc: "2.0", id: "p1", result: { stopReason: why } }])).view.turns[0] as Turn;
  ok(t.items.some((i) => i.t === "warn") && toMessages([t]).find((m) => m.role === "assistant")?.status === "stopped" && turnError(t, undefined) === null, `${why} 有说明且不算成功`);
}

// 4. usage_update used:0 运行中不当真, 窗口与费用不丢
const r4 = new Reducer(log([prompt("p1", "一"), upd({ sessionUpdate: "usage_update", used: 500, size: 1000, cost: { amount: 0.1, currency: "USD" } }), upd({ sessionUpdate: "usage_update", used: 0, size: 0 })]));
ok(r4.view.usage?.used === 500 && r4.view.usage.size === 1000 && r4.view.usage.cost?.amount === 0.1, "used:0 忽略");

// 5. 回答按 messageId 分段, 图片不丢, 模型商 HTTP 错误变错误项
const r5 = new Reducer(log([prompt("p1", "一"), upd({ sessionUpdate: "agent_message_chunk", messageId: "m1", content: text("甲") }), upd({ sessionUpdate: "agent_message_chunk", messageId: "m1", content: text("乙") }), upd({ sessionUpdate: "agent_message_chunk", messageId: "m2", content: text("丙") }), upd({ sessionUpdate: "agent_message_chunk", content: { type: "image", mimeType: "image/png", data: "AA" } }), upd({ sessionUpdate: "agent_message_chunk", messageId: "m3", content: text("400 Bad Request: invalid model") }), { jsonrpc: "2.0", id: "p1", result: { stopReason: "end_turn" } }]));
const k5 = (r5.view.turns[0] as Turn).items.map((i) => i.t).join(",");
ok(k5 === "msg,msg,media,error", `分段 ${k5}`);
ok(turnError(r5.view.turns[0], { state: "idle", updated: 9e9 })?.msg.startsWith("400"), "HTTP 错误进重试提示");

// 6. 审批: 记一行, 拒绝的调用显示已拒绝, 允许的从回答时计时
const perm = (id: number, tc: string): JsonRpc => ({ jsonrpc: "2.0", id, method: "session/request_permission", params: { toolCall: { toolCallId: tc }, options: [{ optionId: "y", kind: "allow_once", name: "允许" }, { optionId: "n", kind: "reject_once", name: "拒绝" }] } });
const r6 = new Reducer(log([prompt("p1", "一"), tool("a", "pending"), perm(0, "a"), { jsonrpc: "2.0", id: 0, result: { outcome: { outcome: "selected", optionId: "n" } } }, upd({ sessionUpdate: "tool_call_update", toolCallId: "a", status: "failed" }), tool("b", "pending"), perm(1, "b"), { jsonrpc: "2.0", id: 1, result: { outcome: { outcome: "selected", optionId: "y" } } }]));
const t6 = r6.view.turns[0] as Turn;
ok(t6.items.filter((i) => i.t === "perm").map((i) => (i.t === "perm" ? i.text : "")).join("|") === "已拒绝 · a|已允许 · b", "审批行");
const calls = toMessages([t6]).flatMap((m) => m.parts.flatMap((p) => (p.type === "tool" ? [p.call] : [])));
ok(calls[0]?.status === "denied", "拒绝的调用不是失败");
ok(calls[1]?.startedAt === 8000, "允许后才开始计时");
ok(t6.running, "审批回包不结束一轮");

// 7. 已结束的轮之后进程退出: 中性一行, 不报错
const t7 = new Reducer(log([prompt("p1", "一"), { jsonrpc: "2.0", id: "p1", result: { stopReason: "end_turn" } }])).view.turns as Turn[];
const info7 = { state: "error" as const, updated: 9000, err: "Agent 进程已退出 (code 0)" };
ok(turnError(t7[0], info7) === null, "已结束的轮不报这一轮出错");
const s7 = settle(t7, info7);
ok((s7[0] as Turn).items.some((i) => i.t === "note" && i.text.startsWith("Agent 进程已退出")), "补中性一行");

// 8. 工具输出纯文本
ok(plainOutput([{ type: "content", content: text("```console\nok 1\n```") }]) === "ok 1", "去围栏");
ok(plainOutput([{ type: "terminal", terminalId: "t", output: "hi\n" }]) === "hi\n", "终端取输出");
ok(plainOutput([], { stdout: "x" }) === "x", "退回 rawOutput");

// 9. 停止的轮 Agent 回 usage:null (Codex): 不带 usage, 实时上下文挂到上一条有 token 数的消息, 脚注不出 "0 tokens"
const r9 = new Reducer(log([prompt("p1", "一"), upd({ sessionUpdate: "agent_message_chunk", content: text("答") }), { jsonrpc: "2.0", id: "p1", result: { stopReason: "end_turn", usage: { inputTokens: 50, outputTokens: 5 } } }, prompt("p2", "二"), upd({ sessionUpdate: "agent_message_chunk", content: text("数") }), upd({ sessionUpdate: "usage_update", used: 900, size: 1000 }), { jsonrpc: "2.0", id: "p2", result: { stopReason: "cancelled", usage: null } }]));
const m9 = toMessages(r9.view.turns).filter((m) => m.role === "assistant");
ok(m9.length === 2 && m9[1]?.status === "stopped" && m9[1].usage === undefined, "停止的轮没有 usage");
const l9 = withLive(toMessages(r9.view.turns), { ctx: [900, 1000], cost: 0.2 }).filter((m) => m.role === "assistant");
ok(l9[1]?.usage === undefined && l9[0]?.usage?.contextTokens === 900 && l9[0].usage.cost === 0.2 && l9[0].usage.outputTokens === 5, "实时上下文挂到有 token 数的那条");
const l9b = withLive(toMessages([r9.view.turns[1] as Turn]), { ctx: [900, 1000] }).filter((m) => m.role === "assistant");
ok(l9b[0]?.usage?.contextTokens === 900, "都没有 token 数时退回最后一条");

// 10. 换 Agent 交接后, 新 Agent 起的标题 (可能发几次, 不带 HX-AIOA 字样) 都不用, 交接前的标题留着
const info = (title: string): JsonRpc => upd({ sessionUpdate: "session_info_update", title });
const r10 = new Reducer(log([prompt("p1", "一"), info("修上传"), { jsonrpc: "2.0", id: "p1", result: { stopReason: "end_turn" } }, { jsonrpc: "2.0", method: "_hx/handoff", params: { from: "Claude Code", to: "Codex" } }, prompt("p2", "二"), info("继续之前的会话交接"), info("会话交接")]));
ok(r10.view.title === "修上传", `交接后标题不变: ${r10.view.title}`);

// 11. 底栏累计以探针总数 (stats.tot) 为准: 只加载了一轮时补差额, 放在最前的不显示的 system 消息里; 探针总数更少时不动
const m11 = withLive(toMessages(r9.view.turns), {});
const t11 = withTotals(m11, { in: 600, out: 360, cr: 3000, cw: 540 });
const u11 = sessionUsage(t11, Date.now());
ok(t11[0]?.id === TOTALS_ID && t11[0].role === "system" && t11[0].parts.length === 0 && t11.length === m11.length + 1, "差额消息在最前");
ok(u11.inputTokens === 4140 && u11.outputTokens === 360 && u11.cachedInputTokens === 3000 && u11.cacheWriteTokens === 540, `累计等于探针总数: ${JSON.stringify(u11)}`);
ok(withTotals(m11, { in: 1, out: 1, cr: 0, cw: 0 }) === m11 && withTotals(m11, undefined) === m11, "总数不比已加载的多时不动");

console.log(`timeline.check: ${n} 项通过`);
