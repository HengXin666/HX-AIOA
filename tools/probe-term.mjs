// 探针终端: 只有本机 AIOA_SHELL=1 启动时才会被加载。
// 用 python3 的 pty 开一个登录 shell, 字节经长连接原样中转; 最多 8 个会话。
// 跨平台 (#126): 有平台层时按它选后端, Windows 用 node-pty (ConPTY) + pwsh / powershell / cmd; 老安装没有平台层文件时照旧走 python3
// 断线不丢会话 (#126): 客户端或长连接断开只算脱离, 输出进 1MB 环形缓冲; 凭恢复凭证 term_attach 接回并按序号补发; 脱离超过保留时长才结束
// 凭证每次接回都换新, 只在内存; 同时认上一张, 防接回回包丢失后客户端再也接不回
import { spawn } from "node:child_process";
import { randomBytes, timingSafeEqual } from "node:crypto";
import os from "node:os";
import { Ring } from "./probe-term-ring.mjs";

const plat = await import("./probe-agent-platform.mjs").catch(() => null);
const nodePty = plat ? await plat.loadNodePty() : null;
const fsMod = await import("./probe-fs.mjs").catch(() => null);
// Docker 面板 (#206); 旧版远程更新漏下这个文件时只是没有 Docker 面板
const dkMod = await import("./probe-docker.mjs").catch(() => null);
let backend;
const pickBackend = () => (backend ??= plat ? plat.ptyBackend({ hasPython: !!plat.findExecutable("python3"), hasNodePty: !!nodePty }) : { kind: "python" });

const MAX_SESSIONS = 8;
const KEEP_MS = (Number(process.env.AIOA_TERM_KEEP_MIN) || 30) * 60_000;
const RING_BYTES = 1024 * 1024;
const ACK_WINDOW = 512 * 1024;
const CHUNK = 32 * 1024;
const CHECK_MS = 30_000;
const TERM_NAME = "xterm-256color";
const RESUME_BYTES = 24;
// Docker 页的会话 (#206, kind = "dk"): 不开 pty, 只给 dk_* 帧挂靠; 接回, 脱离, 保留时长与终端会话相同
const KIND_DK = "dk";
const NO_IO = { write() {}, resize() {}, kill() {}, pause() {}, resume() {} };

// fd 0 输入, fd 1 输出, fd 3 收 "列 行\n" 调整窗口大小
const PTY_PY = `
import os, pty, sys, select, struct, fcntl, termios, signal
def size(fd, c, r):
    fcntl.ioctl(fd, termios.TIOCSWINSZ, struct.pack("HHHH", r, c, 0, 0))
pid, fd = pty.fork()
if pid == 0:
    sh = os.environ.get("SHELL") or "/bin/sh"
    os.execvp(sh, [sh, "-l"])
size(fd, int(sys.argv[1]), int(sys.argv[2]))
buf = b""
out = sys.stdout.buffer
try:
    while True:
        try:
            r, _, _ = select.select([0, fd, 3], [], [])
        except InterruptedError:
            continue
        if fd in r:
            try:
                d = os.read(fd, 65536)
            except OSError:
                break
            if not d:
                break
            out.write(d); out.flush()
        if 0 in r:
            d = os.read(0, 65536)
            if not d:
                break
            os.write(fd, d)
        if 3 in r:
            d = os.read(3, 1024)
            if not d:
                break
            buf += d
            while b"\\n" in buf:
                line, buf = buf.split(b"\\n", 1)
                c, rw = line.split()
                size(fd, int(c), int(rw))
                os.kill(pid, signal.SIGWINCH)
finally:
    try:
        os.kill(pid, signal.SIGHUP)
    except OSError:
        pass
`;

const newResume = () => randomBytes(RESUME_BYTES).toString("base64url");
const sameToken = (a, b) => typeof a === "string" && typeof b === "string" && a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

// 两种后端统一成 { write, resize, kill, pause, resume, pid, shellPid }
function pythonPty(f, onData, onExit) {
  const child = spawn("python3", ["-c", PTY_PY, String(f.cols), String(f.rows)], {
    cwd: f.cwd ?? os.homedir(),
    env: { ...process.env, TERM: TERM_NAME, AIOA_TOKEN: "" },
    stdio: ["pipe", "pipe", "ignore", "pipe"],
  });
  child.stdout.on("data", onData);
  child.on("exit", () => onExit("shell 已退出"));
  child.on("error", (e) => onExit(`启动失败: ${e.message}`));
  return {
    write: (b) => child.stdin.write(b),
    resize: (c, r) => child.stdio[3].write(`${c} ${r}\n`),
    kill: () => child.kill("SIGHUP"),
    pause: () => child.stdout.pause(),
    resume: () => child.stdout.resume(),
    pid: child.pid,
    viaPython: true,
  };
}

function nodePtyTerm(f, onData, onExit) {
  const sh = plat.pickShell();
  const p = nodePty.spawn(sh.cmd, sh.args, { name: TERM_NAME, cols: f.cols, rows: f.rows, cwd: f.cwd ?? os.homedir(), env: plat.childEnv({ TERM: TERM_NAME }) });
  p.onData((d) => onData(Buffer.from(d, "utf8")));
  p.onExit(() => onExit("shell 已退出"));
  return { write: (b) => p.write(b.toString("utf8")), resize: (c, r) => p.resize(c, r), kill: () => p.kill(), pause: () => p.pause(), resume: () => p.resume(), pid: p.pid, viaPython: false };
}

// spawnPty 可注入 (单测用假的 pty); 默认按后端开真的
export function createTerminals(send, opts = {}) {
  const sessions = new Map();
  const spawnPty = opts.spawnPty ?? defaultSpawn;
  const keepMs = opts.keepMs ?? KEEP_MS;
  const now = opts.now ?? Date.now;
  // 工作台终端 (probe-agent-term) 不回 term_ack, 关掉流控; 普通会话也要等客户端回过一次 term_ack 才开 (旧安卓端不回)
  const flow = opts.flow !== false;
  const fs = fsMod ? fsMod.createFs({ send, cwdOf: (sid) => sessions.get(sid)?.io, live: (sid) => sessions.get(sid)?.attached === true }) : null;
  const dk = dkMod ? dkMod.createDocker({ send }) : null;

  function defaultSpawn(f, onData, onExit) {
    const be = pickBackend();
    if (!be.kind) throw new Error(be.why);
    return be.kind === "python" ? pythonPty(f, onData, onExit) : nodePtyTerm(f, onData, onExit);
  }

  function close(sid, reason, notify = true) {
    const s = sessions.get(sid);
    if (!s) return;
    sessions.delete(sid);
    fs?.dropSession(sid);
    dk?.dropSession(sid);
    s.io.kill();
    if (notify) send({ t: "term_close", sid, reason });
    console.log(`终端会话结束: ${sid} (${reason})`);
  }

  // 把缓冲里 [from, end) 发给客户端, 按块切, 每块带起始序号
  function flush(sid, s, from, data) {
    for (let i = 0; i < data.length; i += CHUNK) send({ t: "term", sid, seq: from + i, d: Buffer.from(data.subarray(i, i + CHUNK)).toString("base64") });
    s.sent = from + data.length;
  }

  function gate(s) {
    const over = flow && s.acks && s.attached && s.sent - s.acked > ACK_WINDOW;
    if (over && !s.paused) ((s.paused = true), s.io.pause());
    else if (!over && s.paused) ((s.paused = false), s.io.resume());
  }

  function open(f) {
    if (sessions.has(f.sid)) return send({ t: "term_close", sid: f.sid, reason: "会话已存在" });
    if (sessions.size >= MAX_SESSIONS) return send({ t: "term_close", sid: f.sid, reason: "会话已满" });
    const dkOnly = f.kind === KIND_DK;
    const s = {
      ring: new Ring(dkOnly ? 1 : RING_BYTES),
      resume: newResume(),
      attached: true,
      sent: 0,
      acked: 0,
      paused: false,
      acks: false,
      last: now(),
      io: null,
      kind: dkOnly ? KIND_DK : undefined,
    };
    const onData = (b) => {
      const from = s.ring.end;
      s.ring.push(b);
      if (!s.attached) return;
      flush(f.sid, s, from, b);
      gate(s);
    };
    try {
      s.io = dkOnly ? NO_IO : spawnPty(f, onData, (why) => close(f.sid, why));
    } catch (e) {
      return send({ t: "term_close", sid: f.sid, reason: `启动失败: ${e.message}` });
    }
    sessions.set(f.sid, s);
    send({ t: "term_ready", sid: f.sid, resume: s.resume, from: 0 });
    console.log(`${dkOnly ? "Docker 会话" : "终端会话"}开始: ${f.sid}`);
  }

  // 接回: 凭证对上就换一张新的, 从客户端已收到的序号补发 (超出缓冲就发全部缓冲并标 trunc)
  function attach(f) {
    const s = sessions.get(f.sid);
    // 也认上一张: 接回成功的 term_ready 可能在路上丢了, 客户端手里还是旧的; 用当前这张接回后旧的才作废
    if (!s || !(sameToken(f.resume, s.resume) || sameToken(f.resume, s.prev))) return send({ t: "term_close", sid: f.sid, reason: "会话已结束或凭证无效" });
    if (sameToken(f.resume, s.resume)) s.prev = s.resume;
    s.resume = newResume();
    s.attached = true;
    s.last = now();
    if (f.cols && f.rows) s.io.resize(f.cols, f.rows);
    const r = s.ring.since(f.from);
    send({ t: "term_ready", sid: f.sid, resume: s.resume, from: r.from, ...(r.trunc ? { trunc: true } : {}) });
    s.acked = r.from;
    flush(f.sid, s, r.from, r.data);
    gate(s);
  }

  function detach(sid) {
    const s = sessions.get(sid);
    if (!s || !s.attached) return;
    s.attached = false;
    s.last = now();
    gate(s);
    fs?.dropSession(sid);
    dk?.dropSession(sid);
  }

  // 只有既没有连接也没有输入超过保留时长才结束
  function sweep() {
    const t = now();
    for (const [sid, s] of sessions) if (!s.attached && t - s.last > keepMs) close(sid, `断开超过 ${Math.round(keepMs / 60_000)} 分钟, 会话已结束`);
  }
  const timer = setInterval(sweep, CHECK_MS);
  timer.unref?.();

  return {
    handle(f) {
      if (f.t === "term_open") return open(f);
      if (f.t === "term_attach") return attach(f);
      if (f.t?.startsWith("fs_")) {
        if (!sessions.get(f.sid)?.attached) return send({ t: "fs_res", sid: f.sid, id: f.id, err: "会话不存在" });
        if (sessions.get(f.sid).kind === KIND_DK) return send({ t: "fs_res", sid: f.sid, id: f.id, err: "Docker 会话不能操作文件" });
        return fs ? fs.handle(f) : send({ t: "fs_res", sid: f.sid, id: f.id, err: "探针缺少文件模块, 请更新探针" });
      }
      if (f.t?.startsWith("dk_")) {
        if (!sessions.get(f.sid)?.attached) return send({ t: "dk_res", sid: f.sid, id: f.id, err: "会话不存在" });
        return dk ? dk.handle(f) : send({ t: "dk_res", sid: f.sid, id: f.id, err: "探针缺少 Docker 模块, 请在主机页更新探针" });
      }
      const s = sessions.get(f.sid);
      if (!s) return f.t === "term_close" || f.t === "term_detach" ? undefined : send({ t: "term_close", sid: f.sid, reason: "会话不存在" });
      if (f.t === "term") {
        s.last = now();
        s.io.write(Buffer.from(f.d, "base64"));
      } else if (f.t === "term_resize") {
        s.io.resize(f.cols, f.rows);
      } else if (f.t === "term_ack") {
        s.acks = true;
        if (f.seq > s.acked && f.seq <= s.sent) s.acked = f.seq;
        gate(s);
      } else if (f.t === "term_detach") {
        detach(f.sid);
      } else if (f.t === "term_close") {
        close(f.sid, f.reason ?? "对端关闭", false);
      }
    },
    // 长连接断了: 全部转为脱离, 重连后客户端凭证接回
    detachAll() {
      for (const sid of sessions.keys()) detach(sid);
    },
    // 兼容旧调用名
    closeAll() {
      for (const sid of sessions.keys()) detach(sid);
    },
    sweep,
    stop() {
      clearInterval(timer);
      for (const sid of [...sessions.keys()]) close(sid, "探针退出", false);
    },
    sessions,
  };
}
