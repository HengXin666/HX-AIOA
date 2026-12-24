import { mcpToolNames } from "@hx-aioa/protocol";
import { CODE_FORBIDDEN, ERR_FORBIDDEN } from "../constants";
import type { ReqCtx } from "../core";
import { ApiFail, fail, json, readJson } from "../http";
import { sayPart } from "../prompts/book";
import { actionsFor, runAction } from "./api-actions";
import { extChannel } from "./ext";

// 最小的 MCP (Streamable HTTP, 只用 JSON 响应): initialize, tools/list, tools/call, ping; 工具由已启用插件清单的 actions 生成 (#1170), 内核不点名插件
const PROTOCOL = "2025-06-18";
const SERVER = { name: "hx-aioa", version: "2.0.0" };
type Rpc = { jsonrpc?: string; id?: string | number | null; method?: string; params?: Record<string, unknown> };

const ok = (id: Rpc["id"], result: unknown) => json({ jsonrpc: "2.0", id, result });
const err = (id: Rpc["id"], code: number, message: string) => json({ jsonrpc: "2.0", id, error: { code, message } });
const text = (t: string, isError = false) => ({ content: [{ type: "text", text: t }], ...(isError ? { isError } : {}) });
const textOf = (b: unknown): string => (typeof b === "string" ? b : b && typeof b === "object" && typeof (b as { text?: unknown }).text === "string" ? (b as { text: string }).text : JSON.stringify(b));

function tools(c: ReqCtx) {
  const list = actionsFor(c);
  const names = mcpToolNames(list);
  return list.map((a, i) => ({ name: names[i]!, a }));
}

async function call(c: ReqCtx, name: string, args: Record<string, unknown>) {
  const hit = tools(c).find((t) => t.name === name);
  if (!hit) return null;
  try {
    const r = await runAction(c, hit.a.plugin, hit.a.action, args);
    return text(textOf(r.body), r.status >= 400);
  } catch (e) {
    if (e instanceof ApiFail) return text(e.message, true);
    throw e;
  }
}

export async function mcp(c: ReqCtx): Promise<Response> {
  const rpc = (await readJson(c.req)) as Rpc | undefined;
  if (!extChannel(c)) return fail(403, ERR_FORBIDDEN, CODE_FORBIDDEN);
  if (!rpc || typeof rpc.method !== "string") return err(null, -32600, "不是 JSON-RPC 请求");
  // 通知没有 id, 不回内容
  if (rpc.id === undefined) return new Response(null, { status: 202 });
  switch (rpc.method) {
    case "initialize":
      return ok(rpc.id, { protocolVersion: String(rpc.params?.protocolVersion ?? PROTOCOL), capabilities: { tools: {} }, serverInfo: SERVER, instructions: sayPart(c.core.prompts, "todo-mcp", "instructions") });
    case "ping":
      return ok(rpc.id, {});
    case "tools/list":
      return ok(rpc.id, { tools: tools(c).map(({ name, a }) => ({ name, description: a.summary ?? a.title, inputSchema: a.input })) });
    case "tools/call": {
      const name = String(rpc.params?.name ?? "");
      const r = await call(c, name, (rpc.params?.arguments ?? {}) as Record<string, unknown>);
      return r ? ok(rpc.id, r) : err(rpc.id, -32602, `没有工具 ${name}`);
    }
    default:
      return err(rpc.id, -32601, `不支持 ${rpc.method}`);
  }
}
