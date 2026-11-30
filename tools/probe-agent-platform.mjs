// 探针的平台层 (对齐 t3code packages/shared/src/shell.ts, windowsSystem.ts, AcpSessionRuntime 的进程树清理):
// 进程怎么起 (Windows .cmd / .bat / .ps1 包装), 进程树怎么杀 (taskkill /T), PATH 怎么补, 终端用哪个 shell, 路径怎么比。
// 纯函数都收一个 ctx ({ platform, env, home, exists, isExec }), 不给就用本机; 单测按 platform 分支模拟 (e2e-agent-platform.mjs)
import { execFileSync, spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const WIN = "win32";
export const MAC = "darwin";
const SIGKILL = "SIGKILL";
const SIGTERM = "SIGTERM";
const UTF8 = "utf8";
const PATH_KEY = "PATH";
const WIN_DELIM = ";";
const POSIX_DELIM = ":";
const ENV_TIMEOUT_MS = 5000;
const TASKKILL_TIMEOUT_MS = 5000;
const WIN_EXTS = [".COM", ".EXE", ".BAT", ".CMD"];
const SHIM_EXTS = new Set([".cmd", ".bat"]);
const PS1 = ".ps1";
// 起始 / 结束标记: 登录 shell 的 rc 可能往 stdout 打欢迎语, 只取标记之间的值 (t3code envCaptureStart / End)
const MARK_START = "__AIOA_PATH_START__";
const MARK_END = "__AIOA_PATH_END__";
// cmd.exe 元字符要加 ^ 转义 (t3code escapeWindowsShellArg)
const WIN_META = /([()\][%!^"`<>&|;, *?])/g;
// PowerShell 默认按控制台代码页解码, 中文会乱码 (t3code POWERSHELL_UTF8_SETUP)
export const PS_UTF8 = "[Console]::OutputEncoding = $OutputEncoding = [System.Text.UTF8Encoding]::new()";
const PS_FLAGS = ["-NoLogo", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass"];

// 用户级安装目录: systemd / launchd / 计划任务起的探针 PATH 很短, 装在这里的 Agent CLI 也要找得到
const POSIX_USER_BINS = [".local/bin", ".bun/bin", ".cargo/bin", ".npm-global/bin", ".deno/bin", ".volta/bin", "go/bin"];
// macOS: Homebrew (Apple 芯片 / Intel) 与 MacPorts; launchd 给的 PATH 只有 /usr/bin:/bin:/usr/sbin:/sbin
const MAC_SYSTEM_BINS = ["/opt/homebrew/bin", "/usr/local/bin", "/opt/local/bin"];

export function hostCtx(over = {}) {
  return { platform: process.platform, env: process.env, home: os.homedir(), exists: fileExists, isExec: canExec, ...over };
}

function fileExists(f) {
  try {
    return fs.statSync(f).isFile();
  } catch {
    return false;
  }
}

function canExec(f) {
  try {
    fs.accessSync(f, fs.constants.X_OK);
    return fs.statSync(f).isFile();
  } catch {
    return false;
  }
}

export const isWin = (ctx = hostCtx()) => ctx.platform === WIN;
export const pathApi = (ctx = hostCtx()) => (isWin(ctx) ? path.win32 : path.posix);
export const pathDelimiter = (ctx = hostCtx()) => (isWin(ctx) ? WIN_DELIM : POSIX_DELIM);

// Windows 环境变量不分大小写, 子进程环境里可能是 Path; 读写都按同一个键
export function pathKey(env) {
  return Object.keys(env).find((k) => k.toUpperCase() === PATH_KEY) ?? PATH_KEY;
}
export function readPath(env) {
  return env[pathKey(env)] ?? "";
}
export function setPath(env, value, ctx = hostCtx()) {
  if (isWin(ctx)) for (const k of Object.keys(env)) if (k.toUpperCase() === PATH_KEY) delete env[k];
  env[isWin(ctx) ? PATH_KEY : pathKey(env)] = value;
  return env;
}

// 合并多段 PATH, 先出现的优先; Windows 去引号去空白, 不分大小写去重; POSIX 原样 (空格和引号是目录名的一部分)
export function mergePath(values, ctx = hostCtx()) {
  const win = isWin(ctx);
  const seen = new Set();
  const out = [];
  for (const v of values) {
    for (const raw of String(v ?? "").split(pathDelimiter(ctx))) {
      const e = win ? raw.trim().replace(/"/g, "") : raw;
      if (!e) continue;
      const key = win ? e.toLowerCase() : e;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(e);
    }
  }
  return out.join(pathDelimiter(ctx));
}

export function pathExts(env) {
  const raw = Object.entries(env).find(([k, v]) => k.toUpperCase() === "PATHEXT" && v)?.[1];
  const list = String(raw ?? "").split(WIN_DELIM).map((e) => e.trim()).filter(Boolean).map((e) => (e.startsWith(".") ? e : `.${e}`).toUpperCase());
  return list.length ? [...new Set(list)] : WIN_EXTS;
}

/** 本平台常见的用户级 CLI 目录 (t3code resolveKnownWindowsCliDirs / launchd PATH 补全) */
export function userBins(ctx = hostCtx()) {
  const p = pathApi(ctx);
  if (!isWin(ctx)) return [...POSIX_USER_BINS.map((d) => p.join(ctx.home, d)), ...(ctx.platform === MAC ? MAC_SYSTEM_BINS : [])];
  const { APPDATA, LOCALAPPDATA, USERPROFILE } = ctx.env;
  const prof = USERPROFILE || ctx.home;
  return [
    ...(APPDATA ? [p.join(APPDATA, "npm")] : []),
    ...(LOCALAPPDATA ? [p.join(LOCALAPPDATA, "Programs", "nodejs"), p.join(LOCALAPPDATA, "Volta", "bin"), p.join(LOCALAPPDATA, "pnpm")] : []),
    ...(prof ? [p.join(prof, ".local", "bin"), p.join(prof, ".bun", "bin"), p.join(prof, "scoop", "shims"), p.join(prof, ".cargo", "bin")] : []),
  ];
}

/** Windows 系统工具一律用绝对路径, 不受 PATH 与工作目录影响 (t3code windowsSystem32Path) */
export function system32(env, exe) {
  const root = env.SystemRoot || env.SYSTEMROOT || env.windir || "C:\\Windows";
  return `${root}\\System32\\${exe}`;
}
export const windowsPowerShell = (env) => system32(env, "WindowsPowerShell\\v1.0\\powershell.exe");

// 登录 shell 的 PATH 怎么取: POSIX 用 $SHELL -ilc 打印 (带标记), Windows 读注册表里 Machine + User 的 PATH (服务启动后才改的也能拿到)
export function shellPathProbe(ctx = hostCtx()) {
  if (isWin(ctx)) {
    const cmd = `Write-Output '${MARK_START}'; (@([Environment]::GetEnvironmentVariable('PATH','Machine'),[Environment]::GetEnvironmentVariable('PATH','User')) | Where-Object { $_ }) -join ';'; Write-Output '${MARK_END}'`;
    return ["pwsh.exe", windowsPowerShell(ctx.env)].map((c) => ({ cmd: c, args: [...PS_FLAGS, "-Command", cmd] }));
  }
  const shells = [ctx.env.SHELL, ctx.platform === MAC ? "/bin/zsh" : "/bin/bash", "/bin/sh"].filter(Boolean);
  const script = `printf '\\n%s\\n%s\\n%s\\n' '${MARK_START}' "$PATH" '${MARK_END}'`;
  return [...new Set(shells)].map((sh) => ({ cmd: sh, args: ["-ilc", script] }));
}

/** 从探测输出里取标记之间的值; rc 打的杂讯在标记外, 忽略 */
export function extractMarked(out) {
  const s = String(out ?? "").replace(/\r\n/g, "\n");
  const a = s.lastIndexOf(`${MARK_START}\n`);
  if (a < 0) return "";
  const rest = s.slice(a + MARK_START.length + 1);
  const b = rest.indexOf(`\n${MARK_END}`);
  return (b < 0 ? rest : rest.slice(0, b)).trim();
}

let shellPathCache;
/** 登录 shell / 注册表里的 PATH, 只探一次; 都失败就空串。macOS 再试 launchctl getenv PATH (t3code readPathFromLaunchctl) */
export function loginShellPath(ctx = hostCtx()) {
  if (shellPathCache !== undefined) return shellPathCache;
  shellPathCache = "";
  for (const { cmd, args } of shellPathProbe(ctx)) {
    try {
      const out = execFileSync(cmd, args, { encoding: UTF8, timeout: ENV_TIMEOUT_MS, stdio: ["ignore", "pipe", "ignore"], windowsHide: true });
      shellPathCache = extractMarked(out);
      if (shellPathCache) return shellPathCache;
    } catch {}
  }
  if (ctx.platform === MAC) {
    try {
      shellPathCache = execFileSync("/bin/launchctl", ["getenv", PATH_KEY], { encoding: UTF8, timeout: ENV_TIMEOUT_MS }).trim();
    } catch {}
  }
  return shellPathCache;
}

/** 子进程 PATH: 命令自己的目录, 当前 PATH, 登录 shell 的 PATH, 用户级目录 */
export function fullPath(cur, cmd, ctx = hostCtx(), shellPath = loginShellPath(ctx)) {
  const p = pathApi(ctx);
  const own = cmd && p.isAbsolute(cmd) ? [p.dirname(cmd)] : [];
  return mergePath([...own, cur, shellPath, ...userBins(ctx)], ctx);
}

/** 子进程环境: 去掉探针自己的凭据, PATH 补全 (Windows 只留一个 PATH 键) */
export function childEnv(extra, cmd, ctx = hostCtx()) {
  const env = { ...ctx.env, ...(extra ?? {}) };
  delete env.AIOA_TOKEN;
  return setPath(env, fullPath(readPath(env), cmd, ctx), ctx);
}

const explicitPath = (cmd, ctx) => cmd.includes("/") || (isWin(ctx) && cmd.includes("\\"));

// Windows: 没带扩展名的按 PATHEXT 逐个试; 带了可执行扩展名的原样试 (t3code resolveCommandCandidates)
export function commandCandidates(cmd, ctx = hostCtx()) {
  if (!isWin(ctx)) return [cmd];
  const exts = pathExts(ctx.env);
  const ext = path.win32.extname(cmd).toUpperCase();
  if (ext && (exts.includes(ext) || ext === PS1.toUpperCase())) return [cmd];
  return exts.map((e) => `${cmd}${e.toLowerCase()}`);
}

/** 在 PATH (或给定的目录列表) 里找命令, 返回绝对路径; 找不到 undefined。Windows 按扩展名判可执行, POSIX 要 x 权限 */
export function findExecutable(cmd, ctx = hostCtx(), dirs) {
  if (!cmd) return undefined;
  const p = pathApi(ctx);
  const ok = (f) => (isWin(ctx) ? ctx.exists(f) : ctx.isExec(f));
  const names = commandCandidates(cmd, ctx);
  if (explicitPath(cmd, ctx) || p.isAbsolute(cmd)) return names.find(ok);
  const list = dirs ?? readPath(ctx.env).split(pathDelimiter(ctx));
  for (const raw of list) {
    const dir = isWin(ctx) ? String(raw).trim().replace(/^"+|"+$/g, "") : raw;
    if (!dir) continue;
    for (const n of names) {
      const f = p.join(dir, n);
      if (ok(f)) return f;
    }
  }
  return undefined;
}

export function escapeWinArg(arg) {
  let s = String(arg).replace(/(\\*)"/g, '$1$1\\"');
  s = s.replace(/(\\*)$/, "$1$1");
  return `"${s}"`.replace(WIN_META, "^$1");
}

/**
 * 起进程前把命令解析成能直接 spawn 的形式 (t3code resolveSpawnCommand):
 * POSIX 原样; Windows 先按 PATH + PATHEXT 找到真实文件, .cmd / .bat (npm, npx 的包装) 要经 cmd.exe,
 * 整条命令逐个转义后 shell: true (不另传 args, 免 DEP0190); .ps1 交给 PowerShell -File
 */
export function resolveSpawn(cmd, args = [], ctx = hostCtx()) {
  if (!isWin(ctx)) return { command: cmd, args: [...args], shell: false };
  const found = findExecutable(cmd, ctx) ?? cmd;
  const ext = path.win32.extname(found).toLowerCase();
  if (SHIM_EXTS.has(ext)) return { command: [found, ...args].map(escapeWinArg).join(" "), args: [], shell: true };
  if (ext === PS1) return { command: windowsPowerShell(ctx.env), args: [...PS_FLAGS, "-File", found, ...args], shell: false };
  return { command: found, args: [...args], shell: false };
}

/**
 * spawn 包装: 解析命令 (shell: true 时原样交给系统 shell), group=true 时 POSIX 开独立进程组 (好整组杀); Windows 不 detached
 * (detached 会给子进程单开控制台, 经 .cmd 包装的 stdio 管道会断; 清理靠 taskkill /T, 同 t3code AcpSessionRuntime)
 */
export function spawnProc(cmd, args, opts = {}, ctx = hostCtx()) {
  const { group, ...rest } = opts;
  const base = { detached: !!group && !isWin(ctx), windowsHide: true };
  // shell: true 是调用方给的整条命令行, 交给系统 shell, 不再解析
  if (rest.shell) return spawn(cmd, args ?? [], { ...rest, ...base });
  const r = resolveSpawn(cmd, args ?? [], { ...ctx, env: rest.env ?? ctx.env });
  return spawn(r.command, r.args, { ...rest, ...base, shell: r.shell });
}

/** 杀进程树的做法: Windows taskkill /PID <pid> /T /F (System32 绝对路径); POSIX 给进程组发信号 */
export function killPlan(pid, signal = SIGTERM, ctx = hostCtx()) {
  if (isWin(ctx)) return { kind: "taskkill", command: system32(ctx.env, "taskkill.exe"), args: ["/PID", String(pid), "/T", "/F"] };
  return { kind: "group", pid: -pid, signal };
}

/** 杀掉子进程及其子孙; Windows 没有信号, 一律强杀整棵树 (SIGTERM 在 Windows 只结束直接子进程, .cmd 包装下的 node 会成孤儿) */
export function killTree(child, signal = SIGTERM, ctx = hostCtx()) {
  const pid = child?.pid;
  if (!pid) return false;
  const plan = killPlan(pid, signal, ctx);
  if (plan.kind === "taskkill") {
    const r = spawnSync(plan.command, plan.args, { timeout: TASKKILL_TIMEOUT_MS, windowsHide: true, stdio: "ignore" });
    if (r.status === 0) return true;
    try {
      child.kill();
    } catch {}
    return false;
  }
  try {
    process.kill(plan.pid, plan.signal);
    return true;
  } catch {
    try {
      child.kill(plan.signal);
    } catch {}
    return false;
  }
}

/** 先礼后兵: POSIX 先 SIGTERM, grace 后整组 SIGKILL; Windows 直接整树强杀 */
export function killTreeGraceful(child, graceMs, isDone, ctx = hostCtx()) {
  if (isWin(ctx)) return killTree(child, SIGKILL, ctx);
  killTree(child, SIGTERM, ctx);
  setTimeout(() => !isDone() && killTree(child, SIGKILL, ctx), graceMs).unref();
  return true;
}

/** 交互终端的候选 shell 与参数, 按优先级 (t3code terminal/Manager.ts resolveShellCandidates); AIOA_TERM_SHELL 可指定 */
export function shellCandidates(ctx = hostCtx()) {
  const set = ctx.env.AIOA_TERM_SHELL?.trim();
  if (isWin(ctx)) {
    const ps = (c) => ({ cmd: c, args: ["-NoLogo", "-NoExit", "-Command", PS_UTF8] });
    const pick = (c) => (/(pwsh|powershell)(\.exe)?$/i.test(c) ? ps(c) : { cmd: c, args: [] });
    return uniq([set && pick(set), ps("pwsh.exe"), ps(windowsPowerShell(ctx.env)), ctx.env.ComSpec && { cmd: ctx.env.ComSpec, args: [] }, { cmd: system32(ctx.env, "cmd.exe"), args: [] }]);
  }
  const login = (c) => ({ cmd: c, args: ["-l"] });
  return uniq([set && login(set), ctx.env.SHELL && login(ctx.env.SHELL), login(ctx.platform === MAC ? "/bin/zsh" : "/bin/bash"), login("/bin/bash"), login("/bin/sh")]);
}

function uniq(list) {
  const seen = new Set();
  return list.filter((c) => c && !seen.has(c.cmd) && seen.add(c.cmd));
}

/** 第一个真能找到的 shell; 都找不到就回第一个 (让 spawn 报出具体错误) */
export function pickShell(ctx = hostCtx()) {
  const all = shellCandidates(ctx);
  return all.find((c) => findExecutable(c.cmd, ctx)) ?? all[0];
}

/** "~" / "~/x" (Windows 还有 "~\\x") 展开成家目录 */
export function expandHome(p, ctx = hostCtx()) {
  const s = String(p ?? "");
  if (s === "~") return ctx.home;
  if (s.startsWith("~/") || (isWin(ctx) && s.startsWith("~\\"))) return pathApi(ctx).join(ctx.home, s.slice(2));
  return s;
}

/** child 是否在 root 内 (含相等); Windows 不分大小写, 分隔符两种都认 */
export function isInside(root, child, ctx = hostCtx()) {
  const p = pathApi(ctx);
  const norm = (x) => (isWin(ctx) ? p.normalize(x).toLowerCase() : p.normalize(x));
  const r = norm(root).replace(/[\\/]+$/, "");
  const c = norm(child);
  return c === r || c.startsWith(r + p.sep);
}

/** 文本统一成 LF (Windows 工具输出 CRLF); 只给按行处理的地方用, 写回文件保持原样 */
export const toLF = (s) => String(s ?? "").replace(/\r\n/g, "\n");
export const splitLines = (s) => toLF(s).split("\n");

// 终端 PTY 后端: POSIX 优先 python3 的 pty (不依赖原生模块, 老行为), 没有再用 node-pty; Windows 只能 node-pty (ConPTY, t3code NodePtyAdapter)
export const PTY_PYTHON = "python";
export const PTY_NODE = "node-pty";
export const TXT_NO_PTY_WIN = "Windows 终端需要 node-pty: 在探针目录运行 npm i node-pty, 或重装时带 -Shell";
export const TXT_NO_PTY = "终端需要 python3 或 node-pty";
export function ptyBackend({ hasPython, hasNodePty }, ctx = hostCtx()) {
  if (!isWin(ctx) && hasPython) return { kind: PTY_PYTHON };
  if (hasNodePty) return { kind: PTY_NODE };
  return { kind: null, why: isWin(ctx) ? TXT_NO_PTY_WIN : TXT_NO_PTY };
}

/** node-pty 装在探针目录 (install.ps1 -Shell) 或全局时才有; 没有就 null */
export async function loadNodePty() {
  try {
    const m = await import("node-pty");
    return m.default ?? m;
  } catch {
    return null;
  }
}

/** 测试用: 清掉登录 shell PATH 缓存 */
export function resetPlatformCache(v) {
  shellPathCache = v;
}
