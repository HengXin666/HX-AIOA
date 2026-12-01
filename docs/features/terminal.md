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

### 远程更新 (#184, #206)

主机页有旧版探针 (`pv` 小于 `PROBE_VERSION`) 时顶部整页提示, "全部更新" 对所有在线的旧版主机发 `POST /api/v1/probes/<主体>/update`; 每台卡片上标 "可更新" 或当前阶段, 顶部显示整体进度条与每台状态, 结束后可重试失败的。没有 `pv` 的早期探针不认远程更新, 提示里给复制更新命令。

更新不能影响正在跑的探针 (`tools/probe-update.mjs`):

1. 按 `install.sh` 的清单 (与本机已有文件取并集) 把新版全部下载到 `.update/`, 当前文件不动, 探针照常在线。
2. 用同一个 node 在 `.update/` 里自检: `AIOA_SELFTEST=1` 启动新版 `probe.mjs`, 只加载开机会加载的模块 (`probe-update.mjs`, 开终端时 `probe-term.mjs`, 开 Agent 时 `probe-agent.mjs`, 连同它们引用的文件) 就退出。不通过就删掉 `.update/`, 报 `error`, 旧版继续跑, 不断线。
3. 通过才把当前文件备份到 `.prev/`, 换上新版, 写开机标记 `.update-boot.json`, 报 `restart` 后退出, 由 systemd / launchd / 守护循环拉起新版 (这几秒探针离线, 正在打开的终端会断开)。
4. 开机保护 (在 `probe.mjs` 开头, 不依赖别的文件): 有标记就记一次启动; 新版 90 秒内没连上服务端就退出算一次失败; 连续 3 次失败把 `.prev/` 换回去退出, 拉起的就是旧版。连上并稳定 30 秒删掉标记。
5. 开机补齐: 启动时按清单补齐缺的模块 (更早的探针远程更新只下载已有文件名, 新版新增的模块会缺); 终端与 Agent 模块加载失败只记日志, 指标与在线不受影响。

自动更新: 主机详情里有 "自动更新" 开关 (右键菜单也有 开启 / 关闭自动更新), 只给主账号, 离线也能设。开关存在 Hub 的 `probe_auto` 表 (`server/src/probe-auto.ts`), 主机卡片带 `auto`。开着的主机上线 (发 `host` 帧) 时 `pv` 比 `PROBE_VERSION` 旧就自动发 `probe_update`, 走上面同一套更新; 服务端部署新版后探针都会重连, 所以发了新版就会自动更新。同一台两次自动更新至少隔 6 小时 (`PROBE_AUTO_RETRY_MS`), 新版自检不过以旧版重连时不会反复重发; 刚打开开关且在线落后的当场发一次。接口 `POST /api/v1/probes/<主体>/auto {on}`。没有 `pv` 的早期探针不能开。

历史不随重启清零: 探针的低频采样点 (指标走势) 与每分钟在线记录 (24 小时在线率, 心跳条) 每 5 分钟和退出时写到安装目录的 `.state.json` (`tools/probe-state.mjs`, 先写临时文件再改名), 重启 (远程更新, 崩溃拉起, 开机) 后读回 24 小时内的部分; 停机超过一分钟的那段按分钟补成 "不在线", 在线率把停机算进去。文件坏了或读不了就从空开始, 不影响探针。安卓端主机详情与长按菜单也有自动更新开关。

进度帧: 探针 → Hub `{t:"probe_update_status", subject, stage, done?, total?, err?}` (stage 为 download / restart / error), Hub 原样转给在看这台主机的客户端 (`server/src/probe-frames.ts`)。主机回到最新 `pv` 才算完成, 两分钟没回来算失败。

测试: `server/test/probe-update.test.ts` (自检失败不动文件, 通过才换上, 开机补齐, 开机保护回退); 端到端 `tools/e2e-probe-update.mjs` (先把 `tools/probe*.mjs` 复制到 `server/public/` 再起 `wrangler dev --local`)。

## 终端

App ⇄ Hub ⇄ 探针 原样转发字节 (base64), 探针用 python3 `pty` 开登录 shell (Windows 用 node-pty 的 ConPTY 开 pwsh / powershell / cmd, `AIOA_TERM_SHELL` 可指定)。Web 端是 "资源 → 终端" 页 (`client/web/src/term` 数据层, `client/web/src/ui/term` 界面), 安卓端用 xterm.js (打包在 `assets/term/`, 不联网), 现状见下文 "安卓"。

### 安全

三道门, 缺一不可:

1. **key 权限**: 探针的 key 必须带 `probe:shell`。没有时服务端去掉卡片上的 `shell`, 也不发票据。
2. **主机本地开关**: 探针必须以 `AIOA_SHELL=1` 启动 (安装时 `--shell`)。开关在主机上, 服务端或 App 被攻破也打不开没开的主机。
3. **每次打开输入密码**: 只有主账号 (role owner) 能用。`POST /api/v1/shell/ticket {subject, password}` 校验密码后发一张 60 秒有效, 绑定主体的 HMAC 票据; 连续 5 次密码错误锁 5 分钟。接回已开的会话不用票据, 凭的是探针下发的一次性恢复凭证, 且 Hub 同样要求主账号连接。

另外:

- 每台主机最多 8 个会话 (`TERM_MAX_SESSIONS`)。
- 每次打开会在 "终端" 群记一条 (按规则提醒), 关闭记一条 (静默)。
- 按键与输出只转发, 不落库; Hub 只在两端连接的 attachment 里记会话归属。
- 子进程环境里清掉 `AIOA_TOKEN`, shell 里拿不到探针 key。
- 终端权限 = 安装探针的用户权限, 建议用普通用户安装。

### 断线不丢会话 (#126)

客户端断开只算 "脱离", shell 继续跑:

- 探针给每个会话一个 1 MB 环形缓冲 (`tools/probe-term-ring.mjs`), 输出按字节编号 `seq`。没有客户端连着时会话保留 30 分钟 (`AIOA_TERM_KEEP_MIN` 可改), 超时才关 shell。
- `term_ready` 下发一次性恢复凭证 `resume`。接回发 `term_attach {sid, resume, from}`, `from` 是客户端已收到的字节数; 探针从 `from` 补发并换一张新凭证 (刚用掉的那张在下一次接回前仍然有效, 防止 ready 在路上丢了)。`from` 已被缓冲覆盖时 `term_ready` 带 `trunc`, 页面提示 "只补回了最近 1 MB"。
- 流控: 客户端回过一次 `term_ack` 后, 已发未确认的输出超过 512 KB (`TERM_ACK_WINDOW`) 探针暂停读 pty (从不回 ack 的旧客户端不做流控); 客户端每收 64 KB 或每 250 ms 回 `term_ack {seq}`。
- Agent 工作台的终端抽屉与终端页是同一套会话 (#126 R15): 帧不走 Hub, 走主机直连, 外面包一层 `{t:"term_frame", f}` (`tools/probe-agent-term.mjs`, 网页 `client/web/src/agentgui/term-link.ts`), `term_open` 带 Agent 会话 id (`asid`), 探针按它定 cwd。会话归开它的已配对设备: 直连断开只脱离, 同一设备凭凭证接回 (别的设备拿到凭证也接不回); 离开会话也只脱离, 标签的 sid 与凭证按 主机 + 会话 记在 sessionStorage, 回来或刷新后接回; 关掉标签才结束 shell。网页侧会话层 (`TermSession`) 与渲染 (`ui/term/useTermEngine.tsx`) 与终端页共用, 只换了线路 (`TermTransport`)。探针 `ready` 帧的 `caps.termAttach` 表示认这套; 旧探针退回 hx `term/open / write / resize / close` (没有接回, 直连断开即关)。
- Hub (`server/src/terminal.ts`): 客户端断开给探针发 `term_detach` (不关会话); 探针断开给客户端发 `term_detach`, 客户端稍后重试接回。
- 客户端 (`client/web/src/term/session.ts`): 链路重连与心跳由 `core/link` 负责; 会话层在链路恢复, `online`, `visibilitychange` 时接回, 主机不在时按 1 到 15 秒退避重试, 断开超过 30 分钟放弃。断线期间的输入排队 (上限 64 KB), 接回后按序发出; 收到的输出按 `seq` 去重, 所以不丢不重。连续 3 次接回都没回 ready 视为不认 `term_attach` 的旧探针, 提示更新探针。
- 刷新页面: 标签的顺序, 名字, 主体与恢复凭证存在 `sessionStorage` (`aioa.term.tabs`), 刷新后自动接回还活着的会话, 不用再输密码。

### 文件侧边栏与传输

`fs_*` 帧走同一条探针连接, 挂在一个已接上的终端会话 (sid) 上, 鉴权与终端相同 (Hub 只放行主账号, 且该 sid 必须是这个连接开的); 探针以安装用户的权限操作文件 (`tools/probe-fs.mjs`)。

- 路径: 空表示 shell 当前目录 (Linux 读 `/proc/<pid>/cwd`, macOS 用 `lsof`, 取不到退回 home); `~` 开头按 home 展开; 相对路径按 shell 当前目录。单个目录最多列 5000 项。
- 分块: 每块原始 32 KB (`FS_CHUNK`), 收方每块回 `fs_ack {off}`, 发方未确认不超过 8 块 (`FS_WINDOW`)。
- 上传: 先写同目录的 `.<名字>.hxpart`, `fs_done` 后改名; 断线后客户端用新 id 发 `fs_write` (不带 `fresh`), 探针回包里的 `off` 是已有 `.hxpart` 的长度, 从那里续传。用户取消的上传删掉 `.hxpart`, 出错中断的留着以便续传。文件夹上传按相对路径逐个文件传, 先建目录。
- 下载: 文件可带 `off` 续传; 目录用 `tar czf -` 打包成 `.tar.gz` 流 (大小未知, `size: -1`, 不能续传, 断了从头来)。
- 分栏 (电脑宽度): 工具栏 "向右分栏" 左右各显示一个标签, 焦点在哪栏, 点标签就换哪栏, 文件树也跟着它; 关掉一边另一边占满。终端内查找 Ctrl+Shift+F。
- 页面: 文件树懒加载展开, 工具栏有上一级 / home / 定位到 shell 当前目录 / 新建文件夹 / 上传 / 刷新; 右键下载, 新建, 改名, 删除 (确认); 拖文件或文件夹到树的目录行或终端区上传 (终端区传到 shell 当前目录); 传输列表显示百分比与速度, 可取消。

### Docker 面板 (#206)

终端页左栏 "Docker": `dk_*` 帧与 `fs_*` 一样挂在已接上的终端会话上, 鉴权相同 (`protocol/src/v1/term-docker.ts`)。探针 `tools/probe-docker.mjs` 读本机 Docker Engine API (`DOCKER_HOST` 或 `/var/run/docker.sock`, 要求安装探针的用户在 docker 组): 按 compose 项目分组列容器, 状态, 对外端口, 挂载, 命令; 日志最近 500 行后跟随 (非 TTY 去掉多路复用帧头), 用终端引擎显示; 启动 / 停止 / 重启; "进入" 在当前终端跑 `docker exec -it`。左下角显示当前主机 CPU / 内存 / 网络 (页面在看时探针每 2 秒推)。

两端同名 (#214, 以后搬进 `protocol/src/v1/ui-kit.ts` 与插槽不用改名): 分页 `SidePane` (`files` / `docker`) 与 `SideSwitch`, 面板 `DockerPanel`, 日志 `DockerLogs`, 占用 `HostStats`, 文案与判断 `RUNNING` `ACTION_TEXT` / `DkAction.label` `STOP_HINT` `NO_PROJECT_TEXT` `portText` `execCommand` (Web `client/web/src/term/docker.ts`, 安卓 `ui/term/TermDocker.kt` / `DockerPanel.kt`)。

- Web 界面只用 HX-UI (`client/web/AGENTS.md` 白名单): 分页 `Tabs`, 容器行 `ItemGroup` + `Item` / `ItemTrigger` / `ItemDescription` / `ItemMeta`, 状态 `Badge` (dot + 中文状态), 详情 `Collapsible`, 空态 `Quiet`, 重启与停止 `ConfirmDialog` (失败留在框里), 按钮 `Button` / `TipButton`; 终端页其余件同样换掉了手写 `<button>` `<input>` (快捷键行, 标签改名与关闭, 传输列表头, 查找条, 会话结束条用 `Alert`, 状态用 `Badge`, 票据错误用 `Field`)。
- 安卓只用组件库 (`client/android/AGENTS.md`), 见下文 "安卓"。

### 帧

类型与校验的真源是 `protocol/src/v1/term.ts` 与 `protocol/src/v1/term-fs.ts`。

| 方向 | 帧 |
|---|---|
| App → Hub | `{t:"term_open", sid, subject, ticket, cols, rows, cwd?}` |
| Hub → 探针 | `{t:"term_open", sid, cols, rows, cwd?}` (去掉票据) |
| 探针 → App | `{t:"term_ready", sid, resume, from, trunc?}` |
| 探针 → App | `{t:"term", sid, d, seq}` (d 为 base64, 不超过 64 KB, seq 是这一块第一个字节的序号) |
| App → 探针 | `{t:"term", sid, d}` |
| App → 探针 | `{t:"term_resize", sid, cols, rows}` |
| App → 探针 | `{t:"term_ack", sid, seq}` |
| App → Hub → 探针 | `{t:"term_attach", sid, subject, resume, from, cols?, rows?}` (Hub 去掉 subject) |
| Hub → 一端 | `{t:"term_detach", sid, reason?}` (另一端断了, 会话保留) |
| 双向 | `{t:"term_close", sid, reason?}` (真正结束) |
| App → 探针 | `fs_list` `fs_stat` `fs_read {path, off?, tar?}` `fs_write {path, size, fresh?}` `fs_mkdir` `fs_rename {path, to}` `fs_rm`, 都带 `sid, id` |
| 探针 → App | `{t:"fs_res", sid, id, err?, path?, home?, entries?, more?, stat?, size?, off?, name?}` |
| 双向 | `fs_data {off, d}` `fs_ack {off}` `fs_done {size?}` `fs_cancel {reason?}` |
| App → 探针 | `dk_list` `dk_logs {cid, tail?}` `dk_action {cid, action: start / stop / restart}` `dk_cancel`, 都带 `sid, id` (`term-docker.ts`) |
| 探针 → App | `{t:"dk_res", sid, id, err?, available?, containers?}` `dk_log {d}` (日志块, base64) `dk_end {reason?}` |

### 字体与图标

- 字体: JetBrainsMono Nerd Font Mono (Regular / Bold) 转 woff2, 放 `client/web/public/term/fonts/`, 打开终端时才加载, 不进主包; 回退链 `'JetBrains Mono', 'Sarasa Mono SC', 'Noto Sans Mono CJK SC', 'Source Han Mono SC', 'PingFang SC', 'Microsoft YaHei UI', monospace`, 默认 14px (可调 9 到 28), 开 unicode11 宽度。来源 JetBrains Mono (JetBrains) + Nerd Fonts 补丁, 许可 SIL OFL 1.1, 原文随字体放在 `OFL.txt`。
- 图标: vscode-icons 13.0.0 的图标子集 (约 1068 个 svg) 与映射 `map.json`, 放 `client/web/public/term/icons/`, 懒加载。许可 MIT (vscode-icons team)。
- 重新生成: `python3 tools/gen_term_assets.py --icons <vscode-icons 扩展目录> --font-dir <放 JetBrainsMonoNerdFontMono-*.ttf 的目录> --ofl <OFL.txt>`。安卓复用同一份资源。
- 渲染: `@xterm/xterm` 6 + webgl (不可用或上下文丢失时退回 DOM) + fit / unicode11 / web-links / search / clipboard, 封装在 `client/web/src/term/engine.ts`, 以后换 ghostty-web 只动这一个文件。

### 窄屏

Web 端只做电脑宽度, 终端页是唯一例外 (#206): 手机宽度的 `AppGate` 给一个 "网页终端" 入口, 只渲染终端页 (`App.tsx` 的 `termOnly`)。窄屏是单栏: 标签横滑, 文件树放抽屉, 底部快捷键行 (Esc / Tab / 粘滞 Ctrl Alt / 方向 / `|` `~` `-` `/`), 按 `visualViewport` 高度排版, 软键盘弹出不遮挡。

### 安卓

已做 (#206):

- 协议: `proto/Frames.kt` 认新帧 (`term_ready` 的 `resume` `from` `trunc`, `term` 的 `seq`, `term_detach`, `fs_*` 原样交给 `TermFs`), 发 `term_attach` `term_ack`。
- 断线接回: `ui/term/TermHub.kt` 断线不关窗口, 显示 "重连中", 长连接回来或主机回来后凭证接回 (主机不在时 1 到 15 秒退避, 断开超过 30 分钟放弃), 按 seq 去重, 断线输入排队 (上限 64 KB), 接上回一次 `term_ack` 并每 64 KB 再回; 凭证只在进程内。单测 `TermHubTest`。
- 多标签: `TerminalDialog` 顶部标签栏 (状态点, 关闭), "+" 再开一个同主机的会话 (票据 50 秒内复用, 过了再输密码); 每个标签一个 WebView (`TermPane`), 都留在组合里, 切换不断会话; 关标签结束那个会话, 关窗口结束全部。
- 文件侧栏: `TermFs` (与 Web 同一套 `fs_*` 帧, 下载回 ack, 上传 8 块窗口) + `TermFiles` 界面: 默认 shell 当前目录, 点目录进入, 点文件下载 (系统 "另存为"), 长按打包下载 / 在终端 cd / 改名 / 删除, 上传选手机上的文件, 进度可取消。单测 `TermFsTest`。
- 左栏 (`TermSide`): 顶部 `SideSwitch` (组件库 `Tabs`) 切 文件 / Docker, 底部 `HostStats` (CPU / 内存 / 下行 / 上行, 取资源页 `MetricsState` 的实时点; 终端从资源页打开, 那里 watch 着全部在线主机)。终端窗口固定深色, 左栏与日志在亮色主题下也用组件库的深色令牌 (`TermDark`)。
- Docker (#206): `TermDocker` 与 Web `term/docker.ts` 同一套 `dk_*` 帧, 写法同 `TermFs` (按 id 配对 `dk_res`, `dk_log` / `dk_end` 交给订阅者, 断线全部失败); `Frames.kt` 把 `dk_*` 解析成 `ServerFrame.TermDocker`, `TermHub.docker(sid)` 按会话路由。`DockerPanel` 只用组件库: 按 compose 项目 `HomeSection` + `HomeRow` (标题 = 服务名, 次行 = 镜像, 右侧对外端口与 `SoftTag` 状态), 点开在 `extra` 里给容器 / 镜像 / 状态 / 端口 / 挂载 / 命令与 `HxButton` (日志, 进入, 重启, 停止 / 启动), 三态 `StateBody`, 重启与停止先 `ConfirmDialog`。"进入" 往当前标签发 `execCommand` (与 Web 同一条); "日志" 由 `DockerLogs` 盖在终端区域上, 复用 `assets/term/` 的 xterm 页面并切成只读 (`convertEol`, 不收键盘), 最近 500 行后跟随, 关掉发 `dk_cancel`。单测 `TermDockerTest`。
- 分端 (按窗口宽度, 对应 WindowSizeClass): 宽度 840dp 起左栏常驻终端左边, 更窄时盖在终端上 (标签栏 "侧栏" 打开, 点进入 / 日志 / cd 后自动收起); 600dp 起连接状态写在标签栏右边。
- 组件库新件 (#214, 文件头写对齐的 HX-UI 件, 进画廊 "终端侧栏" 页与 `KitScreenshotTest`, 登记在 `client/android/AGENTS.md`): `Tabs` / `TabItem` (HX-UI Tabs), `ConfirmDialog` / `ConfirmTone` (HX-UI ConfirmDialog, `onConfirm` 可挂起, 失败留在框里)。图标补了 `container` `rotate-cw` `scroll-text` `square-terminal` `arrow-down` (与 lucide-react 同名, `tools/gen_icons.py`)。
- 字体: `assets/term/` 是 xterm 6 + unicode11, 字体用与 Web 同一份 JetBrainsMono Nerd Font Mono (Regular / Bold, `fonts/OFL.txt`), 中文回退系统字体。

旧版安卓不回 `term_ack`: 探针只在客户端回过一次 ack 后才对该会话做流控, 所以旧版不会因输出多而卡住; 但旧版断线时本地就关了窗口, 探针上的会话要等 30 分钟才回收。

还没做: 换 ConnectBot termlib (现在仍是 xterm 6 WebView); 断线后传输自动续传 (现在失败后手动重来, 上传在主机上留的 .hxpart 会被 Web 端的清理或下次同名上传覆盖); 文件图标 (现在只区分目录与文件); `TermFiles` 里的长按菜单与改名 / 新建 / 删除对话框仍是 material3 (`DropdownMenu` / `AlertDialog`, 输入框要等组件库补共享输入件再迁), 标签栏与快捷键行仍是手写深色。真机 / 模拟器上没有跑过界面, 只有编译, 单测与组件库截图。

### 测试

- 端到端: `AIOA_SERVER=http://127.0.0.1:8799 AIOA_SETUP_CODE=<SETUP_CODE> node tools/e2e-term.mjs` (配合 `wrangler dev --local`, 本地需同时给 `AUTH_TOKEN` 与 `TOKEN_SECRET`), 29 项, 含断开重连不丢不重与 fs 上传下载比对。
- 单测: `server/test/terminal-resume.test.ts` (Hub 的 attach / detach / 上限 / fs 鉴权), `server/test/probe-term.test.ts` (环形缓冲, 续传, 流控, fs)。
