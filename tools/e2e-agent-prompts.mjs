// 探针发给 Agent 的文字 (#313 P3): 没连 Hub 用自带的默认, 连上后用 Hub 给的生效正文 (附件降级, 交接头, 编排说明), Hub 不给时留着手上的
// 用法: node tools/e2e-agent-prompts.mjs   (假 Hub 是本机 HTTP 服务, 不需要真服务端)
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { createAgent } from "./probe-agent.mjs";
import { DIR_OUT, M } from "./probe-agent-const.mjs";
import { withHandoff } from "./probe-agent-handoff.mjs";
import { adaptPrompt } from "./probe-agent-media.mjs";
import { ORCH_TOKEN_HEADER } from "./probe-agent-orch-mcp.mjs";
import { PROBE_PROMPT_DEFAULTS } from "./probe-agent-prompts-default.mjs";

let passed = 0;
const failures = [];
function check(name, ok, detail = "") {
  if (ok) passed += 1;
  else failures.push(name);
  console.log(`${ok ? "通过" : "失败"}: ${name}${ok || !detail ? "" : ` (${detail})`}`);
}

const PROMPTS_PATH = "/api/v1/probe-prompts";
const TOKEN = "hxk_probe";
const PNG = Buffer.from("89504e470d0a1a0a", "hex").toString("base64");
const served = structuredClone(PROBE_PROMPT_DEFAULTS);
served["probe-attachments"].saved = "[服务端改过] {{kind}} {{name}} -> {{file}}";
served["probe-handoff"].switch = "[服务端交接] 从 {{from}} 接着做";
served["probe-orch"].instructions = "[服务端编排] 最多等 {{waitMax}} 秒";

const seen = [];
let down = false;
const hub = http.createServer((req, res) => {
  seen.push({ url: req.url, auth: req.headers.authorization });
  if (down || req.url !== PROMPTS_PATH) return res.writeHead(404).end();
  res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(served));
});
await new Promise((r) => hub.listen(0, "127.0.0.1", r));
const server = `http://127.0.0.1:${hub.address().port}`;

const home = fs.mkdtempSync(path.join(os.tmpdir(), "agp-home-"));
const sess = { id: "s1", core: { store: { home } }, info: { caps: {} } };
const image = () => adaptPrompt(sess, [{ type: "image", mimeType: "image/png", data: PNG, name: "截图.png" }])[0].text;
const handoff = () => {
  const e = { seq: 1, dir: DIR_OUT, m: { method: M.prompt, params: { prompt: [{ type: "text", text: "先看 README" }] } } };
  const s = { info: { handoff: { from: "Codex", seq: 9 } }, log: { size: 1, read: () => [{ e }] } };
  return withHandoff(s, [])[0].text;
};

check("没连 Hub: 附件降级用自带的中文默认", image().startsWith('[附带的图片 "截图.png" 已存到: '), image());
check("没连 Hub: 交接头用自带的默认", handoff().startsWith("[HX-AIOA 交接] 这段对话之前由 Codex 进行") && handoff().endsWith("[记录结束]"), handoff());

const agent = await createAgent({ send: () => {}, subject: "pc", listen: "127.0.0.1:0", home, hub: { server, token: TOKEN, ua: "e2e" } });
await agent.onConnect();
check("连上 Hub: 用探针的 key 取 GET /api/v1/probe-prompts", seen[0]?.url === PROMPTS_PATH && seen[0]?.auth === `Bearer ${TOKEN}`, JSON.stringify(seen));
const said = image();
check("附件降级换成 Hub 给的正文", /^\[服务端改过\] 图片 截图\.png -> .+\.png$/.test(said) && fs.existsSync(said.split(" -> ")[1]), said);
check("交接头换成 Hub 给的正文, 其余节照旧", handoff().startsWith("[服务端交接] 从 Codex 接着做\n下面是之前的对话记录") && handoff().includes("[用户]\n先看 README"), handoff());

const [mcp] = agent._ctx.orch.servers({ id: "p1", info: {} });
const env = Object.fromEntries(mcp.env.map((e) => [e.name, e.value]));
const orchInfo = async () => {
  const res = await fetch(env.HX_ORCH_URL, { method: "POST", headers: { "content-type": "application/json", [ORCH_TOKEN_HEADER]: env.HX_ORCH_TOKEN }, body: JSON.stringify({ op: "info" }) });
  return (await res.json()).r.instructions;
};
check("编排 MCP initialize 的说明换成 Hub 给的正文", (await orchInfo()) === "[服务端编排] 最多等 50 秒", await orchInfo());

down = true;
await agent.onConnect();
check("Hub 取不到 (404): 留着上次取到的", image().startsWith("[服务端改过] 图片") && (await orchInfo()).startsWith("[服务端编排]"), image());

agent.close();
hub.close();
fs.rmSync(home, { recursive: true, force: true });
console.log(`\n${passed} 项通过, ${failures.length} 项失败`);
process.exit(failures.length ? 1 : 0);
