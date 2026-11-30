// 终端文件侧边栏 (#126): fs_* 帧, 挂在已接上的终端会话上 (门槛与终端相同), 以安装探针的用户权限操作文件。
// 传输分块 32KB, 收方每块回 fs_ack, 发方未确认不超过 8 块; 断线时关掉该会话的传输 (上传的 .hxpart 留着), 客户端带 off 重发续传
import { execFileSync, spawn } from "node:child_process";
import { readFileSync, readlinkSync } from "node:fs";
import { lstat, mkdir, open, readdir, rename, rm, stat, unlink } from "node:fs/promises";
import os from "node:os";
import { basename, dirname, isAbsolute, join, parse, resolve } from "node:path";

const CHUNK = 32 * 1024;
const WINDOW = 8;
const MAX_ENTRIES = 5000;
const PART = ".hxpart";
const LSOF_MS = 2000;
const ERRS = { ENOENT: "不存在", EACCES: "没有权限", EPERM: "没有权限", EEXIST: "已存在", ENOTEMPTY: "目录不为空", EISDIR: "是目录", ENOTDIR: "不是目录", EBUSY: "正被占用", ENOSPC: "磁盘已满" };
const errText = (e) => ERRS[e?.code] ?? e?.message ?? String(e);

// shell 的当前目录: Linux 读 /proc, macOS 用 lsof; python 后端的 shell 是 python 的子进程
export function shellCwd(io, platform = process.platform) {
  if (!io?.pid) return null;
  let pid = io.pid;
  try {
    if (platform === "linux") {
      if (io.viaPython) pid = Number(readFileSync(`/proc/${pid}/task/${pid}/children`, "utf8").trim().split(/\s+/)[0]) || pid;
      return readlinkSync(`/proc/${pid}/cwd`);
    }
    if (platform === "darwin") {
      if (io.viaPython) pid = Number(execFileSync("pgrep", ["-P", String(pid)], { encoding: "utf8", timeout: LSOF_MS }).split("\n")[0]) || pid;
      const out = execFileSync("lsof", ["-a", "-p", String(pid), "-d", "cwd", "-Fn"], { encoding: "utf8", timeout: LSOF_MS });
      const line = out.split("\n").find((l) => l.startsWith("n"));
      return line ? line.slice(1) : null;
    }
  } catch {
    // 取不到就退回 home
  }
  return null;
}

const partOf = (dest) => join(dirname(dest), `.${basename(dest)}${PART}`);
const isPart = (n) => n.startsWith(".") && n.endsWith(PART);

export function createFs({ send, cwdOf, live, home = os.homedir() }) {
  const jobs = new Map();
  const key = (f) => `${f.sid}\u0000${f.id}`;
  const res = (f, body) => send({ t: "fs_res", sid: f.sid, id: f.id, ...body });
  const fail = (f, e) => res(f, { err: typeof e === "string" ? e : errText(e) });

  function abs(sid, p) {
    if (!p) return shellCwd(cwdOf(sid)) ?? home;
    if (p === "~") return home;
    if (p.startsWith("~/")) return join(home, p.slice(2));
    return isAbsolute(p) ? resolve(p) : resolve(shellCwd(cwdOf(sid)) ?? home, p);
  }

  async function entryOf(dir, name) {
    try {
      const st = await lstat(join(dir, name));
      const link = st.isSymbolicLink();
      let isDir = st.isDirectory();
      if (link) isDir = await stat(join(dir, name)).then((s) => s.isDirectory(), () => false);
      return { n: name, s: st.size, m: Math.round(st.mtimeMs), ...(isDir ? { d: true } : {}), ...(link ? { l: true } : {}) };
    } catch {
      return { n: name, s: 0, m: 0 };
    }
  }

  async function list(f) {
    const p = abs(f.sid, f.path);
    const names = (await readdir(p)).filter((n) => !isPart(n));
    const more = names.length > MAX_ENTRIES;
    const entries = await Promise.all(names.slice(0, MAX_ENTRIES).map((n) => entryOf(p, n)));
    entries.sort((a, b) => (a.d === b.d ? a.n.localeCompare(b.n) : a.d ? -1 : 1));
    res(f, { path: p, home, entries, ...(more ? { more: true } : {}) });
  }

  async function statOne(f) {
    const p = abs(f.sid, f.path);
    const e = await entryOf(dirname(p), basename(p));
    if (!e.m) return fail(f, "不存在");
    res(f, { path: p, stat: { s: e.s, m: e.m, ...(e.d ? { d: true } : {}), ...(e.l ? { l: true } : {}) } });
  }

  // 下载: 文件可从 off 续传; 目录打包成 tar.gz 流
  async function read(f) {
    const p = abs(f.sid, f.path);
    const st = await stat(p);
    if (st.isDirectory() && !f.tar) return fail(f, "是目录, 请用打包下载");
    if (f.tar) return readTar(f, p);
    const fh = await open(p, "r");
    const off = Math.min(f.off ?? 0, st.size);
    const t = { kind: "file", f, fh, size: st.size, off, acked: off, busy: false };
    jobs.set(key(f), t);
    res(f, { path: p, name: basename(p), size: st.size, off });
    void pump(t);
  }

  async function pump(t) {
    if (t.busy || t.dead) return;
    t.busy = true;
    try {
      while (!t.dead && live(t.f.sid) && t.off < t.size && t.off - t.acked < CHUNK * WINDOW) {
        const buf = Buffer.alloc(Math.min(CHUNK, t.size - t.off));
        const { bytesRead } = await t.fh.read(buf, 0, buf.length, t.off);
        if (!bytesRead) {
          t.size = t.off;
          break;
        }
        send({ t: "fs_data", sid: t.f.sid, id: t.f.id, off: t.off, d: buf.subarray(0, bytesRead).toString("base64") });
        t.off += bytesRead;
      }
    } catch (e) {
      return abort(t, errText(e));
    } finally {
      t.busy = false;
    }
    if (!t.dead && t.off >= t.size && t.acked >= t.size) finish(t, { size: t.size });
  }

  function readTar(f, p) {
    const child = spawn("tar", ["czf", "-", "-C", dirname(p), basename(p)], { stdio: ["ignore", "pipe", "ignore"] });
    const t = { kind: "tar", f, child, off: 0, acked: 0, ended: false };
    jobs.set(key(f), t);
    res(f, { path: p, name: `${basename(p) || "root"}.tar.gz`, size: -1, off: 0 });
    child.stdout.on("data", (b) => {
      for (let i = 0; i < b.length; i += CHUNK) {
        send({ t: "fs_data", sid: f.sid, id: f.id, off: t.off, d: b.subarray(i, i + CHUNK).toString("base64") });
        t.off += Math.min(CHUNK, b.length - i);
      }
      if (t.off - t.acked >= CHUNK * WINDOW) child.stdout.pause();
    });
    child.on("error", (e) => abort(t, `打包失败: ${e.message}`));
    child.on("close", (code) => {
      t.ended = true;
      if (t.dead) return;
      if (code !== 0) return abort(t, `打包失败 (tar 退出码 ${code})`);
      if (t.acked >= t.off) finish(t, { size: t.off });
    });
  }

  function onAck(t, off) {
    if (off > t.acked) t.acked = Math.min(off, t.off);
    if (t.kind === "file") return void pump(t);
    if (t.kind === "tar") {
      if (t.ended && t.acked >= t.off) return finish(t, { size: t.off });
      if (t.off - t.acked < CHUNK * WINDOW) t.child.stdout.resume();
    }
  }

  // 上传: 写到 .<名字>.hxpart, fs_done 后改名; 不带 fresh 时从已有的 .hxpart 末尾续传
  async function write(f) {
    const dest = abs(f.sid, f.path);
    const part = partOf(dest);
    let off = 0;
    if (!f.fresh) off = await stat(part).then((s) => (s.size <= f.size ? s.size : 0), () => 0);
    const fh = await open(part, off ? "r+" : "w");
    const t = { kind: "up", f, fh, dest, part, size: f.size, off, q: Promise.resolve() };
    jobs.set(key(f), t);
    res(f, { path: dest, off });
  }

  function onData(t, f) {
    t.q = t.q.then(async () => {
      if (t.dead) return;
      if (f.off < t.off) return void send({ t: "fs_ack", sid: f.sid, id: f.id, off: t.off });
      if (f.off > t.off) return abort(t, "数据有缺口, 请重试");
      const buf = Buffer.from(f.d, "base64");
      if (t.off + buf.length > t.size) return abort(t, "超出声明的大小");
      await t.fh.write(buf, 0, buf.length, t.off);
      t.off += buf.length;
      send({ t: "fs_ack", sid: f.sid, id: f.id, off: t.off });
    }).catch((e) => abort(t, errText(e)));
  }

  function onDone(t, f) {
    t.q = t.q.then(async () => {
      if (t.dead) return;
      if (t.off !== t.size) return abort(t, `大小不符: 收到 ${t.off} / ${t.size}`);
      jobs.delete(key(f));
      t.dead = true;
      await t.fh.close();
      await rename(t.part, t.dest);
      res(f, { path: t.dest, size: t.size });
    }).catch((e) => fail(f, e));
  }

  function finish(t, body) {
    if (t.dead) return;
    t.dead = true;
    jobs.delete(key(t.f));
    void t.fh?.close().catch(() => undefined);
    send({ t: "fs_done", sid: t.f.sid, id: t.f.id, ...body });
  }

  // 出错或取消: 关掉文件 / 杀 tar; 用户取消的上传删掉 .hxpart, 出错的留着以便续传
  function abort(t, why, drop = false, notify = true) {
    if (t.dead) return;
    t.dead = true;
    jobs.delete(key(t.f));
    void t.fh?.close().catch(() => undefined);
    t.child?.kill();
    if (drop && t.part) void unlink(t.part).catch(() => undefined);
    if (notify) send({ t: "fs_cancel", sid: t.f.sid, id: t.f.id, reason: why });
  }

  function guardRm(p) {
    if (p === parse(p).root || resolve(p) === resolve(home)) throw new Error("不能删除根目录或 home");
  }

  const ops = {
    fs_list: list,
    fs_stat: statOne,
    fs_read: read,
    fs_write: write,
    fs_mkdir: async (f) => {
      const p = abs(f.sid, f.path);
      await mkdir(p);
      res(f, { path: p });
    },
    fs_rename: async (f) => {
      const p = abs(f.sid, f.path);
      const to = abs(f.sid, f.to);
      if (await lstat(to).then(() => true, () => false)) return fail(f, "目标已存在");
      await rename(p, to);
      res(f, { path: to });
    },
    fs_rm: async (f) => {
      const p = abs(f.sid, f.path);
      guardRm(p);
      await rm(p, { recursive: true });
      res(f, { path: p });
    },
  };

  return {
    handle(f) {
      const op = ops[f.t];
      if (op) return void op(f).catch((e) => fail(f, e));
      const t = jobs.get(key(f));
      if (!t) return f.t === "fs_cancel" ? undefined : send({ t: "fs_cancel", sid: f.sid, id: f.id, reason: "传输不存在" });
      if (f.t === "fs_ack" && t.kind !== "up") onAck(t, f.off);
      else if (f.t === "fs_data" && t.kind === "up") onData(t, f);
      else if (f.t === "fs_done" && t.kind === "up") onDone(t, f);
      else if (f.t === "fs_cancel") abort(t, f.reason ?? "已取消", true, false);
    },
    // 会话脱离或结束: 该会话的传输全停 (客户端接回后续传)
    dropSession(sid) {
      for (const t of [...jobs.values()]) if (t.f.sid === sid) abort(t, "连接断开", false, false);
    },
    jobs,
  };
}
