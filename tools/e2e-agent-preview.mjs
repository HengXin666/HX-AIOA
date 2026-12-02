// 预览转发 (对齐 t3code 预览面板): 起一个假开发服务器, 经探针直连端口的 /pv/<凭证>/ 与 cookie 转过去
// 用法: node tools/e2e-agent-preview.mjs   (不需要服务端与网络)
import http from "node:http";
import net from "node:net";
import { listenPorts, previewHx, previewSelf, previewTarget, proxyHttp, proxyUpgrade } from "./probe-agent-preview.mjs";
import { startServer } from "./probe-agent-ws.mjs";

let passed = 0;
const failures = [];
function check(name, ok, detail = "") {
  if (ok) passed += 1;
  else failures.push(name);
  console.log(`${ok ? "通过" : "失败"}: ${name}${ok || !detail ? "" : ` (${detail})`}`);
}

// 假开发服务器: 回路径与 Host, 带 X-Frame-Options; 升级请求回 101
const dev = http.createServer((req, res) => {
  res.writeHead(200, { "Content-Type": "text/plain", "X-Frame-Options": "DENY", "Set-Cookie": "app=1" });
  res.end(`dev:${req.url}:${req.headers.host}`);
});
dev.on("upgrade", (req, socket) => socket.end(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nX-Path: ${req.url}\r\n\r\n`));
await new Promise((r) => dev.listen(0, "127.0.0.1", r));
const devPort = dev.address().port;

const probe = await startServer({ host: "127.0.0.1", port: 0, routes: { "/hello": () => ({ ok: true }) }, onSocket: () => undefined, preview: { target: previewTarget, http: proxyHttp, upgrade: proxyUpgrade } });
const pPort = probe.address().port;
previewSelf(pPort);
const base = `http://127.0.0.1:${pPort}`;

if (process.platform === "linux") {
  const ports = await listenPorts();
  check("preview/ports 列出开发服务器端口, 不含探针自己", ports.includes(devPort) && !ports.includes(pPort), `dev=${devPort} self=${pPort} has=${ports.includes(devPort)} n=${ports.length}`);
}
const fails = (p) => p.then(() => "", (e) => e.message);
check("不能预览探针自己的端口", /端口不对/.test(await fails(previewHx("preview/open", { port: pPort }))));
const { token, path } = await previewHx("preview/open", { port: devPort });
check("preview/open 给 /pv/<凭证>/", path === `/pv/${token}/` && token.length >= 20);

const r1 = await fetch(`${base}${path}index.html?x=1`);
const body1 = await r1.text();
const cookies = r1.headers.getSetCookie();
check("经凭证转发: 路径去掉前缀, Host 改成 127.0.0.1", body1 === `dev:/index.html?x=1:127.0.0.1:${devPort}`, body1);
check("去掉 X-Frame-Options (可嵌进 iframe)", !r1.headers.get("x-frame-options"));
check("种预览 cookie, 应用自己的 cookie 保留", cookies.some((c) => c.startsWith(`hxpv=${token}`)) && cookies.includes("app=1"), JSON.stringify(cookies));
const ck = { cookie: `hxpv=${token}` };
const r2 = await fetch(`${base}/@vite/client`, { headers: ck });
check("带 cookie 的绝对路径也转 (vite /@vite/client)", (await r2.text()) === `dev:/@vite/client:127.0.0.1:${devPort}`);
const r3 = await fetch(`${base}/hello`, { headers: ck });
check("探针自己的路径优先 (/hello)", (await r3.json()).ok === true);
const r4 = await fetch(`${base}/assets/a.js`);
check("没有 cookie 不转", r4.status === 404);
const r5 = await fetch(`${base}/pv/bogus-token/x`);
check("凭证不对 403", r5.status === 403);

// websocket 升级 (热更新) 按 cookie 转
const up = await new Promise((resolve) => {
  const s = net.connect(pPort, "127.0.0.1", () => s.write(`GET /hmr?t=1 HTTP/1.1\r\nHost: x\r\nCookie: hxpv=${token}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n`));
  let buf = "";
  s.on("data", (d) => (buf += d));
  s.on("close", () => resolve(buf));
  setTimeout(() => (s.destroy(), resolve(buf)), 3000);
});
check("websocket 升级按 cookie 转到开发服务器", up.startsWith("HTTP/1.1 101") && up.includes("X-Path: /hmr?t=1"), JSON.stringify(up.slice(0, 80)));

dev.close();
probe.close();
console.log(`\n${passed} 项通过, ${failures.length} 项失败`);
process.exit(failures.length ? 1 : 0);
