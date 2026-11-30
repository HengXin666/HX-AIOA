# 探针跨平台: 对照 t3code (#126)

对照对象: t3code `af4208eb` (pingdotgg/t3code, 2026-11-30 浅克隆)。路径相对 t3code 仓库根。本端: `tools/probe-agent-platform.mjs` (平台层), `tools/probe-agent-acp.mjs`, `tools/probe-term.mjs`, `server/public/install.sh`, `server/public/install.ps1`。

t3code 是 Effect 写的服务端 + Electron 桌面端, 平台差异集中在 `packages/shared/src/shell.ts` (命令解析, PATH, 环境同步), `packages/shared/src/windowsSystem.ts` (System32 绝对路径), `packages/provider-acp/src/server/AcpSessionRuntime.ts` (ACP 进程树清理), `apps/server/src/terminal/Manager.ts` + `NodePtyAdapter.ts` (终端), `apps/server/src/cloud/bootService.ts` (开机服务)。本端探针是纯 Node 脚本, 不打包, 把同样的规则收进一个平台层模块, 纯函数都收 `ctx` (`platform, env, home, exists, isExec`), 单测按 platform 分支模拟。

## 1. 对照清单

| # | 项 | t3code 做法 | t3code 源码 | 本端做法 | 状态 |
| --- | --- | --- | --- | --- | --- |
| 1 | Windows 起 .cmd / .bat (npm, npx 包装) | 先按 PATH + PATHEXT 找到真实文件; 扩展名是 .cmd / .bat 时整条命令逐个转义 (`escapeWindowsShellArg`, cmd 元字符加 `^`, 结尾反斜杠加倍), 不另传 args, `shell: true` (避开 DEP0190); 可选把 npm 包装直接换成它转发的 .exe (`npmShimExecutable`) | packages/shared/src/shell.ts `escapeWindowsShellArg` (L61), `resolveSpawnCommand` (L1165), `npmShimExecutable` (L1021) | `resolveSpawn` / `spawnProc`: 同样的查找与转义, .cmd / .bat 经 cmd.exe; 未做 npm 包装直连 .exe | 已做 (未上真机) |
| 2 | Windows 起 .ps1 | Claude 可执行文件发现时认 .ps1 包装 (`WINDOWS_SHIM_EXTENSIONS`) | apps/server/src/provider/Drivers/ClaudeExecutable.ts L11 | `resolveSpawn`: .ps1 交给 `System32\WindowsPowerShell\v1.0\powershell.exe -NoProfile -ExecutionPolicy Bypass -File` | 已做 (未上真机) |
| 3 | 命令发现 (Agent CLI) | POSIX 查 PATH 要 X_OK; Windows 按 PATHEXT 逐个试, 按扩展名判可执行, PATH 项去引号去空白; 结果缓存 30 秒, 未命中不缓存 | packages/shared/src/shell.ts `resolveWindowsPathExtensions` (L550), `resolveCommandCandidates` (L568) | `findExecutable` / `commandCandidates`; 预设 (omp, codex, dsh) 探测改用它 (`probe-agent-store.mjs onPath`); 不缓存 (只在建预设时查一次) | 已做 |
| 4 | 用户级 CLI 目录 | Windows 补 `%APPDATA%\npm`, `%LOCALAPPDATA%\Programs\nodejs`, `Volta\bin`, `pnpm`, `%USERPROFILE%\.local\bin`, `.bun\bin`, `scoop\shims` | packages/shared/src/shell.ts `resolveKnownWindowsCliDirs` (L1241) | `userBins`: Windows 同上并加 `.cargo\bin`; macOS 加 `/opt/homebrew/bin`, `/usr/local/bin`, `/opt/local/bin`; POSIX 原有的 `.local/bin` 等 | 已做 |
| 5 | 登录 shell 环境同步 (PATH) | POSIX 用 `$SHELL -ilc` 跑 printenv, 输出用起止标记框住 (rc 打的杂讯不算), 关掉 DEBUG trap, 支持 fish / nu; macOS 退到 `launchctl getenv PATH`, 缺省 shell `/bin/zsh`; 同步 PATH, mise, fnm, JAVA_HOME | packages/shared/src/shell.ts `buildEnvironmentCaptureCommand` (L247), `readEnvironmentFromLoginShell` (L389), `readPathFromLaunchctl` (L192), `listLoginShellCandidates` (L171); apps/server/src/os-jank.ts `LOGIN_SHELL_ENV_NAMES` (L35) | `loginShellPath`: `$SHELL -ilc` 打印带标记的 PATH (`extractMarked`), 候选 `$SHELL`, macOS `/bin/zsh` / Linux `/bin/bash`, `/bin/sh`; macOS 退到 launchctl; 只同步 PATH (fish / nu, mise / fnm 未做) | 部分 |
| 6 | Windows 环境同步 | 用 pwsh.exe 再 powershell.exe (`-NoProfile`) 读 Process + Machine + User 三处 PATH (服务启动后才改的也拿得到); node 仍找不到再带 profile 读一次 (fnm) | packages/shared/src/shell.ts `windowsEnvironmentValueCommand` (L310), `resolveWindowsEnvironment` (L1282) | `shellPathProbe` Windows 分支: pwsh 再 Windows PowerShell 读 Machine + User PATH, 与当前 PATH 合并; 不带 profile 的二次读取未做 | 部分 (未上真机) |
| 7 | PATH 键与合并 | Windows PATH 键不分大小写, 拷贝环境时只留一个 `PATH` (`setWindowsPath`); 合并时 Windows 去引号, 不分大小写去重, POSIX 原样 | packages/shared/src/shell.ts `setWindowsPath` (L1257), `mergePathValues` (L515) | `pathKey` / `readPath` / `setPath` / `mergePath`, `childEnv` 用它们 | 已做 |
| 8 | 进程树清理 | POSIX: 独立进程组, 多轮 SIGTERM, 宽限后 SIGKILL, 再核对残留; Windows: `System32\taskkill.exe /PID <pid> /T /F`, 退出码非 0 算失败; Windows 不 detached (detached 会单开控制台, 经 .cmd 包装的 stdio 管道会断) | packages/provider-acp/src/server/AcpSessionRuntime.ts `terminateWindowsProcessTreeWithTaskkill` (L1047), detached 注释 (L1551) | `killPlan` / `killTree` / `killTreeGraceful`: POSIX 整组 SIGTERM, `KILL_GRACE_MS` 后 SIGKILL; Windows 直接 taskkill /T /F, 失败退到 `child.kill()`; `spawnProc({ group: true })` 只在 POSIX detached。ACP 进程, ACP terminal/* 子进程都走它。没有做残留核对 | 已做 (Windows 未上真机) |
| 9 | 系统工具绝对路径 | `SystemRoot` / `SYSTEMROOT` / `windir` / `C:\Windows` + `\System32\<exe>`, 不受 PATH 与工作目录影响 | packages/shared/src/windowsSystem.ts | `system32`, `windowsPowerShell` | 已做 |
| 10 | 终端 shell 选择 | Windows: 配置的 > pwsh.exe > System32 PowerShell > powershell.exe > ComSpec > System32 cmd.exe; PowerShell 加 `-NoLogo -NoExit -Command` 设 UTF-8 输出; POSIX: 配置的 > `$SHELL` > /bin/zsh > /bin/bash > /bin/sh, zsh 加 `-o nopromptsp`, macOS bash 加 `-l` | apps/server/src/terminal/Manager.ts `defaultShellResolver` (L565), `POWERSHELL_UTF8_SETUP` (L621), `resolveShellCandidates` (L714) | `shellCandidates` / `pickShell`: 顺序同上, `AIOA_TERM_SHELL` 可指定, POSIX 一律登录 shell `-l` (python3 后端仍用 `$SHELL -l`) | 已做 (Windows 未上真机) |
| 11 | 终端 PTY | node-pty (Windows 走 ConPTY), 修复 spawn-helper 权限, Windows kill 不带信号 | apps/server/src/terminal/NodePtyAdapter.ts | `probe-term.mjs`: POSIX 优先 python3 `pty` (老行为, 不依赖原生模块), 没有再用 node-pty; Windows 只用 node-pty, 没装时写明原因 (`ptyBackend`); `install.ps1 -Shell` 在探针目录 `npm i node-pty` | 已做 (Windows 未上真机) |
| 12 | 换行 | 仓库 `.gitattributes`: `* text=auto eol=lf`, `.cmd` / `.bat` 用 CRLF; ACP 按 `\n` 切行; 读 cmd 包装按 `\r?\n` | .gitattributes; packages/effect-acp/src/protocol.ts L219; shell.ts `npmShimExecutable` | ACP 每行 `trim()` 已去掉 `\r`; 登录 shell 输出与标记解析先转 LF (`extractMarked`, `splitLines`); 安装脚本里写的 .cmd 用 CRLF; 写回文件保持原样 | 已做 |
| 13 | 路径 | 按平台用 `path.win32` / `path.posix`; 显式路径判断 Windows 认 `\`; WSL 路径另有一套 | shell.ts `isExplicitCommandPath` (L82); apps/web/src/wslPaths.ts | `pathApi`, `expandHome` (Windows 认 `~\`), `isInside` (Windows 不分大小写, 两种分隔符); `insideCwd` 用 `isInside`。WSL 不适用 | 已做 |
| 14 | 打开编辑器 / 文件管理器 | macOS `open`, Windows 走 explorer / 编辑器命令按 PATHEXT 找, Linux `xdg-open` (要有图形会话) | apps/server/src/process/externalLauncher.ts L272 起 | `probe-agent-git.mjs editorOpen` 经 `resolveSpawn` (Windows `code` 是 `code.cmd`), 各平台 detached; 文件管理器未做 | 部分 |
| 15 | 开机 / 登录自启 | Linux systemd 用户单元; macOS launchd LaunchAgent (`gui/<uid>`, RunAtLoad + KeepAlive, ThrottleInterval 5, ProcessType Interactive, PATH 写进 plist, 先 `enable` 清掉持久的 disable 再 `bootstrap`, 停用 `bootout --wait`); Windows 计划任务 XML (登录触发 + 每分钟重复触发, IgnoreNew, 最低权限, 经 `conhost --headless` 不弹窗, UTF-16LE 带 BOM, `schtasks /Create /XML`) | apps/server/src/cloud/bootService.ts `renderBootServiceUnit` (L104), `renderBootServicePlist` (L156), `renderBootServiceTask` (L216), `launchdManager` (L405), `schtasksManager` (L487) | `install.sh`: Linux systemd (原有), macOS launchd (同样的 plist 键; root 装 LaunchDaemon, 普通用户 LaunchAgent; ssh 里没有图形会话时退到 `user/<uid>`, 再退到 `load -w`); `install.ps1`: `Register-ScheduledTask` 登录触发, IgnoreNew, 最低权限, 失败重启 999 次, 动作是 `powershell -WindowStyle Hidden -File run.ps1` 守护循环; 没有计划任务时放进 "启动" 文件夹。没用 conhost --headless (登录时可能闪一下窗口) | 已做 (macOS / Windows 未上真机) |
| 16 | 安装脚本 | `install.sh` (macOS / Linux, 下 GitHub Release 归档, 按 `uname -s/-m` 选包) 与 `install.ps1` (PowerShell 5.1+, TLS 1.2, 重试, `irm .../install.ps1 \| iex`) | scripts/install.sh, scripts/install.ps1 | `install.sh` 认 Darwin, 在 Git Bash / MSYS 下提示改用 PowerShell; `install.ps1` 参数与 `install.sh` 一一对应, 经 `[scriptblock]::Create` 带参数运行 (WebClient 按 UTF-8 解码, 中文提示不乱码), 出错 throw 不 exit (免得关掉用户窗口), 文件清单从 `install.sh` 解析 | 已做 (Windows 未上真机) |
| 17 | 打包形态 | 桌面端 Electron: macOS dmg, Linux AppImage, Windows nsis; 服务端另有单文件可执行 + npm 启动器 | scripts/build-desktop-artifact.ts L164-174, scripts/build-cli-archive.ts, scripts/build-npm-launcher.ts | 探针不打包: 依赖本机 Node 22+, 安装脚本下载 `.mjs`; 远程更新先下载到 `.update/` 自检, 通过才替换并退出 (失败不动旧版, 新版起不来按开机标记回退, 见 features/terminal.md), 由 systemd / launchd / 守护循环拉起 (`AIOA_SUPERVISED=1`) | 不适用 (形态不同) |
| 18 | 主机指标 | (t3code 无对应) | - | `probe.mjs` 读 `/proc` 的项在 macOS / Windows 读不到时已有兜底 (内存用 `os.freemem`, 温度 / 网速不报), 本轮未改 | 部分 |

## 2. 本轮改动

- `tools/probe-agent-platform.mjs` (新): 上表 1-13 的纯函数与 `spawnProc` / `killTree`。被 `probe-agent-acp.mjs` (ACP 进程与 terminal/*), `probe-agent-store.mjs` (预设探测), `probe-agent-git.mjs` (编辑器), `probe-term.mjs` (PTY 后端, 动态 import, 老安装没有这个文件时照旧走 python3) 引用。
- `install.sh`: macOS launchd; 只开终端时也下载平台层; shellcheck 干净。
- `install.ps1` (新): Windows 计划任务 / 启动文件夹。
- `probe.mjs`: `AIOA_SUPERVISED=1` 时远程更新后不自己再起进程 (交给 launchd / 守护循环)。
- 服务端 `POST /api/v1/probes` 回包多一个 `windows` (PowerShell 那一行); 添加主机与补权限对话框两行都给。
- 单测 `tools/e2e-agent-platform.mjs`: Windows / macOS / Linux 分支模拟 + 本机真起进程树验整组清理。

## 3. 验证覆盖

CI `.github/workflows/agent-xplat.yml` 在 GitHub 的 ubuntu-latest / windows-latest / macos-latest 三台 runner 上跑 (只在 Agent 相关改动时触发, 也可手动), 录制 / 回放说明见 [../features/agent-gui.md](../features/agent-gui.md) 第 8 节。

CI 已覆盖:

- Windows: 回放 Agent 经 npm bin 包装 (`replay-acp-agent.cmd`) 由平台层按 PATHEXT 找到并经 cmd.exe 起进程, 跑录制的会话 (工具调用 + 审批, 中途停止); 停止 / 关闭时 `taskkill /T /F` 清掉整棵进程树 (`tools/e2e-agent-xplat.mjs`); `install.ps1` 在 Windows PowerShell 5.1 下模拟安装 (按 UTF-8 读脚本带参数运行, 文件齐且整套能 import, env 带 key 且 ACL 不继承, run.ps1 带 BOM 可解析, 计划任务动作是 powershell -File run.ps1, 重装沿用配置, 卸载; `Register-ScheduledTask` 等只记调用不真注册, `tools/e2e-agent-install.ps1`)。
- macOS: `install.sh` 模拟安装: 文件齐且整套能 import, env 600, launchd plist 合法 (plutil) 且带 KeepAlive 与 run.sh, `launchctl bootstrap gui/<uid>` 的调用, 补开 Agent 沿用配置, 卸载删掉 plist (`launchctl` 换成只记调用的桩, `tools/e2e-agent-install.sh`); 回放 Agent 端到端与进程组清理同 Linux。
- 三平台: 平台层单测 (`tools/e2e-agent-platform.mjs`), 越界路径 / 大小写路径 / ACP terminal 子进程起停。

仍未覆盖:

- node-pty 终端: Windows 的 ConPTY 终端 (`probe-term.mjs` node-pty 后端) 与 `install.ps1 -Shell` 的 `npm i node-pty` 没有在任何平台跑过。
- 真机的系统服务拉起: Windows 计划任务真注册后登录时启动, `run.ps1` 守护循环在 node 退出 / 远程更新后重起; macOS launchd 真加载后 RunAtLoad / KeepAlive 拉起, 远程更新后重起 (CI 里这两样只模拟不注册)。
- 其余: Windows 注册表 PATH 读取 (pwsh / Windows PowerShell) 与 macOS `launchctl getenv PATH` 兜底, Homebrew 目录, 都只有分支单测。
