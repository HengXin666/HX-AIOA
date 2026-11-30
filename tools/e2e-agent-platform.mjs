// 平台层单测: node tools/e2e-agent-platform.mjs
// 没有 Windows / macOS 真机: 按 platform 分支模拟 (ctx 注入 platform, env, home, exists), 只测纯函数;
// 最后在本机 (Linux) 真起一棵进程树, 验 spawnProc + killTree 整组清理
import * as P from "./probe-agent-platform.mjs";

let pass = 0;
const fails = [];
function check(what, cond, got) {
  if (cond) pass++;
  else fails.push(what);
  console.log(`${cond ? "通过" : "失败"}: ${what}${cond ? "" : ` (实际 ${JSON.stringify(got)})`}`);
}
// 登录 shell PATH 只探一次: 先填空, 免得按 Windows 分支真去跑 pwsh.exe
P.resetPlatformCache("");
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const files = (list) => (f) => list.includes(f);

const WIN_ENV = { Path: "C:\\Windows\\system32;\"C:\\Program Files\\nodejs\";C:\\Users\\me\\AppData\\Roaming\\npm", PATHEXT: ".COM;.EXE;.BAT;.CMD", SystemRoot: "C:\\Windows", ComSpec: "C:\\Windows\\system32\\cmd.exe", APPDATA: "C:\\Users\\me\\AppData\\Roaming", LOCALAPPDATA: "C:\\Users\\me\\AppData\\Local", USERPROFILE: "C:\\Users\\me", AIOA_TOKEN: "secret" };
const win = (over = {}) => P.hostCtx({ platform: "win32", env: { ...WIN_ENV }, home: "C:\\Users\\me", exists: () => false, isExec: () => false, ...over });
const mac = (over = {}) => P.hostCtx({ platform: "darwin", env: { PATH: "/usr/bin:/bin", SHELL: "/bin/zsh" }, home: "/Users/me", exists: () => false, isExec: () => false, ...over });
const lin = (over = {}) => P.hostCtx({ platform: "linux", env: { PATH: "/usr/bin:/bin", SHELL: "/bin/bash" }, home: "/home/me", exists: () => false, isExec: () => false, ...over });

// PATH 键与合并
check("Windows: 找到 Path 键 (不分大小写)", P.pathKey(WIN_ENV) === "Path");
check("Windows: 分隔符 ;", P.pathDelimiter(win()) === ";");
check("macOS / Linux: 分隔符 :", P.pathDelimiter(mac()) === ":" && P.pathDelimiter(lin()) === ":");
{
  const env = { Path: "a", path: "b" };
  P.setPath(env, "C:\\x", win());
  check("Windows: setPath 只留一个 PATH 键", eq(env, { PATH: "C:\\x" }), env);
}
check("Windows: mergePath 去引号, 不分大小写去重", P.mergePath(['C:\\A;"C:\\Program Files\\nodejs"', "c:\\a;C:\\B"], win()) === "C:\\A;C:\\Program Files\\nodejs;C:\\B", P.mergePath(['C:\\A;"C:\\Program Files\\nodejs"', "c:\\a;C:\\B"], win()));
check("POSIX: mergePath 区分大小写, 保留空格", P.mergePath(["/a:/A", "/a:/with space"], lin()) === "/a:/A:/with space");
check("PATHEXT 缺省 .COM .EXE .BAT .CMD", eq(P.pathExts({}), [".COM", ".EXE", ".BAT", ".CMD"]));
check("PATHEXT 小写 / 无点也认", eq(P.pathExts({ pathext: "exe;.cmd" }), [".EXE", ".CMD"]));

// 用户级目录
check("Windows: 用户级目录含 npm 全局, Volta, scoop", ["C:\\Users\\me\\AppData\\Roaming\\npm", "C:\\Users\\me\\AppData\\Local\\Volta\\bin", "C:\\Users\\me\\scoop\\shims"].every((d) => P.userBins(win()).includes(d)), P.userBins(win()));
check("macOS: 用户级目录含 Homebrew", P.userBins(mac()).includes("/opt/homebrew/bin") && P.userBins(mac()).includes("/Users/me/.local/bin"));
check("Linux: 不含 Homebrew", !P.userBins(lin()).includes("/opt/homebrew/bin") && P.userBins(lin()).includes("/home/me/.bun/bin"));

// 子进程环境
{
  const e = P.childEnv({ X: "1" }, "C:\\tools\\agent.exe", win());
  check("Windows: childEnv 去掉 AIOA_TOKEN, 只有一个 PATH 键", !("AIOA_TOKEN" in e) && !("Path" in e) && typeof e.PATH === "string", Object.keys(e));
  check("Windows: childEnv PATH 以命令目录开头, 带上 npm 全局", e.PATH.startsWith("C:\\tools;") && e.PATH.includes("Roaming\\npm"), e.PATH);
}
check("POSIX: fullPath 合并登录 shell PATH", P.fullPath("/usr/bin", "", lin(), "/opt/x:/usr/bin").startsWith("/usr/bin:/opt/x:"), P.fullPath("/usr/bin", "", lin(), "/opt/x:/usr/bin"));

// 命令发现 (Agent CLI)
check("Windows: npx 候选按 PATHEXT", eq(P.commandCandidates("npx", win()), ["npx.com", "npx.exe", "npx.bat", "npx.cmd"]));
check("Windows: 带 .cmd 的原样", eq(P.commandCandidates("claude.cmd", win()), ["claude.cmd"]));
check("POSIX: 候选就是自己", eq(P.commandCandidates("npx", mac()), ["npx"]));
{
  const npm = "C:\\Users\\me\\AppData\\Roaming\\npm\\claude.cmd";
  check("Windows: 在 PATH 里找到 npm 全局的 claude.cmd", P.findExecutable("claude", win({ exists: files([npm]) })) === npm);
  const node = "C:\\Program Files\\nodejs\\node.exe";
  check("Windows: PATH 项带引号也能找到 node.exe", P.findExecutable("node", win({ exists: files([node]) })) === node);
  check("Windows: 找不到回 undefined", P.findExecutable("nope", win()) === undefined);
  check("macOS: 要可执行", P.findExecutable("omp", mac({ isExec: files(["/opt/homebrew/bin/omp"]) }), ["/opt/homebrew/bin"]) === "/opt/homebrew/bin/omp");
}

// 起进程: .cmd / .bat / .ps1 / .exe
{
  const npx = "C:\\Program Files\\nodejs\\npx.cmd";
  const r = P.resolveSpawn("npx", ["-y", "@agentclientprotocol/claude-agent-acp"], win({ exists: files([npx]) }));
  check("Windows: npx.cmd 经 cmd.exe (shell: true, 不另传 args)", r.shell === true && r.args.length === 0, r);
  check("Windows: 命令行逐个加引号, 空格与 @ 安全", r.command === '^"C:\\Program^ Files\\nodejs\\npx.cmd^" ^"-y^" ^"@agentclientprotocol/claude-agent-acp^"', r.command);
  const exe = "C:\\tools\\codex.exe";
  const r2 = P.resolveSpawn("codex", ["acp"], win({ env: { ...WIN_ENV, Path: "C:\\tools" }, exists: files([exe]) }));
  check("Windows: .exe 直接起", eq(r2, { command: exe, args: ["acp"], shell: false }), r2);
  const ps = "C:\\tools\\omp.ps1";
  const r3 = P.resolveSpawn(ps, ["acp"], win({ exists: files([ps]) }));
  check("Windows: .ps1 交给 Windows PowerShell -File", r3.command.endsWith("WindowsPowerShell\\v1.0\\powershell.exe") && r3.args.includes("-File") && r3.args.at(-2) === ps && r3.args.at(-1) === "acp", r3);
  check("POSIX: 原样", eq(P.resolveSpawn("npx", ["-y"], mac()), { command: "npx", args: ["-y"], shell: false }));
}
check("cmd 转义: 引号与 % ! ^ & |", P.escapeWinArg('a"b%c&d') === '^"a\\^"b^%c^&d^"', P.escapeWinArg('a"b%c&d'));
check("cmd 转义: 结尾反斜杠加倍", P.escapeWinArg("C:\\dir\\") === '^"C:\\dir\\\\^"', P.escapeWinArg("C:\\dir\\"));

// 杀进程树
check("Windows: taskkill /PID n /T /F, System32 绝对路径", eq(P.killPlan(42, "SIGTERM", win()), { kind: "taskkill", command: "C:\\Windows\\System32\\taskkill.exe", args: ["/PID", "42", "/T", "/F"] }));
check("POSIX: 给进程组发信号", eq(P.killPlan(42, "SIGTERM", mac()), { kind: "group", pid: -42, signal: "SIGTERM" }));
check("system32 缺 SystemRoot 时用 windir / C:\\Windows", P.system32({ windir: "D:\\W" }, "cmd.exe") === "D:\\W\\System32\\cmd.exe" && P.system32({}, "x.exe") === "C:\\Windows\\System32\\x.exe");

// 终端 shell
{
  const c = P.shellCandidates(win());
  check("Windows: 终端 shell 顺序 pwsh, powershell, ComSpec, cmd", c[0].cmd === "pwsh.exe" && c[1].cmd.endsWith("powershell.exe") && c[2].cmd === WIN_ENV.ComSpec && c.at(-1).cmd.endsWith("System32\\cmd.exe"), c.map((x) => x.cmd));
  check("Windows: PowerShell 设 UTF-8 输出", c[0].args.includes(P.PS_UTF8) && c[0].args.includes("-NoExit"));
  check("Windows: AIOA_TERM_SHELL 优先", P.shellCandidates(win({ env: { ...WIN_ENV, AIOA_TERM_SHELL: "C:\\Git\\bin\\bash.exe" } }))[0].cmd === "C:\\Git\\bin\\bash.exe");
  const m = P.shellCandidates(mac({ env: { PATH: "/usr/bin" } }));
  check("macOS: 没有 SHELL 时缺省 /bin/zsh 登录 shell", m[0].cmd === "/bin/zsh" && eq(m[0].args, ["-l"]), m);
  check("Linux: 先 $SHELL", P.shellCandidates(lin())[0].cmd === "/bin/bash");
  check("pickShell: 找不到 pwsh 时退到 powershell", P.pickShell(win({ exists: files(["C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe"]) })).cmd.endsWith("powershell.exe"));
}
check("PTY: Linux 有 python3 用 python", P.ptyBackend({ hasPython: true, hasNodePty: true }, lin()).kind === "python");
check("PTY: Windows 有 python3 也只能 node-pty", P.ptyBackend({ hasPython: true, hasNodePty: true }, win()).kind === "node-pty");
check("PTY: Windows 没有 node-pty 写明原因", P.ptyBackend({ hasPython: true, hasNodePty: false }, win()).why === P.TXT_NO_PTY_WIN);

// 登录 shell PATH 探测
{
  const w = P.shellPathProbe(win());
  check("Windows: 读注册表 Machine + User PATH, pwsh 再 powershell", w[0].cmd === "pwsh.exe" && w[1].cmd.endsWith("powershell.exe") && w[0].args.at(-1).includes("'Machine'") && w[0].args.at(-1).includes("'User'"), w);
  const m = P.shellPathProbe(mac({ env: { PATH: "/usr/bin" } }));
  check("macOS: 缺省 /bin/zsh -ilc", m[0].cmd === "/bin/zsh" && m[0].args[0] === "-ilc", m);
  check("标记之间取值, 忽略 rc 杂讯与 CRLF", P.extractMarked("welcome!\r\n__AIOA_PATH_START__\r\n/a:/b\r\n__AIOA_PATH_END__\r\nbye") === "/a:/b");
  check("没有标记回空串", P.extractMarked("oops") === "");
}

// 路径
check("Windows: ~\\x 展开", P.expandHome("~\\code", win()) === "C:\\Users\\me\\code");
check("POSIX: ~/x 展开, ~\\ 不认", P.expandHome("~/code", mac()) === "/Users/me/code" && P.expandHome("~\\x", mac()) === "~\\x");
check("Windows: isInside 不分大小写, 认 /", P.isInside("C:\\Repo", "c:/repo/src/a.ts", win()) && !P.isInside("C:\\Repo", "C:\\Repo2\\a", win()));
check("POSIX: isInside 区分大小写, 防前缀误判", P.isInside("/r", "/r/a", lin()) && !P.isInside("/r", "/R/a", lin()) && !P.isInside("/r", "/r2", lin()));
check("splitLines 认 CRLF", eq(P.splitLines("a\r\nb\nc"), ["a", "b", "c"]));

// 本机真跑: 起 sh, 它再起 sleep; killTree 整组杀掉 (POSIX 进程组)
if (process.platform !== "win32") {
  const child = P.spawnProc("/bin/sh", ["-c", "sleep 30 & sleep 30; wait"], { stdio: "ignore", group: true });
  await new Promise((r) => setTimeout(r, 300));
  const alive = (pid) => {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  };
  const groupAlive = () => alive(-child.pid);
  check("本机: 进程组起来了", groupAlive());
  const exited = new Promise((r) => child.once("exit", r));
  P.killTreeGraceful(child, 500, () => false);
  await exited;
  await new Promise((r) => setTimeout(r, 800));
  check("本机: killTreeGraceful 后整组 (含孙进程 sleep) 都没了", !groupAlive());
}

console.log(`\n${pass} 项通过, ${fails.length} 项失败`);
if (fails.length) process.exit(1);
