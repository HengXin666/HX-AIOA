<p align="center">
  <img src="docs/assets/readme/hero.svg" width="100%" alt="HX-AIOA: 消息总线 + Agent, 一个人的 All In One App">
</p>

<p align="center">
  <a href="https://github.com/HengXin666/HX-AIOA/actions/workflows/deploy.yml"><img src="https://github.com/HengXin666/HX-AIOA/actions/workflows/deploy.yml/badge.svg" alt="部署"></a>
  <a href="https://github.com/HengXin666/HX-AIOA/actions/workflows/android.yml"><img src="https://github.com/HengXin666/HX-AIOA/actions/workflows/android.yml/badge.svg" alt="安卓"></a>
  <a href="https://github.com/HengXin666/HX-AIOA/releases/latest"><img src="https://img.shields.io/github/v/release/HengXin666/HX-AIOA?label=APK&logo=android" alt="APK"></a>
  <img src="https://img.shields.io/badge/Cloudflare-Workers%20%2B%20Durable%20Objects-F38020?logo=cloudflare&logoColor=white" alt="Cloudflare">
  <img src="https://img.shields.io/badge/TypeScript-Kotlin-3178C6?logo=typescript&logoColor=white" alt="TypeScript + Kotlin">
</p>

<p align="center">
  <b>一条长连接, 一个入口: 消息, 服务器, 代码和 Agent 都在这里, 看得见, 接得住, 能动手。</b>
</p>

<p align="center">
  <a href="#定位">定位</a> ·
  <a href="#能做什么">能做什么</a> ·
  <a href="#架构">架构</a> ·
  <a href="#快速开始">快速开始</a> ·
  <a href="#写插件">写插件</a> ·
  <a href="#路线图">路线图</a> ·
  <a href="docs/README.md">文档</a>
</p>

---

## 定位

所有软件交互, 归根到底只有三类:

<p align="center"><img src="docs/assets/readme/interaction.svg" width="100%" alt="软件交互的三类: 只读数据图表, 消息总线, Agent"></p>

1. **只读数据图表**: 给人看的状态与走势。只要 UI 好看, 可视化到位, 谁都做得出来, 没有壁垒。
2. **消息总线**: 在这里和任何人, 任何 Agent 交流。邮件, CI 流水线, 各类通知像适配器一样接进来, 汇成同一份上下文。
3. **Agent**: 第一公民。它看得见总线上的全部上下文, 掌握全局协作, 并能直接动手。

所以 HX-AIOA 本质上是 **"消息总线 + Agent"** 的架构, 再加两条:

- **万物皆插件**: 邮件, GitHub, 网盘, 待办, 地铁通勤, 比价都是插件; 内核只管连接, 协议和界面插槽, 不点名任何插件。
- **一套 Cloudflare 全私有部署**: 服务端只用 Workers + Durable Objects, 跑在免费额度里。数据在你自己的账号下, 任意扩展, 任何人都能搭起属于自己的 App。

它不替代邮箱, GitHub 或 Agent 本身, 而是站在它们之上, 打开就知道: 现在怎么样, 刚刚发生了什么, 有什么正在进行, 我现在能做什么。

## 能做什么

| 模块 | 说明 | 安卓 | Web |
| --- | --- | :-: | :-: |
| 消息 | 群聊与单聊, @ 提醒, 引用转发, 收藏, 合并转发, 已读同步, 系统发送者 | ✅ | ✅ |
| 邮件 | CF 邮件路由 / HX-Email 聚合, 分类, 验证码识别与一键复制, 自动翻译 | ✅ | ✅ |
| 总览 | "需要我" 与 "正在发生", GitHub 贡献与消息热力图 | ✅ | ✅ |
| 资源 | 探针实时指标, 网页终端, Docker, CF 额度 (按时段), GitHub 仓库与分支 | ✅ | ✅ |
| 网盘 | 接入 HX-CF-Drive, 直传, 断点续传, 预览, 分享, 按文件夹授权成员 | ✅ | ✅ |
| 插件市场 | 官方源, 私有源, 第三方源; 信任, 放行, 按账号启用, 资源共享与邀请 | ✅ | ✅ |
| 插件能力 | 服务端插件 SDK, 服务端驱动界面 (views + 插槽), 实时通知与通知按钮, 手机感知 (安卓围栏, 气压) | ✅ | ✅ |
| 群里的 Agent | 群成员的 + 接入本地 Agent 与云 Agent (用户触发, 定时巡群), 只发一句 `帮我按照 <url> 严格操作`; `hxaioa` 命令行与 skill, 被 @ 开工或定时巡群, 后台 Webhook 提醒 | ✅ | ✅ |
| Agent GUI | 对标 t3code 的编程工作台: 经探针以 ACP 驱动 Claude Code / Codex / DSH, 审批, worktree, PR 与 Issue 页, 每轮快照回退 | - | ✅ |

两端界面统一用 **AIOA Kit** (`protocol/src/v1/ui-kit.ts` 为唯一真源, Web 与安卓同名实现), 插件界面只经 `views` + 插槽渲染, 两端看不出是两套 UI。

## 架构

<p align="center"><img src="docs/assets/readme/architecture.svg" width="100%" alt="架构: 适配器接入消息总线, Agent 读全局上下文, 安卓与 Web 双工"></p>

```
Web / 平板 ──WebSocket──┐
                         ├── Worker ── Hub (Durable Object, SQLite, 休眠 WebSocket)
安卓 :link 进程 ─WebSocket┘                    │
                                               └── ACK 超时 → 兜底推送 (MiPush / WxPusher / Web Push)
外部 Agent ──HTTP / hxaioa──┘
探针 ──WebSocket (有人看时才推指标)──┘
```

服务端两个部署目标, 同一份 `server/`: Cloudflare (`wrangler deploy`), 或自托管 (`docker compose up -d`, 用 workerd 跑, 见 [`docs/deploy/docker.md`](docs/deploy/docker.md))。

| 目录 | 内容 | 技术栈 |
| --- | --- | --- |
| [`protocol/`](protocol) | 客户端与服务端共用的消息协议, 唯一真源 | TypeScript |
| [`server/`](server) | Cloudflare 上的服务端 | Workers + Durable Objects (SQLite, 休眠 WebSocket) |
| [`client/web/`](client/web) | Web 端, 随 Worker 静态资源部署 | React 19 + HX-UI 2 + Vite |
| [`client/android/`](client/android) | 原生安卓端 | Kotlin + Jetpack Compose + OkHttp |
| [`plugins/`](plugins) | 官方插件市场 | 清单 + 服务端插件 |
| [`cli/`](cli) · [`skills/`](skills) | `hxaioa` 命令行与 Agent skill | Node.js |
| [`tools/`](tools) | 探针, e2e 自测, 压测, 生成与检查脚本 | Node.js |

**几条硬约束**

- **≤ 3 秒**: 服务端发出到终端展示。消息带递增 `seq`, 断线按 `since` 补拉; 推送只负责唤醒, 消息以服务端为准。
- **后台近零耗电**: 安卓长连接跑在独立 `:link` 进程, 不加载任何 UI 类; 1.5 秒没收到 `ack` 才走兜底推送。后台耗电约 5% (同期微信 13%), 目标 2% 左右。
- **免费额度内**: 只用 WebSocket Hibernation API, 心跳不唤醒 DO; SQLite 只持久化真正的消息, 在线与输入中等瞬时状态不落库。额度红线见 [`docs/deploy/cf-budget.md`](docs/deploy/cf-budget.md)。

## 快速开始

需要 Node.js 22+ 和一个 Cloudflare 账号。

```bash
pnpm install
pnpm run typecheck

# 服务端 (先 pnpm exec wrangler login)
cd server
pnpm exec wrangler secret put AUTH_TOKEN
pnpm exec wrangler deploy
```

```bash
# Web 端 (部署时随服务端发布, 本地开发见 docs/client/web/dev.md)
cd client/web
cp .env.example .env.local   # 填一个服务端地址, 开发时 /api 转发过去
pnpm run dev
```

```bash
# 探针: 在要监控的机器上, App "资源 → 添加主机" 生成一行安装命令
AIOA_SERVER=https://你的域名 AIOA_TOKEN=xxx AIOA_SUBJECT=nas-01 node tools/probe.mjs

# 延迟压测
node tools/bench.mjs --url https://你的域名 --token xxx --count 50
```

- **安卓**: 每次推送自动编译签名 APK 并发布到 [Releases](https://github.com/HengXin666/HX-AIOA/releases), 首次打开填服务端地址与令牌。见 [`docs/deploy/android/signing.md`](docs/deploy/android/signing.md)。
- **数据源**: GitHub, Uptime Kuma 等的接入步骤见 [`docs/features/sources.md`](docs/features/sources.md)。
- **环境变量**: 总表见 [`docs/deploy/env.md`](docs/deploy/env.md)。
- **接入 Agent**: 见 [`docs/agent-guide.md`](docs/agent-guide.md) 与 [`docs/client/cli.md`](docs/client/cli.md)。

> [!NOTE]
> `*.workers.dev` 在中国大陆多数无法直连, 请绑定自己的域名。红米等国产系统需要手动开启自启动, 省电策略 "无限制", 并在多任务页锁定。

## 写插件

插件分层 L0 / L1 / L2a / L3, 从一份清单到带服务端代码的私有包。界面不手写, 用 AIOA Kit 组件经 `views` + `mounts` 挂到两端插槽。

- 插件市场格式: [`plugins/README.md`](plugins/README.md)
- 插件接口与服务端 SDK: [`docs/api/plugins.md`](docs/api/plugins.md), 界面组件目录: [`docs/api/plugin-ui.md`](docs/api/plugin-ui.md)
- 写插件的 skill (选层, 契约, 额度, 验证, 审查清单): [`.agents/skills/hx-aioa-plugin/SKILL.md`](.agents/skills/hx-aioa-plugin/SKILL.md)
- 私有源插件: [`docs/design/private-plugins.md`](docs/design/private-plugins.md), 第三方源模板: [`templates/plugin-index`](templates/plugin-index)

## 路线图

正在进行的专项 (编号指本仓库的 GitHub issue, 详情看原文):

- [ ] [#230](https://github.com/HengXin666/HX-AIOA/issues/230) 全量主题重构: 单一令牌源, 两端同名语义令牌, 插件主题契约
- [ ] [#214](https://github.com/HengXin666/HX-AIOA/issues/214) 统一组件与品牌主题 (AIOA Kit), 插件界面插槽化
- [ ] [#126](https://github.com/HengXin666/HX-AIOA/issues/126) Agent GUI: 手机与电脑驱动 Claude Code / Codex / DSH
- [ ] [#223](https://github.com/HengXin666/HX-AIOA/issues/223) 插件实时通知与手机位置上报
- [ ] [#155](https://github.com/HengXin666/HX-AIOA/issues/155) Web 端: 原生推送, 图表重做, 插件按端兼容
- [ ] [#189](https://github.com/HengXin666/HX-AIOA/issues/189) 每个账号自己接入 GitHub 与个人信息页
- [ ] [#8](https://github.com/HengXin666/HX-AIOA/issues/8) 安卓后台耗电从约 5% 降到 2% 左右

全部议题见 [Issues](https://github.com/HengXin666/HX-AIOA/issues), 产品定位的起点是 [#1](https://github.com/HengXin666/HX-AIOA/issues/1)。

## 参与开发

- 开发规范 (AI Agent 与人共用): [`AGENTS.md`](AGENTS.md), 各端另有 `client/web/AGENTS.md` 与 `client/android/AGENTS.md`
- 全部文档: [`docs/README.md`](docs/README.md)
- 提交格式 `type(scope): 描述`, 类型见 [`.github/commit-convention.yml`](.github/commit-convention.yml)

```bash
pnpm run typecheck   # protocol + server + web
pnpm test            # 服务端单测
pnpm run check:kit   # AIOA Kit 两端齐全, 插件界面文档最新
pnpm run e2e:agent   # Agent GUI e2e
```
