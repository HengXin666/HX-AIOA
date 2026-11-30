// 跨 CLI 编排 (#192) 网页侧自测: node --import tsx client/web/src/agentgui/orch.check.ts (不进应用包)
import { emptyAgTree } from "@hx-aioa/protocol";
import { childrenOf, childStatus, isSpawnTool, orchBody, orchMetaOf, ORCH_RESULT, ORCH_SPAWN, spawnChild, spawnInfo } from "./orch";
import { Reducer, type Tool } from "./reduce";
import { toMessages, toolCall } from "./toAgent";
import { buildTree, indexNodes } from "./tree-model";
import type { JsonRpc, SessionInfo } from "./types";

let n = 0;
function ok(cond: unknown, what: string): void {
  n++;
  if (!cond) throw new Error(`失败: ${what}`);
}

// 认工具名: Claude 的 mcp__ 前缀, Codex 的 server.tool, 其他编排工具不算
ok(isSpawnTool({ title: "mcp__hx-orch__spawn_agent" }), "Claude 前缀");
ok(isSpawnTool({ title: "hx-orch.spawn_agent" }), "Codex 前缀");
ok(isSpawnTool({ title: "Tool: hx-orch/spawn_agent" }), "带说明的标题");
ok(!isSpawnTool({ title: "hx-orch.wait_agent" }) && !isSpawnTool({ title: "respawn_agents" }), "别的工具不算");

// 结果里的子会话 id: ACP content 里的 JSON 文字, structuredContent, 截断的文字
const tool = (over: Partial<Tool>): Tool => ({ id: "c1", kind: "other", title: "hx-orch.spawn_agent", status: "completed", content: [], locations: [], ...over });
const a = { agent: "claude", task: "写单测\n只改 test", title: "补单测" };
const json = JSON.stringify({ id: "k1", status: "running", next: "..." }, null, 1);
ok(spawnInfo(tool({ rawInput: a, content: [{ type: "content", content: { type: "text", text: json } }] })).child === "k1", "content 里的 JSON");
ok(spawnInfo(tool({ rawOutput: { structuredContent: { id: "k2" } } })).child === "k2", "structuredContent");
ok(spawnInfo(tool({ rawOutput: [{ type: "text", text: '{"id": "k3", "status": "run' }] })).child === "k3", "截断的 JSON 用正则兜底");
const si = spawnInfo(tool({ rawInput: a }));
ok(si.agent === "claude" && si.title === "补单测" && si.task?.startsWith("写单测") && !si.child, "入参");
ok(spawnInfo(tool({ status: "failed", rawOutput: { error: "没有这个 Agent" } })).err === "没有这个 Agent", "失败带错误");

// 回流消息
ok(orchMetaOf([{ type: "text", text: "x" }]) === null, "普通消息不是回流");
ok(orchMetaOf([{ type: "text", text: "x", _meta: { hxOrch: { children: ["k1", "k2"] } } } as never])?.join() === "k1,k2", "回流带子会话 id");
ok(orchBody("[HX-AIOA 子 Agent 完成] 你派出的子 Agent 交回了结果:\n\n- Claude Code 子会话 k1 (补单测) [done]\n改好了") === "**Claude Code · 补单测**\n\n改好了", `去掉探针写的开头, 段首改成 Agent · 标题: ${orchBody("[HX-AIOA x]\n\n- Claude Code 子会话 k1 (补单测) [done]\n改好了")}`);
ok(orchBody("- Codex 子会话 k2 () [error] 错误: 429\n(没有文字结果)") === "**Codex** (错误: 429)\n\n(没有文字结果)", "出错的段带错误");

// 状态: 会话实时状态优先 (等审批 / 运行中), 其余用 orch/list
ok(childStatus({ state: "waiting", pending: 1 }, "running") === "waiting_approval", "等审批");
ok(childStatus({ state: "running", pending: 0 }, "done") === "running", "运行中 (又被追问)");
ok(childStatus({ state: "idle", pending: 0 }, "cancelled") === "cancelled", "已停止看 orch/list");
ok(childStatus({ state: "error", pending: 0 }) === "error" && childStatus({ state: "idle", pending: 0 }) === "done", "没有 orch/list 时按会话");
ok(childStatus(undefined, "error") === "error" && childStatus(undefined) === "running", "会话表里没有");

const base: SessionInfo = { id: "", instance: "claude", agent: "Claude Code", title: "", cwd: "/w", state: "idle", created: 0, updated: 0, pending: 0 };
const sessions: SessionInfo[] = [
  { ...base, id: "p", agent: "Codex", title: "主" },
  { ...base, id: "k2", title: "审查", created: 2, state: "waiting", pending: 1, parent: { sid: "p", agent: "Codex" } },
  { ...base, id: "k1", title: "补单测", created: 1, parent: { sid: "p", agent: "Codex" } },
  { ...base, id: "x", title: "别人的" },
];
const kids = childrenOf(sessions, "p", { children: [{ id: "k1", status: "done", result: "6 个用例通过" }, { id: "k9", agent: "Codex", title: "已删", status: "error", err: "429" }], agents: [] });
ok(kids.map((k) => k.id).join() === "k1,k2,k9", `按派出先后, 并上 orch/list: ${kids.map((k) => k.id).join()}`);
ok(kids[0]?.result === "6 个用例通过" && kids[1]?.status === "waiting_approval" && kids[2]?.err === "429", "结果 / 状态 / 错误");
ok(spawnChild({ child: "k2" }, kids)?.title === "审查" && spawnChild({ title: "补单测" }, kids)?.id === "k1", "调用对上子会话");

// 时间线: spawn_agent 画成子 Agent 卡片; 回流消息不是用户消息
ok(toolCall(tool({ rawInput: a })).name === ORCH_SPAWN, "spawn_agent 用子 Agent 视图");
const rpc = "2.0";
const log: JsonRpc[] = [
  { jsonrpc: rpc, id: 1, method: "session/prompt", params: { prompt: [{ type: "text", text: "派一个" }] } },
  { jsonrpc: rpc, method: "session/update", params: { update: { sessionUpdate: "tool_call", toolCallId: "s1", title: "mcp__hx-orch__spawn_agent", kind: "other", status: "completed", rawInput: a } } },
  { jsonrpc: rpc, id: 1, result: { stopReason: "end_turn" } },
  { jsonrpc: rpc, id: 2, method: "session/prompt", params: { prompt: [{ type: "text", text: "[HX-AIOA 子 Agent 完成] 交回:\n\n改好了", _meta: { hxOrch: { children: ["k1"] } } }] } },
  { jsonrpc: rpc, method: "session/update", params: { update: { sessionUpdate: "user_message_chunk", content: { type: "text", text: "改好了" } } } },
  { jsonrpc: rpc, method: "session/update", params: { update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "收到" } } } },
  { jsonrpc: rpc, id: 2, result: { stopReason: "end_turn" } },
];
const view = new Reducer(log.map((m, i) => ({ seq: i + 1, m }))).view;
ok(view.turns.length === 2, `两轮 (回显不另起一轮): ${view.turns.length}`);
const t2 = view.turns[1]!;
ok(t2.user === null && t2.orch?.children.join() === "k1" && t2.orch.text === "改好了", "回流轮: 没有用户消息, 带子会话与正文");
const msgs = toMessages(view.turns);
ok(msgs.filter((m) => m.role === "user").length === 1, "只有第一轮是用户消息");
// 回流的结果单独一条 (不算进这一轮的 n 次调用), 后面一条是 Agent 的回答
const last = msgs[msgs.length - 1]!;
const orchMsg = msgs[msgs.length - 2]!;
const p0 = orchMsg.parts[0];
ok(orchMsg.parts.length === 1 && p0?.type === "tool" && p0.call.name === ORCH_RESULT && last.parts[0]?.type === "text" && !last.parts.some((p) => p.type === "tool"), "回流轮: 子 Agent 结果单独一条, 回答里不算调用");
const p1 = msgs[1]?.parts[0];
ok(p1?.type === "tool" && p1.call.name === ORCH_SPAWN, "第一轮的 spawn_agent 是子 Agent 卡片");

// 左栏: 子会话挂在父会话下, 不进项目; 父会话不在列表时照常进项目
const rows = sessions.map((s) => ({ id: s.id, cwd: s.cwd, updated: s.created, created: s.created, parent: s.parent }));
const parentOf = (r: (typeof rows)[number]) => r.parent?.sid;
const idx = indexNodes(buildTree(rows, emptyAgTree(), (r) => r.id, "recent", parentOf));
ok(idx.get("s:k1")?.parent === "s:p" && idx.get("s:k2")?.parent === "s:p", "子会话挂在父会话下");
ok(idx.get("s:p")?.children.map((c) => c.id).join() === "s:k1,s:k2", "按派出先后");
ok(idx.get("p:/w")?.children.map((c) => c.id).sort().join() === "s:p,s:x" && idx.get("p:/w")?.count === 4, "项目里只有顶层会话, 计数含子会话");
const lone = indexNodes(buildTree(rows.filter((r) => r.id !== "p"), emptyAgTree(), (r) => r.id, "recent", parentOf));
ok(lone.get("s:k1")?.parent === "p:/w", "父会话不在列表: 子会话进项目");
ok(indexNodes(buildTree(rows, emptyAgTree(), (r) => r.id)).get("s:k1")?.parent === "p:/w", "不给 parentOf 时不挂");

console.log(`orch.check: ${n} 项通过`);
