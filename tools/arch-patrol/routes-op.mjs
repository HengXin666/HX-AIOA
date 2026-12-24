// 路由对照的 Agent 一项 (#1168 第 2 块, 设计 docs/design/agent-ops.md 第 4 节): Agent 专用路由 (外接令牌 /ctx/ 与群密钥 /chat-agent/) 里, 属于 ops-agent.ts 有 http 的 op 却不经 runOp 的条数
import { norm } from "./routes.mjs";

const OPS_FILE = "protocol/src/v1/ops-agent.ts";
const AGENT_ONLY = /^\/api\/v1\/(?:ctx|chat-agent)\//;
const ROW = /^\s*([a-z]+)\("([\w-]+)",/gm;
const HTTP = /^\s*([a-z]+)\("([\w-]+)",[^\n]*?\bhttp: "(GET|POST|PUT|PATCH|DELETE) ([^"?\s]+)/gm;
const RUN_OP = /\bexport function runOp\s*\(/;
const OP_CONST = /\bconst\s+([A-Z][A-Z0-9_]*)\s*=\s*"([a-z][\w-]*\.[\w.-]+)"/g;

/** ops-agent.ts 的每一行: id (分组.动作) 与它的 http (没有的不进 http 表)。 */
export function agentOps(src) {
  const ids = new Set([...src.matchAll(ROW)].map((m) => `${m[1]}.${m[2]}`));
  const http = [...src.matchAll(HTTP)].map((m) => ({ id: `${m[1]}.${m[2]}`, method: m[3], path: m[4] }));
  return { ids, http };
}

/** 路由条目那一行带的 op id: 字符串字面量, 或同文件 const X = "<id>" 的常量名。 */
export function opsOnLine(line, fileSrc) {
  const alias = new Map([...fileSrc.matchAll(OP_CONST)].map((m) => [m[1], m[2]]));
  const lits = [...line.matchAll(/"([a-z][\w-]*\.[\w.-]+)"/g)].map((m) => m[1]);
  const named = [...line.matchAll(/\b([A-Z][A-Z0-9_]*)\b/g)].map((m) => alias.get(m[1])).filter(Boolean);
  return [...lits, ...named];
}

export function agentRouteMetric(repo, routes) {
  const { ids, http } = agentOps(repo.has(OPS_FILE) ? repo.code(OPS_FILE) : "");
  const hasRunOp = repo.files("server/src/").some((f) => RUN_OP.test(repo.code(f)));
  const agent = routes.filter((r) => AGENT_ONLY.test(r.path) && http.some((o) => o.method === r.method && norm(o.path) === norm(r.path)));
  const via = (r) => {
    const src = repo.code(r.file);
    return hasRunOp && opsOnLine(src.split("\n")[r.line - 1] ?? "", src).some((id) => ids.has(id));
  };
  const bad = agent.filter((r) => !via(r));
  return {
    value: bad.length,
    how: "路径在 /api/v1/ctx/ 或 /api/v1/chat-agent/ 下, 方法与路径对得上 ops-agent.ts 某行 http 的路由里, 条目那一行没带 op id (字面量或同文件常量) 或仓里没有 runOp 的条数; 带 op id 的表由 runOp 分发 (ctx/route.ts handleCtx, viaOp), 单测 server/test/run-op.test.ts 核对",
    agentRoutes: agent.length,
    items: bad.map((r) => `${r.method} ${r.path} ${r.file}:${r.line}`),
  };
}
