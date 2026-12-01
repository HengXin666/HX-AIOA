// Docker 页 (#206): dk_* 帧挂在已接上的会话上 (终端会话或 kind = "dk" 的会话, 门槛与终端相同), 读本机 Docker Engine API (unix socket)。
// 只做查看 (容器, 端口, 挂载, 详情, compose 文件, 日志) 与启停 / 重启; 进入容器由页面开终端标签跑 docker exec -it。
import http from "node:http";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { composeFiles, composeOf, toInspect } from "./probe-docker-compose.mjs";

const API = "/v1.41";
const REQ_MS = 15_000;
const LOG_TAIL = 500;
// 每块原始字节, base64 后不超过 64 KB
const LOG_CHUNK = 32 * 1024;
const ACTIONS = new Set(["start", "stop", "restart"]);

// DOCKER_HOST=unix://... 优先, 再找系统的与 rootless 的 socket
export function socketPath(env = process.env) {
  const host = env.DOCKER_HOST;
  if (host?.startsWith("unix://")) return host.slice("unix://".length);
  const cands = ["/var/run/docker.sock", env.XDG_RUNTIME_DIR ? join(env.XDG_RUNTIME_DIR, "docker.sock") : null, "/run/user/" + (process.getuid?.() ?? "") + "/docker.sock"].filter(Boolean);
  return cands.find((p) => existsSync(p)) ?? cands[0];
}

function errText(e) {
  if (e?.code === "ENOENT") return "这台主机没有 Docker (找不到 docker.sock)";
  if (e?.code === "EACCES") return "没有权限访问 docker.sock: 把安装探针的用户加进 docker 组后重启探针";
  if (e?.code === "ECONNREFUSED") return "Docker 没在运行";
  return e?.message ?? String(e);
}

function call(sock, method, path) {
  return new Promise((ok, no) => {
    const req = http.request({ socketPath: sock, method, path: API + path, timeout: REQ_MS }, (res) => {
      const parts = [];
      res.on("data", (b) => parts.push(b));
      res.on("end", () => {
        const body = Buffer.concat(parts).toString("utf8");
        if (res.statusCode >= 400) {
          let msg = body;
          try {
            msg = JSON.parse(body).message ?? body;
          } catch {}
          return no(new Error(msg || `HTTP ${res.statusCode}`));
        }
        ok(body ? JSON.parse(body) : null);
      });
    });
    req.on("timeout", () => req.destroy(new Error("Docker 没有响应")));
    req.on("error", no);
    req.end();
  });
}

// Engine API 的容器列表 → 面板要的字段; IPv4 / IPv6 发布的同一个端口只留一条
export function toContainer(c) {
  const seen = new Set();
  const ports = [];
  for (const p of c.Ports ?? []) {
    const key = `${p.PrivatePort}/${p.Type}/${p.PublicPort ?? ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    ports.push({ priv: p.PrivatePort, type: p.Type ?? "tcp", ...(p.PublicPort ? { pub: p.PublicPort } : {}), ...(p.IP ? { ip: p.IP } : {}) });
  }
  const mounts = (c.Mounts ?? []).map((m) => ({ type: m.Type ?? "", src: m.Type === "volume" ? (m.Name ?? m.Source ?? "") : (m.Source ?? ""), dst: m.Destination ?? "", rw: m.RW !== false }));
  return {
    id: c.Id,
    name: (c.Names?.[0] ?? c.Id.slice(0, 12)).replace(/^\//, ""),
    image: c.Image ?? "",
    state: c.State ?? "",
    status: c.Status ?? "",
    created: c.Created ?? 0,
    ports,
    mounts,
    ...composeOf(c.Labels ?? {}),
    ...(c.Command ? { cmd: c.Command } : {}),
  };
}

// 非 TTY 容器的日志是多路复用的: 每帧 8 字节头 (流类型, 3 个 0, 4 字节大端长度); 跨块的半帧留到下一次
export function demuxer() {
  let buf = Buffer.alloc(0);
  return (chunk) => {
    buf = Buffer.concat([buf, chunk]);
    const out = [];
    while (buf.length >= 8) {
      const n = buf.readUInt32BE(4);
      if (buf.length < 8 + n) break;
      out.push(buf.subarray(8, 8 + n));
      buf = buf.subarray(8 + n);
    }
    return Buffer.concat(out);
  };
}

export function createDocker({ send, sock = socketPath() }) {
  // 正在跟随的日志: key = sid + id
  const logs = new Map();
  const key = (f) => `${f.sid}\u0000${f.id}`;
  const res = (f, body) => send({ t: "dk_res", sid: f.sid, id: f.id, ...body });

  async function list(f) {
    try {
      const all = await call(sock, "GET", "/containers/json?all=1");
      res(f, { available: true, containers: all.map(toContainer) });
    } catch (e) {
      res(f, { available: false, err: errText(e) });
    }
  }

  async function action(f) {
    if (!ACTIONS.has(f.action)) return res(f, { err: "不支持的操作" });
    try {
      await call(sock, "POST", `/containers/${encodeURIComponent(f.cid)}/${f.action}`);
      res(f, {});
    } catch (e) {
      res(f, { err: errText(e) });
    }
  }

  async function inspect(f) {
    try {
      res(f, { inspect: toInspect(await call(sock, "GET", `/containers/${encodeURIComponent(f.cid)}/json`)) });
    } catch (e) {
      res(f, { err: errText(e) });
    }
  }

  // 只按项目名查: 文件路径来自这个项目容器的标签, 页面给不了路径
  async function compose(f) {
    try {
      const all = await call(sock, "GET", "/containers/json?all=1");
      res(f, { files: await composeFiles(all, f.project) });
    } catch (e) {
      res(f, { err: errText(e) });
    }
  }

  async function follow(f) {
    let tty = false;
    try {
      tty = (await call(sock, "GET", `/containers/${encodeURIComponent(f.cid)}/json`))?.Config?.Tty === true;
    } catch (e) {
      return res(f, { err: errText(e) });
    }
    const tail = Number.isInteger(f.tail) ? f.tail : LOG_TAIL;
    const path = `${API}/containers/${encodeURIComponent(f.cid)}/logs?follow=1&stdout=1&stderr=1&tail=${tail}`;
    const pick = tty ? (b) => b : demuxer();
    const req = http.request({ socketPath: sock, method: "GET", path }, (r) => {
      if (r.statusCode >= 400) {
        res(f, { err: `HTTP ${r.statusCode}` });
        return r.resume();
      }
      res(f, {});
      r.on("data", (chunk) => {
        const b = pick(chunk);
        for (let i = 0; i < b.length; i += LOG_CHUNK) send({ t: "dk_log", sid: f.sid, id: f.id, d: b.subarray(i, i + LOG_CHUNK).toString("base64") });
      });
      r.on("end", () => logs.delete(key(f)) && send({ t: "dk_end", sid: f.sid, id: f.id, reason: "容器已停止" }));
    });
    req.on("error", (e) => logs.delete(key(f)) && send({ t: "dk_end", sid: f.sid, id: f.id, reason: errText(e) }));
    req.end();
    logs.set(key(f), req);
  }

  function cancel(f) {
    const req = logs.get(key(f));
    if (!req) return;
    logs.delete(key(f));
    req.destroy();
  }

  return {
    handle(f) {
      if (f.t === "dk_list") return void list(f);
      if (f.t === "dk_action") return void action(f);
      if (f.t === "dk_logs") return void follow(f);
      if (f.t === "dk_cancel") return cancel(f);
      if (f.t === "dk_inspect") return void inspect(f);
      if (f.t === "dk_compose") return void compose(f);
    },
    // 会话断开 / 结束: 停掉它跟随的日志
    dropSession(sid) {
      for (const [k, req] of logs) if (k.startsWith(`${sid}\u0000`)) (logs.delete(k), req.destroy());
    },
  };
}
