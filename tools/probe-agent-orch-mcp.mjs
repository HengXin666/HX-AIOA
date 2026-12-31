// 跨 CLI 编排的 MCP 服务 (#192): 探针在 session/new 时作为 stdio MCP 服务挂给主 Agent, 由 Agent 进程拉起。
// 它只是转发: tools/list 与 tools/call 经本机 HTTP 交给探针 (probe-agent-orch.mjs), 工具列表与描述都由探针按当前实例生成。
// 环境变量: HX_ORCH_URL (探针编排端点), HX_ORCH_TOKEN (认出是哪个主会话)
import fs from "node:fs";
import http from "node:http";
import readline from "node:readline";
import { fileURLToPath } from "node:url";

export const ORCH_ENV_URL = "HX_ORCH_URL";
export const ORCH_ENV_TOKEN = "HX_ORCH_TOKEN";
export const ORCH_TOKEN_HEADER = "x-hx-orch";
export const ORCH_PATH = "/orch";
// ctl (#2419): 会话里的 hxaioa ctx listen 收到取消 / 续跑指令时交给探针 (cli/src/ctx-local.mjs ctlApply)
export const ORCH_OP = { tools: "tools", call: "call", info: "info", ctl: "ctl" };

const JSONRPC = "2.0";
const MCP_VERSION = "2025-06-18";
const SERVER_INFO = { name: "hx-orch", version: "1" };
// 比探针那边最长的等待 (wait_agent 最多 50 秒) 再宽一些
const HTTP_TIMEOUT_MS = 120_000;
const ERR_NOT_FOUND = -32601;
const ERR_INTERNAL = -32603;

function post(url, token, body) {
  return new Promise((resolve, reject) => {
    const data = Buffer.from(JSON.stringify(body));
    const req = http.request(url, { method: "POST", headers: { "content-type": "application/json", "content-length": data.length, [ORCH_TOKEN_HEADER]: token }, timeout: HTTP_TIMEOUT_MS }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => {
        try {
          const r = JSON.parse(Buffer.concat(chunks).toString("utf8"));
          if (r.ok) resolve(r.r);
          else reject(new Error(r.err || `探针返回 ${res.statusCode}`));
        } catch {
          reject(new Error(`探针返回 ${res.statusCode}`));
        }
      });
    });
    req.on("timeout", () => req.destroy(new Error("探针没有响应")));
    req.on("error", reject);
    req.end(data);
  });
}

function main() {
  const url = process.env[ORCH_ENV_URL];
  const token = process.env[ORCH_ENV_TOKEN] ?? "";
  const out = (m) => process.stdout.write(`${JSON.stringify({ jsonrpc: JSONRPC, ...m })}\n`);
  const fail = (id, code, message) => out({ id, error: { code, message } });

  async function onRequest(m) {
    switch (m.method) {
      case "initialize": {
        const info = await post(url, token, { op: ORCH_OP.info }).catch(() => ({}));
        return { protocolVersion: m.params?.protocolVersion ?? MCP_VERSION, capabilities: { tools: { listChanged: false } }, serverInfo: SERVER_INFO, ...(info.instructions ? { instructions: info.instructions } : {}) };
      }
      case "ping":
        return {};
      case "tools/list":
        return { tools: await post(url, token, { op: ORCH_OP.tools }) };
      case "tools/call": {
        // 工具自身的失败按 MCP 约定放在结果里 (isError), 让 Agent 看到原因自己调整
        try {
          const r = await post(url, token, { op: ORCH_OP.call, name: m.params?.name, args: m.params?.arguments ?? {} });
          return { content: [{ type: "text", text: JSON.stringify(r, null, 1) }], structuredContent: r };
        } catch (e) {
          return { content: [{ type: "text", text: `出错: ${e.message}` }], isError: true };
        }
      }
      default:
        throw Object.assign(new Error(`不支持: ${m.method}`), { code: ERR_NOT_FOUND });
    }
  }

  readline.createInterface({ input: process.stdin }).on("line", (line) => {
    let m;
    try {
      m = JSON.parse(line);
    } catch {
      return;
    }
    // 通知 (notifications/initialized 等) 不用回
    if (!m || m.id === undefined || m.id === null || typeof m.method !== "string") return;
    onRequest(m).then(
      (result) => out({ id: m.id, result }),
      (e) => fail(m.id, e.code ?? ERR_INTERNAL, e.message),
    );
  });
}

const isMain = () => {
  try {
    return !!process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
};

if (isMain()) {
  if (!process.env[ORCH_ENV_URL]) {
    console.error(`缺少 ${ORCH_ENV_URL}`);
    process.exit(2);
  }
  main();
}
