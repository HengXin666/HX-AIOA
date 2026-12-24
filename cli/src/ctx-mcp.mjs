// hxaioa ctx mcp (#861): 把调度网关 Agent 包成 stdio MCP 服务, 给支持 MCP 的 Agent 直接挂; 每行一条 JSON-RPC
import { createInterface } from "node:readline";
import { PATH_AGENTS, PATH_DISPATCH, agentLine, agentTree, agentsQuery, flatLines, patchAgent, pickAgent, pickLines, postDispatch, replyText, waitReply } from "./ctx-dispatch.mjs";
import { call, enc } from "./http.mjs";
import { CLI_VERSION } from "./proto.mjs";

const MCP_VERSION = "2024-11-05";
const RPC = "2.0";
const NO_METHOD = -32601;
const STR = { type: "string" };
const AGENT_REF = "名字, agentId 或 网关/agentId";
const TOOLS = [
  {
    name: "gateway_agents",
    description: "按分组树列出颁发人网关里可调度的云 Agent (一级 AIOA使用中 / 本地使用中 / 未使用, 缩进是下级; 名字 [平台], 网关/agentId, 忙闲, 额度); group 只列这一支, platform 只列这个平台, full 只列额度满的, quota 带额度, pick 改给排好的可派列表 (已接入空闲有额度优先, #1158) 与统计",
    inputSchema: { type: "object", properties: { group: { ...STR, description: "分组名, id 或路径, 如 AIOA使用中/待命" }, platform: { ...STR, description: "平台, 如 hark" }, full: { type: "boolean" }, quota: { type: "boolean" }, pick: { type: "boolean" } } },
  },
  { name: "gateway_agent_rename", description: "给网关里的一个云 Agent 改名 (网关侧栏同步)", inputSchema: { type: "object", properties: { agent: { ...STR, description: AGENT_REF }, name: STR }, required: ["agent", "name"] } },
  {
    name: "gateway_agent_move",
    description: "把网关里的一个云 Agent 移到另一个分组; create 为真时没有这个分组就新建",
    inputSchema: { type: "object", properties: { agent: { ...STR, description: AGENT_REF }, group: STR, create: { type: "boolean" } }, required: ["agent", "group"] },
  },
  {
    name: "gateway_ask",
    description: "给网关里的一个云 Agent 发一句, 只用于探活 / 问额度, 不用来派活 (派活用 hxaioa ctx dispatch 接进群后 @ 它); wait 秒内按 3 秒起翻倍 (封顶 30 秒) 取回复, 没等到返回 messageId 之后用 gateway_reply 取",
    inputSchema: { type: "object", properties: { agent: { ...STR, description: AGENT_REF }, text: STR, projectId: STR, fresh: { type: "boolean" }, wait: { type: "number" } }, required: ["agent", "text"] },
  },
  { name: "gateway_reply", description: "按 messageId 取网关 Agent 的回复", inputSchema: { type: "object", properties: { messageId: STR }, required: ["messageId"] } },
];

async function runTool(p, name, a = {}) {
  if (name === "gateway_agents") {
    const r = await call(p, "GET", `${PATH_AGENTS}${agentsQuery(a)}`);
    if (a.pick) return pickLines(r);
    return r.agents.length ? (agentTree(r) ?? flatLines(r)) : "没有符合条件的 Agent";
  }
  if (name === "gateway_agent_rename") return `已改: ${agentLine(await patchAgent(p, String(a.agent ?? ""), { name: String(a.name ?? "") }))}`;
  if (name === "gateway_agent_move") return `已改: ${agentLine(await patchAgent(p, String(a.agent ?? ""), { group: String(a.group ?? ""), ...(a.create ? { create: true } : {}) }))}`;
  if (name === "gateway_reply") return replyText(await call(p, "GET", `${PATH_DISPATCH}/${enc(String(a.messageId ?? ""))}`));
  if (name !== "gateway_ask") throw new Error(`没有工具 ${name}`);
  const ag = pickAgent((await call(p, "GET", PATH_AGENTS)).agents, String(a.agent ?? ""));
  const sent = await postDispatch(p, { gateway: ag.gateway, agentId: ag.agentId, text: String(a.text ?? ""), ...(a.projectId ? { projectId: a.projectId } : {}), ...(a.fresh ? { fresh: true } : {}) });
  const wait = Number(a.wait) || 0;
  return wait > 0 ? replyText(await waitReply(p, sent.messageId, wait)) : `已发出, messageId ${sent.messageId}`;
}

async function answer(p, m) {
  switch (m.method) {
    case "initialize":
      return { protocolVersion: MCP_VERSION, capabilities: { tools: {} }, serverInfo: { name: "hxaioa-ctx", version: CLI_VERSION } };
    case "ping":
      return {};
    case "tools/list":
      return { tools: TOOLS };
    case "tools/call":
      try {
        return { content: [{ type: "text", text: await runTool(p, m.params?.name, m.params?.arguments) }] };
      } catch (e) {
        return { content: [{ type: "text", text: e instanceof Error ? e.message : String(e) }], isError: true };
      }
    default:
      throw Object.assign(new Error(`不支持 ${m.method}`), { code: NO_METHOD });
  }
}

/** stdin 读一行一条请求, 通知 (没有 id) 不回; stdin 关了就结束。 */
export async function mcp(p) {
  const send = (o) => process.stdout.write(`${JSON.stringify({ jsonrpc: RPC, ...o })}\n`);
  for await (const line of createInterface({ input: process.stdin })) {
    if (!line.trim()) continue;
    let m;
    try {
      m = JSON.parse(line);
    } catch {
      continue;
    }
    if (m.id === undefined) continue;
    try {
      send({ id: m.id, result: await answer(p, m) });
    } catch (e) {
      send({ id: m.id, error: { code: e.code ?? NO_METHOD, message: e.message } });
    }
  }
}
