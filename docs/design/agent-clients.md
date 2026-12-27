# Agent 客户端接入说明 (#182)

讲清楚两件事: t3code 怎么接各家客户端, 我们的探针怎么接; 以及想加一个新客户端要做什么。网页里在 Agent 设置 → Agent 实例 → "接入说明" 打开的就是本页。实现细节以代码为准: 探针 `tools/probe-agent*.mjs`, 契约 `protocol/src/v1/agent-gui.ts`, 总方案 [agent-gui.md](agent-gui.md)。

本页只讲 Agent GUI 的客户端。把 Agent 接进群 (本地 Agent, 云 Agent · 用户触发, 云 Agent · 定时巡群) 是另一条路: 主人在会话输入卡 + 或群成员的 + 里生成一句 `帮我按照 <url> 严格操作` 发给 Agent, 见 [agent-kinds.md](agent-kinds.md) 与 [agent-guide.md](../agent-guide.md)。

## 1. 结论

- t3code 每个客户端一个驱动 (`apps/server/src/provider/builtInDrivers.ts`): Codex, Claude, Cursor, Fx, OpenCode, Antigravity, Kiro, Pi, Muse 各一个, 最后一个 `AcpRegistryDriver` 接任意 ACP Agent。各驱动按客户端自己的接口说话 (#182 调研: Codex 走 `codex app-server` 的 JSON-RPC, Claude 走 Claude Agent SDK, Pi 走 `pi --mode rpc`)。
- 我们只有一条路: 探针是一个通用的 ACP 客户端, 相当于 t3code 只留 `AcpRegistryDriver`。客户端只要能在 stdio 上说 ACP (自带, 或有社区适配器), 在设置里填一条启动命令就能用, 不写代码。
- 代价: 客户端的私有能力只有经 ACP (或 ACP 的 `_meta` 扩展) 公布出来的才拿得到; 拿不到的如实不显示, 不猜。

## 2. 对照表

| 客户端 | t3code 驱动 | 本端怎么接 | 本端状态 |
| --- | --- | --- | --- |
| Claude Code | `ClaudeDriver` (Claude Agent SDK) | 适配器 `npx -y @agentclientprotocol/claude-agent-acp` | 预设 `claude` |
| Codex | `CodexDriver` (`codex app-server`) | 适配器 `npx -y @agentclientprotocol/codex-acp`; 本机装了 `codex` 时写 `CODEX_PATH`, 适配器用本机的 | 预设 `codex` |
| DSH (DeepSeek Harness) | 无 | 适配器 `npx -y @openma/deepseek-harness-acp`; 本机有 `dsh` 时写 `DSH_PATH` (真实路径) | 预设 `dsh` |
| OMP (oh-my-pi) | 无 | 自带 ACP: `omp acp`, 写绝对路径 (探针服务的 PATH 里没有也能起) | 预设 `omp`, 只在本机装了 omp 时写入 |
| Pi, Cursor, OpenCode, Antigravity, Kiro, Fx, Muse | 各自驱动 | 没有预设; 有 ACP 服务端 (自带或适配器) 的按第 5 节加自定义实例 | 未预设 |
| 任意 ACP Agent | `AcpRegistryDriver` | 自定义实例 (`kind: custom`) | 可用 |

预设在探针 `tools/probe-agent-const.mjs` 的 `PRESETS`, 首次启动写进 `instances.json`; 后来新增的预设 (如 omp) 对已有主机补一次, 记在设置 `seeded` 里, 用户删了不再加回 (自测 `tools/e2e-agent-presets.mjs`)。

## 3. 探针怎么拉起一个客户端

1. 实例 (`AgInstance`): `id`, `name`, `kind` (`claude` / `codex` / `dsh` / `omp` / `custom`, 只决定图标与预设), `cmd` + `args` + `env`, 能力开关 `fs` / `terminal` (没写 = 开), 默认 `model` / `mode`。存在探针数据目录的 `instances.json`, 网页经 hx `instances/save` / `instances/delete` 改。
2. 起进程: 平台层 `tools/probe-agent-platform.mjs` 按 PATH (+ Windows PATHEXT) 找命令, Windows 的 `.cmd` / `.bat` / `.ps1` 包装照常能起, 子进程补齐登录 shell 的 PATH (bun 写的 omp 之类在服务下也能起); 停止时杀整棵进程树。
3. `initialize`: 协议版本 1; `clientCapabilities` 按实例开关声明 `fs` (读写文件) 与 `terminal`, 另外声明 ACP v2 的提问表单 (`elicitation.form`) 与终端事件 (`_meta.terminal_update` / `terminal_output_chunk`); 关掉的能力对应请求也不接。
4. 开会话: `session/new` 带工作目录与 `mcpServers` (跨 CLI 编排的 stdio MCP, #192)。很久没聊再发消息时按 Agent 公布的能力依次试 `session/resume` (`sessionCapabilities.resume`), `session/load` (`loadSession`), 都不行就在同一目录开新会话, 下一条消息带上之前的对话。
5. 登录: `session/new` 报要登录且 `initialize` 回了 `authMethods` 时, 进程留着, 网页显示登录卡, 选一个方法调 hx `agent/authenticate`。
6. 会话中: 模型 / 强度 / 权限模式只用 Agent 公布的 `configOptions` / `modes` / `models` (读不到如实显示原因); 附件按 `promptCapabilities` 适配 (声明了 image / audio 原样发, 否则存成文件换成带路径的一句话); 审批卡来自 `session/request_permission`, 风险档只决定在哪答。

## 4. 能力差异 (只列代码里认的)

| 能力 | 怎么判断 | 已知情况 |
| --- | --- | --- |
| 插话不打断 (steer) | `initialize` 回 `_meta.steering.supported`, 走 `_session/steering` | OMP 声明 (19.0.1 实测注入成功); 没声明的打断后先发 |
| 额度 / 速率限制 | Claude Code 在 `usage_update._meta["_claude/rateLimit"]` 与错误 data 里报; 其次本机 magpie 的 `usage/quotas` | Codex 不发结构化额度, 只能看 magpie; 都没有就不显示 |
| 恢复会话 | `sessionCapabilities.resume` / `loadSession` | 按 Agent 公布; 都没有就开新会话并交接上下文 |
| 图片 / 音频 / 内嵌资源 | `promptCapabilities` | 不支持时探针存文件或展开成文字 |
| 提问表单, Agent 自己的终端 | ACP v2 `elicitation`, `terminal_*` 事件 | 发了就渲染, 没发不影响 |
| 中途换客户端 | 探针 `session/switch` (同一会话, 带上之前的对话) | 任意两个实例之间都行 |

## 5. 新增一个客户端

### 只想用: 加自定义实例 (不改代码)

1. 先在主机上手动跑一次启动命令, 确认它在 stdio 上说 ACP (能回 `initialize`)。
2. Agent 设置 → Agent 实例 → 自定义命令: 种类选 `custom`, 填显示名, 命令, 参数 (空格分隔), 环境变量 (每行 `KEY=值`); 不想让客户端经探针读写文件或开终端就关掉对应开关。
3. 保存后在新会话的模型菜单里选它。模型列表读不到时, 设置 → 诊断看原因。

### 想做成预设 (带图标, 首次自动写入)

按 "协议先改" 的顺序, 同一个 PR 里:

1. `protocol/src/v1/agent-gui.ts` 的 `AG_INSTANCE_KINDS` 加种类, `AG_INSTANCE_PRESETS` 加一行 (显示名, 启动命令, 终端登录说明; 设置页预设, 上手指引, 未登录卡都读它, 不要在网页按种类写分支)。
2. 探针 `tools/probe-agent-const.mjs` 的 `PRESETS` 与 `INSTANCE_KINDS` 加一条; 只在本机装了命令时才写入的用 `needs`; 要用本机程序替换适配器自带运行时的, 照 `probe-agent-store.mjs` 的 `presets()` 写环境变量。改了探针行为, `tools/probe.mjs` 与 `protocol/src/index.ts` 的 `PROBE_VERSION` 一起加一。
3. 网页: 图标与品牌 `client/web/src/agentgui/brands.ts`; Agent 公布的英文权限模式名在 `client/web/src/agentgui/constants.ts` 的 `MODE_ZH` 补中文。
4. 客户端有私有扩展 (`_meta` 字段, 自定义方法) 时: 只在它公布时用, 没有就不显示, 不编数字 (参照 `agentgui/limits.ts`)。
5. 验证: `node tools/e2e-agent-presets.mjs`, `pnpm run e2e:agent`, `pnpm run typecheck`; 想进跨平台 CI 就照 [agent-gui.md 第 8 节](../features/agent-gui.md) 录一份真流量 (只用免费模型)。在本页第 2 节表里加一行。

## 6. 排查

- 起不来: 设置 → Agent 实例 看命令; 主机上 `which <命令>`; 服务下 PATH 不全时把命令写成绝对路径。
- 读不到模型 / 要登录: 会话里的提示与登录卡写着原因; 设置 → 诊断 有每次 hx 请求的耗时与成败 (只在本机, 不上报)。
- 真机联调: `node tools/dev-agent-real.mjs` (数据放临时目录, 不动正在跑的探针) 加 web dev `?agmock&agpair=<配对地址>`。
