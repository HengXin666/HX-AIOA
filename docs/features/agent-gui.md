# Agent GUI: 本地上手

在自己的电脑上用网页驱动 Claude Code / Codex / DSH (#126)。设计与契约见 [design/agent-gui.md](../design/agent-gui.md), [design/agent-gui-impl.md](../design/agent-gui-impl.md)。

Web 里随时可以打开 "Agent → 编程 → 左栏 使用指引" (`#/agent/gui/guide`), 它按当前状态标出卡在哪一步; 新会话页在没就绪时也只显示当前这一步。

## 1. 要装什么

在要跑 Agent 的那台电脑上:

- Node.js 22+ (`node -v`); DSH 适配器要求 22.15+。
- 至少一个已登录, 在终端里能正常用的 Agent, 登录要用跑探针的同一个用户:
  - Claude Code: 运行 `claude`, 在里面输入 `/login`
  - Codex: `codex login`
  - DSH: 先装好 `dsh`, 在终端里能正常对话 (登录或配好 key)
- ACP 适配器不用装: 探针第一次启动某个 Agent 时用 `npx -y` 自动下载 (`@agentclientprotocol/claude-agent-acp`, `@agentclientprotocol/codex-acp`, `@openma/deepseek-harness-acp`), 可能要几分钟, 之后走 npx 缓存。

## 2. 装探针并开启 Agent

### 新主机

App "资源 → 添加主机": 填名字, "Agent" 开关默认打开 (key 带 `probe:agent`), 复制生成的一行命令到那台电脑运行:

```sh
curl -fsSL -A hx-aioa-agent/1 https://你的域名/install.sh | sh -s -- --server https://你的域名 --key <key> --name pc --agent
```

- `--agent`: 下载 `probe-agent*.mjs`, env 里写 `AIOA_AGENT=1`。
- `--agent-listen <地址:端口>`: 直连监听地址, 默认 `127.0.0.1:7841` (隐含 `--agent`)。
- 安装位置, 服务 (Linux systemd, macOS launchd, Windows 计划任务) 与卸载同 [terminal.md](terminal.md); Windows 用添加主机对话框里的 PowerShell 那一行 (`install.ps1`), 已装主机开启 Agent 时同一行去掉 `-Key -Name` 加 `-Agent`。

### 已装的主机

开 Agent 要两样: key 带 `probe:agent`, 主机上 `AIOA_AGENT=1` 并有 `probe-agent*.mjs`。

1. key 加权限: 使用指引 "在已装的主机上开启 Agent" 里点 "加 probe:agent" (或主机卡上 "补上权限")。key 不变, 探针重连后生效。
2. 在那台电脑上, 用当初安装探针的用户重跑安装, 只给 `--agent`:

   ```sh
   curl -fsSL -A hx-aioa-agent/1 https://你的域名/install.sh | sh -s -- --agent
   ```

   不带 `--key` 时 `install.sh` 沿用已装的 env (server, key, 名字, 终端开关, 监听地址, 其它自定义变量), 下载 Agent 模块并重启服务。以 root 装的 (`/opt/hx-aioa-probe`) 把 `sh` 换成 `sudo sh`。没有 systemd 时会先停掉之前后台跑的探针。

只改 env 里的 `AIOA_AGENT=1` 不够, 还缺 `probe-agent*.mjs`, 所以请用上面的命令。不登录那台电脑, 在 Web 上一键远程开启见 #163。

主机开了 Agent 但 key 缺权限时, 主机卡与 Agent GUI 会显示 "此主机开了 Agent 但密钥缺 probe:agent 权限", 点 "补上权限" 即可。

## 3. 配对

在装了探针的那台电脑上用浏览器打开 App → Agent → 编程, 设置 (或使用指引) 里选主机, 输入主账号密码, 点 "配对"。

- 只经 Hub 一次, 之后浏览器直连探针 (`ws://127.0.0.1:7841`), 工作数据不经过 Hub。
- 本期只有本机直连: 其它设备打开时显示 "只能审批"。局域网 (`--agent-listen 0.0.0.0:7841`) 从 https 页面连不了 `ws://`, 要等隧道。
- 设置 → 已配对设备 可以删掉某台设备。

配对与补拉的接口 (只给主账号, `server/src/api-agent-gui.ts`, 类型 `protocol/src/v1/agent-gui.ts`):

- `POST /api/agent-gui/pair` `{ subject, password, device: { id, name, pub } }` → `AgPairResponse` `{ host, pub, routes, device }`: 复核主账号密码 (同终端票据的错锁), 设备公钥经探针长连转给这台主机, 最多等 10 秒主机回话。缺 `subject` 或设备字段不对 400, 主机不在线或没开 Agent 409, 主机没回 504。
- `GET /api/agent-gui/inbox` → `AgInboxResponse` `{ cards, hosts }`: 没答的卡片 (按收到时间升序) 与主机列表, 离线回来补拉用。

## 4. 新会话

新会话页: 选主机, 项目目录, Agent 实例 (首次启动探针写入 Claude Code / Codex / DSH 三个预设, 设置里可加自定义 ACP 命令与环境变量), 可选模型与权限模式, 发第一条消息就开始。

- 第一次用某个 Agent 会提示 "首次启动正在下载适配器"。
- Agent 没登录时会出 "还没登录" 卡: Agent 公布了登录方式就直接点; 否则按上面第 1 节在终端里登录后再试。
- 会话在探针上跑, 关掉网页也继续; 快捷键 Ctrl+N 新会话, Ctrl+[ / Ctrl+] 切换会话。
- 附图: Agent 不收图片时 (如部分 Codex 版本), 图存在探针目录, 发给 Agent 的是保存路径, 时间线照样显示原图。
- 设置 → Agent 实例 → 编辑 可关掉 读写文件 / 终端 两项能力 (关掉后 Agent 用自己的工具), 新建或恢复会话时生效。

## 5. 审批

- 权限模式用 Agent 自己公布的 (默认, 自动改文件, 计划等), 会话输入框旁切换, Ctrl+Shift+A 轮换; 不伪造, 不自动放行。
- Agent 要权限时出审批卡: 允许一次 / 总是允许 / 拒绝 / 拒绝并说明。风险档 (低, 中, 高) 只决定在哪答, 不替你答。
- 顶栏 "工作 | 审批" 切到收件箱; 任一端答了其它端立即撤回。
- 电脑前看着时手机默认静默推送, 60 秒没人答再正常推一次; 设置 → "电脑前看着时手机" 可改为不推或正常推送。

## 6. 手机

本期手机只能审批: 在收件箱里答请求, 看不了完整会话也开不了会话。配对与开会话在电脑上做。

## 7. 和 t3code 的区别

t3code 要在本机另起一个本地服务 (它的 server), 再用浏览器或桌面端连。这里不用: 探针就是本地后端, 和资源监控, 终端是同一个进程, 同一套安装与 key; Hub 只负责配对与转发审批, 工作模式浏览器直连探针。各客户端怎么接 (t3code 的驱动 vs 我们的 ACP 探针, 如何新增一个) 见 [agent-clients.md](../design/agent-clients.md)。

## 8. 跨平台 CI (录制回放)

探针的 Agent 功能在 Linux, Windows, macOS 上各跑一遍端到端, 不连模型: `.github/workflows/agent-xplat.yml` (Node 22)。

- 触发: 只有 Agent 相关的改动 (`tools/probe*`, `tools/e2e-agent-*`, `tools/fixtures/**`, `server/public/install.*`, `client/web/src/agentgui/**`, `protocol/src/v1/agent-gui.ts`, 这个 workflow 本身) 的 push / PR 才跑, 其它改动不跑。手动: `gh workflow run agent-xplat.yml --ref <分支>`, 看结果 `gh run list --workflow agent-xplat.yml`, `gh run view <id> --log-failed`。
- 每个平台跑: `node tools/e2e-agent-platform.mjs` (平台层单测), `node tools/e2e-agent-xplat.mjs` (回放端到端); macOS 再跑 `sh tools/e2e-agent-install.sh`, Windows 再跑 `tools/e2e-agent-install.ps1` (Windows PowerShell 5.1)。安装测试装到临时目录, 文件从仓库拷 (不连服务端), launchd / systemd / 计划任务只用桩记下调用, 不真注册; 检查文件清单整套能 import, env 权限, plist / 计划任务参数, 补开 Agent 沿用配置, 卸载。`e2e-agent-install.sh` 在 Linux 本地也能跑。
- 回放端到端: 先用 npm 把 `tools/fixtures/replay-acp` 装进临时目录 (Windows 上得到 `replay-acp-agent.cmd`, 和 npx / claude 的包装一样), 实例命令就写 `replay-acp-agent`, 探针按 PATH (+ PATHEXT) 找到它, 经平台层起进程。每份录制跑录制的两轮 (工具调用 + 审批; 长命令中途停止), 核对时间线事件种类, 审批次数, stopReason, 会话状态; 再跑一轮合成检查 (读写会话目录外被拒, Windows 下大写路径仍算目录内, 终端带 args / 整条命令走系统 shell, terminal/kill 连孙进程一起杀); 最后关闭会话, 回放 Agent 和它起的孙进程都要没了 (Windows 是 taskkill /T 连 cmd.exe 包装一起)。只跑一份: `node tools/e2e-agent-xplat.mjs claude`。
- 录制 (在装了 Claude Code / Codex 的 Linux 上, 只用免费模型):

  ```bash
  node tools/fixtures/record-acp.mjs run claude --model 'numes-ai/deepseek/deepseek-v4.1-flash:free[1m]' --mode default
  node tools/fixtures/record-acp.mjs run codex --model numes-ai/deepseek/deepseek-v4.1-flash:free --mode read-only
  ```

  实例取本机探针 `instances.json` 里同 id 的那个, `tee` 子命令夹在探针和真 Agent 中间逐行记双向 JSON-RPC; 会话目录是 /tmp 下新建的一次性 git 仓库; `--mode` 要选会要求审批的模式, 否则录不到审批。输出 `tools/fixtures/acp-recordings/<id>.jsonl`: 首行 `_meta` (Agent, 模型, 模式, 两轮 prompt), 之后每行 `{d: c2a | a2c, t: 毫秒, m: JSON-RPC 消息}`。已脱敏: 密钥类字段, Bearer / sk- 等令牌, 邮箱遮掉; 会话目录, 仓库目录, 家目录, 主机名, 用户名换成 `{{CWD}}` `{{REPO}}` `{{HOME}}` `{{HOST}}` `{{USER}}`。提交前再人工扫一遍。
- 回放规则 (`replay-acp/replay-acp-agent.mjs`): Agent 发的消息按顺序发出, 客户端的消息等探针真发来再往下 (请求按方法名对上, 回包 id 换成这次的); Agent 发的请求等探针回包, 回包里的 `*Id` (如 terminalId) 和录制不同时后面照换; 停止 (session/cancel) 等探针真发来才放出 cancelled 回包; `{{CWD}}` 换成这次的会话目录, 路径分隔符按平台换。两条消息之间最多等 `REPLAY_GAP_MS` (缺省 15 毫秒)。
- Agent 适配器升级后行为变了 (新的更新种类, 审批时机, 参数) 就重录, 别手改录制。没做假网关: ACP 层的回放已经覆盖探针要测的部分 (起进程, 审批, 停止, 杀进程树, 路径), 不需要再假一个模型接口。
