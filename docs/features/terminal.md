# 主机安装与终端

## 一行安装探针

App "资源 → 添加主机": 填名字 (小写字母, 数字, `-`), 选是否允许终端, 服务端 `POST /api/v1/probes` 建一把只给这台机器用的 key (scope `probe`, 允许终端时加 `probe:shell`, 主体绑定名字), 返回:

```sh
curl -fsSL -A hx-aioa-agent/1 https://你的域名/install.sh | sh -s -- --server https://你的域名 --key <key> --name nas-01 [--shell]
```

- `install.sh`, `probe.mjs`, `probe-term.mjs` 由 Worker 静态资源提供 (`server/public/`, 部署时从 `tools/` 复制), 不进 Worker, 不计请求额度。
- 需要 Node 22+: Linux / macOS 上系统没有或版本太旧时, install.sh 自动下载官方 Node 22 到探针目录 (校验 SHASUMS256, 只给探针用, 不动系统的 node; 国内可在命令前加 `AIOA_NODE_MIRROR=https://npmmirror.com/mirrors/node`; Alpine 需自行 `apk add nodejs`); 终端在 Linux / macOS 还需要 python3 (没有 python3 但装了 node-pty 时用 node-pty), Windows 需要 node-pty (`install.ps1 -Shell` 会在探针目录 `npm i node-pty`)。
- 交互: 有终端时 (curl | sh 也行, 提问走 `/dev/tty`) 以 root 安装要先确认 (默认否, 给出切普通用户的建议); Node 不满足时让选: 1 下载到探针目录 (默认), 2 用包管理器升级系统 Node (root 下 apt / dnf / yum 走 NodeSource, macOS 普通用户走 Homebrew), 0 退出。`--yes` 不问按默认; 没有终端 (如 `ssh host 命令`) 又没带 `--yes` 时 root 安装直接拒绝。
- `--agent` 开启 Agent GUI, 已装主机只给 `--agent` 重跑即可沿用原配置, 见 [agent-gui.md](agent-gui.md)。
- root 安装到 `/opt/hx-aioa-probe` + 系统 systemd 服务; 普通用户安装到 `~/.local/share/hx-aioa-probe` + 用户级服务 (退出登录后继续跑需要 `loginctl enable-linger`)。没有 systemd 时后台运行。
- macOS: 同一条 `install.sh` 命令。普通用户装成 launchd 登录项 (`~/Library/LaunchAgents/com.hx-aioa.probe.plist`, 域 `gui/<uid>`, ssh 里没有图形会话时退到 `user/<uid>`), `sudo` 装成开机守护 (`/Library/LaunchDaemons`, 域 `system`)。plist 只写路径, key 留在 600 的 `env` 里, 由 `run.sh` 读入后 `exec node`; `KeepAlive` 负责崩溃与远程更新后拉起。日志 `<安装目录>/probe.log`。
- Windows: 添加主机对话框同时给出 PowerShell 那一行 (服务端回包 `windows` 字段), 下载 `install.ps1` 按 UTF-8 解码后带参数运行 (`-Server -Key -Name [-Shell] [-Agent] [-AgentListen]`, 卸载 `-Uninstall`), 不要管理员。装到 `%LOCALAPPDATA%\hx-aioa-probe`, 注册登录时启动的计划任务 "HX-AIOA 探针" (当前用户, 最低权限), 动作是 `run.ps1` 守护循环 (读 env, 设 `AIOA_SUPERVISED=1`, node 退出 5 秒后重起); 计划任务不可用时放进 "启动" 文件夹。`env` 用 icacls 去掉继承只给当前用户。探针文件清单从 `install.sh` 解析, 不另抄。
- 跨平台的进程启动, PATH 补全, 进程树清理与终端 shell 选择集中在 `tools/probe-agent-platform.mjs`, 与 t3code 的对照见 [../design/probe-cross-platform.md](../design/probe-cross-platform.md)。
- 配置文件 `env` 权限 600。卸载: 同一条命令把参数换成 `--uninstall`, 再在 App 里删掉 key。
- 自定义 UA `hx-aioa-agent/1` 是为了不被 CF 的机器人防护拦下。

## 终端

App ⇄ Hub ⇄ 探针 原样转发字节 (base64), 探针用 python3 `pty` 开登录 shell (Windows 用 node-pty 的 ConPTY 开 pwsh / powershell / cmd, `AIOA_TERM_SHELL` 可指定), App 用 xterm.js (打包在 `assets/term/`, 不联网) 显示。

### 安全

三道门, 缺一不可:

1. **key 权限**: 探针的 key 必须带 `probe:shell`。没有时服务端去掉卡片上的 `shell`, 也不发票据。
2. **主机本地开关**: 探针必须以 `AIOA_SHELL=1` 启动 (安装时 `--shell`)。开关在主机上, 服务端或 App 被攻破也打不开没开的主机。
3. **每次输入密码**: 只有主账号 (role owner) 能用。`POST /api/v1/shell/ticket {subject, password}` 校验密码后发一张 60 秒有效, 绑定主体的 HMAC 票据; 连续 5 次密码错误锁 5 分钟。

另外:

- 会话 15 分钟无输入由探针断开; 每台最多 3 个会话; 任一端断线, 另一端立即收到关闭。
- 每次打开会在 "终端" 群记一条 (按规则提醒), 关闭记一条 (静默)。
- 按键与输出只转发, 不落库; 会话只记在两端连接的 attachment 里。
- 子进程环境里清掉 `AIOA_TOKEN`, shell 里拿不到探针 key。
- 终端权限 = 安装探针的用户权限, 建议用普通用户安装。

### 帧

| 方向 | 帧 |
|---|---|
| App → Hub | `{t:"term_open", sid, subject, ticket, cols, rows}` |
| Hub → 探针 | `{t:"term_open", sid, cols, rows}` |
| 探针 → App | `{t:"term_ready", sid}` |
| 双向 | `{t:"term", sid, d}` (d 为 base64, 不超过 64 KB) |
| App → 探针 | `{t:"term_resize", sid, cols, rows}` |
| 双向 | `{t:"term_close", sid, reason?}` |

端到端测试: `AIOA_SERVER=http://127.0.0.1:8799 AIOA_SETUP_CODE=<SETUP_CODE> node tools/e2e-term.mjs` (配合 `wrangler dev --local`)。
