// 联调: 在本机起一个连真 Agent 的探针 (不连 Hub), 配合 web dev 的 ?agmock&agpair=<本脚本地址> 让浏览器直接配对
// 用法: node tools/dev-agent-real.mjs   (实例沿用本机探针的 instances.json, 数据放临时目录, 不动正在跑的探针)
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { createAgent } from "./probe-agent.mjs";
import { agentHome } from "./probe-agent-store.mjs";

const LISTEN = process.env.AIOA_AGENT_LISTEN || "127.0.0.1:7851";
const PAIR_PORT = Number(process.env.AIOA_DEV_PAIR_PORT || 7852);
const INSTANCES = "instances.json";
const home = process.env.AIOA_DEV_HOME || path.join(os.tmpdir(), "hx-aioa-dev-agent");

fs.mkdirSync(home, { recursive: true });
const real = path.join(agentHome(), INSTANCES);
if (!fs.existsSync(path.join(home, INSTANCES)) && fs.existsSync(real)) fs.copyFileSync(real, path.join(home, INSTANCES));

const waits = new Map();
const agent = await createAgent({
  send: (f) => f.t === "ag_paired" && waits.get(f.pid)?.(f),
  subject: os.hostname(),
  listen: LISTEN,
  home,
  shell: true,
});

const cors = (req) => ({ "Access-Control-Allow-Origin": req.headers.origin || "*", "Access-Control-Allow-Headers": "content-type", "Access-Control-Allow-Private-Network": "true", "Content-Type": "application/json" });
http
  .createServer((req, res) => {
    if (req.method === "OPTIONS") return res.writeHead(204, cors(req)).end();
    if (req.method !== "POST" || req.url !== "/pair") return res.writeHead(404, cors(req)).end("{}");
    let body = "";
    req.on("data", (d) => (body += d));
    req.on("end", () => {
      const pid = String(Date.now());
      waits.set(pid, (f) => res.writeHead(f.ok ? 200 : 400, cors(req)).end(JSON.stringify({ host: os.hostname(), pub: f.pub, routes: f.routes, err: f.err })));
      agent.handle({ t: "ag_pair", pid, device: JSON.parse(body || "{}") });
    });
  })
  .listen(PAIR_PORT, "127.0.0.1", () => console.log(`配对地址 http://127.0.0.1:${PAIR_PORT} (web dev: ?agmock&agpair=http://127.0.0.1:${PAIR_PORT})`));
