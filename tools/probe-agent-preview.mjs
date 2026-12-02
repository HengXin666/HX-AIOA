// 预览 (照 t3code 的预览面板): 把主机 127.0.0.1 上的开发服务器经探针直连端口转给网页 iframe
//   hx preview/ports: 主机上在监听的 TCP 端口; hx preview/open {port}: 发一张凭证, 网页开 /pv/<凭证>/
//   第一次经 /pv/<凭证>/ 进来时种 cookie, 之后应用用绝对路径 (/assets/x.js, vite 的 /@vite/client, HMR 的 websocket) 也按 cookie 转
import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";

const PREFIX = "/pv/";
const COOKIE = "hxpv";
const TOKEN_TTL_MS = 12 * 3600_000;
const TOKEN_MAX = 32;
const LISTEN = "0A";
const PORT_MIN = 1024;
const PORT_MAX = 65535;
const LIST_MAX = 2000;
// 常见开发端口段排前面 (3000 ~ 9999), 其余按大小
const DEV_LO = 3000;
const DEV_HI = 9999;
const devFirst = (p) => (p >= DEV_LO && p <= DEV_HI ? 0 : 1);
const CMD_MS = 5000;
const LOOP = "127.0.0.1";
// 拦 iframe 的响应头去掉 (只在经凭证转发时)
const DROP_RES = ["x-frame-options", "content-security-policy", "content-security-policy-report-only"];

const tokens = new Map();
// 探针自己的直连端口 (不列, 不转)
let self = 0;
export const previewSelf = (port) => void (self = port);

function live(t) {
  const v = tokens.get(t);
  if (!v) return null;
  if (v.exp < Date.now()) {
    tokens.delete(t);
    return null;
  }
  return v;
}

const okPort = (n) => Number.isInteger(n) && n >= 1 && n <= PORT_MAX;

// Linux: /proc/net/tcp{,6} 里状态 0A (LISTEN) 的本地端口
function procPorts() {
  const out = new Set();
  const uid = process.getuid?.();
  for (const f of ["/proc/net/tcp", "/proc/net/tcp6"]) {
    let text = "";
    try {
      text = fs.readFileSync(f, "utf8");
    } catch {
      continue;
    }
    for (const line of text.split("\n").slice(1)) {
      const c = line.trim().split(/\s+/);
      // 只列探针同一用户起的 (系统服务不是开发服务器)
      if (c[3] === LISTEN && (uid === undefined || Number(c[7]) === uid)) out.add(parseInt(c[1].split(":").pop(), 16));
    }
  }
  return [...out];
}

const run = (cmd, args) => new Promise((resolve) => execFile(cmd, args, { timeout: CMD_MS, encoding: "utf8", windowsHide: true }, (err, out) => resolve(err ? "" : out)));

// macOS: lsof; Windows: netstat
async function otherPorts() {
  if (process.platform === "win32") {
    const out = await run("netstat", ["-ano", "-p", "tcp"]);
    return [...out.matchAll(/^\s*TCP\s+\S+:(\d+)\s+\S+\s+LISTENING/gim)].map((m) => Number(m[1]));
  }
  const out = await run("lsof", ["-iTCP", "-sTCP:LISTEN", "-nP"]);
  return [...out.matchAll(/:(\d+) \(LISTEN\)/g)].map((m) => Number(m[1]));
}

/** 在监听的端口 (≥1024, 不含探针自己), 从小到大 */
export async function listenPorts() {
  const raw = fs.existsSync("/proc/net/tcp") ? procPorts() : await otherPorts();
  return [...new Set(raw)].filter((p) => p >= PORT_MIN && p !== self).sort((a, b) => devFirst(a) - devFirst(b) || a - b).slice(0, LIST_MAX);
}

/** hx preview/*: ports, open */
export async function previewHx(m, p) {
  if (m === "preview/ports") return { ports: await listenPorts() };
  if (m !== "preview/open") throw new Error(`未知方法: ${m}`);
  const port = Number(p.port);
  if (!okPort(port) || port === self) throw new Error("端口不对");
  if (tokens.size >= TOKEN_MAX) tokens.delete(tokens.keys().next().value);
  const token = randomBytes(18).toString("base64url");
  tokens.set(token, { port, exp: Date.now() + TOKEN_TTL_MS });
  return { token, path: `${PREFIX}${token}/` };
}

function cookieToken(req) {
  const m = new RegExp(`(?:^|;\\s*)${COOKIE}=([\\w-]+)`).exec(String(req.headers.cookie ?? ""));
  return m?.[1] ?? "";
}

/** 这个请求要不要转发: /pv/<凭证>/... 或者 (不是探针自己的路径且) 带预览 cookie */
export function previewTarget(req, own) {
  const url = new URL(req.url, "http://x");
  if (url.pathname.startsWith(PREFIX)) {
    const [token, ...rest] = url.pathname.slice(PREFIX.length).split("/");
    const v = live(token);
    return v ? { port: v.port, token, path: `/${rest.join("/")}${url.search}`, first: true } : { denied: true };
  }
  if (own(url.pathname)) return null;
  const token = cookieToken(req);
  const v = token && live(token);
  return v ? { port: v.port, token, path: req.url, first: false } : null;
}

function fwdHeaders(req, port) {
  const h = { ...req.headers, host: `${LOOP}:${port}` };
  delete h["accept-encoding"];
  return h;
}

/** 转发普通请求 */
export function proxyHttp(req, res, t) {
  if (t.denied) {
    res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
    return res.end("预览凭证无效或已过期, 回到工作台重新打开预览");
  }
  const up = http.request({ host: LOOP, port: t.port, method: req.method, path: t.path, headers: fwdHeaders(req, t.port) }, (r) => {
    const h = { ...r.headers };
    for (const k of DROP_RES) delete h[k];
    if (t.first) h["set-cookie"] = [...[].concat(h["set-cookie"] ?? []), `${COOKIE}=${t.token}; Path=/; HttpOnly; SameSite=Lax`];
    res.writeHead(r.statusCode ?? 502, h);
    r.pipe(res);
  });
  up.on("error", (e) => {
    if (res.headersSent) return res.destroy();
    res.writeHead(502, { "Content-Type": "text/plain; charset=utf-8" });
    res.end(`连不上主机 127.0.0.1:${t.port} (${e.code ?? e.message}); 开发服务器起来了吗?`);
  });
  req.pipe(up);
}

/** 转发 websocket 升级 (开发服务器的热更新) */
export function proxyUpgrade(req, socket, head, t) {
  if (t.denied) return socket.end("HTTP/1.1 403 Forbidden\r\n\r\n");
  const up = net.connect(t.port, LOOP, () => {
    const h = fwdHeaders(req, t.port);
    const lines = [`${req.method} ${t.path} HTTP/1.1`, ...Object.entries(h).flatMap(([k, v]) => [].concat(v).map((x) => `${k}: ${x}`))];
    up.write(`${lines.join("\r\n")}\r\n\r\n`);
    if (head?.length) up.write(head);
    up.pipe(socket);
    socket.pipe(up);
  });
  up.on("error", () => socket.destroy());
  socket.on("error", () => up.destroy());
}
