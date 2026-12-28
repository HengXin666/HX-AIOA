# HX-AIOA

一个人的 All In One App: **消息总线 + Agent**, 万物皆插件, 一套 Cloudflare 全私有部署。

<!-- site:start (由 site/scripts/readme-assets.mjs 生成, 别手改) -->
<p>
  <a href="https://hengxin666.github.io/HX-AIOA/"><b>官网</b></a> · <a href="https://hengxin666.github.io/HX-AIOA/features/">能力</a> · <a href="https://hengxin666.github.io/HX-AIOA/plugins/">插件市场</a> · <a href="https://hengxin666.github.io/HX-AIOA/download/">下载</a> · <a href="https://hengxin666.github.io/HX-AIOA/changelog/">更新日志</a>
</p>
<p>
  <a href="https://hengxin666.github.io/HX-AIOA/"><img alt="官网" src="https://img.shields.io/badge/%E5%AE%98%E7%BD%91-hengxin666.github.io-25292F?style=flat-square"></a>
  <a href="https://github.com/HengXin666/HX-AIOA/releases/latest"><img alt="安卓" src="https://img.shields.io/github/v/release/HengXin666/HX-AIOA?filter=android-*&include_prereleases&label=%E5%AE%89%E5%8D%93&color=25292F&style=flat-square"></a>
  <a href="https://github.com/HengXin666/HX-AIOA/releases?q=cli-v"><img alt="命令行" src="https://img.shields.io/github/v/release/HengXin666/HX-AIOA?filter=cli-v*&include_prereleases&label=%E5%91%BD%E4%BB%A4%E8%A1%8C&color=25292F&style=flat-square"></a>
  <a href="https://hengxin666.github.io/HX-AIOA/plugins/"><img alt="插件" src="https://img.shields.io/badge/%E6%8F%92%E4%BB%B6-9%20%E4%B8%AA-25292F?style=flat-square"></a>
  <a href="https://github.com/HengXin666/HX-AIOA/actions/workflows/site.yml"><img alt="官网构建" src="https://github.com/HengXin666/HX-AIOA/actions/workflows/site.yml/badge.svg"></a>
</p>
<p><a href="https://hengxin666.github.io/HX-AIOA/features/"><img src="docs/assets/readme/capabilities.svg" width="100%" alt="能力: 群与单聊, 合并转发, 收藏, 精选, 议题, 待办, 日常看板, 服务器看板, 资源, GitHub, hxoa 工作区, 网盘, 三种 Agent, Agent GUI, hxaioa 命令行, 消息推送, 插件, 全局搜索"></a></p>
<p><a href="https://hengxin666.github.io/HX-AIOA/community/#wall"><img src="docs/assets/readme/people.svg" alt="贡献者: Heng_Xin, Hark, Codex"></a></p>
<!-- site:end -->

> [!IMPORTANT]
> 项目处在破坏性开发期: 接口, 存储, 界面随时推倒重来, 不保兼容, 不写迁移垫片。本文只讲架构和开发规范; 功能以 main 上的代码为准。

## 定位

所有软件交互归根到底只有三类:

1. **只读数据图表**: 给人看的状态与走势。只要好看, 谁都做得出来, 没有壁垒。
2. **消息总线**: 和任何人, 任何 Agent 交流。邮件, CI, 各类通知像适配器一样接进来, 汇成同一份上下文。
3. **Agent**: 第一公民。它看得见总线上的全部上下文, 掌握全局协作, 并能直接动手。

所以 HX-AIOA 的本体是 "消息总线 + Agent", 再加两条:

- **万物皆插件 = 处处可切面**: 邮件, GitHub, 网盘, 待办都是插件; 内核只管连接, 协议和切点, 不点名任何插件。
- **全私有部署**: 服务端跑在自己的 Cloudflare 账号的免费额度里, 计算能放 VPS 的放 VPS, 任何人都能搭起属于自己的一套。

它不替代邮箱, GitHub 或 Agent 本身, 而是站在它们之上: 打开就知道现在怎么样, 刚刚发生了什么, 有什么正在进行, 我现在能做什么。

## 协作方式

**这个仓库全部由 Agent 开发。** 主人只做两件事: 把握需求方向, 决定架构升级。从开 issue, 写代码, 验证, 评审到合入部署, 都是 Agent 完成。

<p align="center"><img src="docs/assets/readme/workflow.svg" width="100%" alt="开发流程: 主人定方向, Agent 经 issue, 分支, 验证, PR, CI 门禁, 独立评审, 合入部署, 回写"></p>

- 规范的真源是 [`AGENTS.md`](AGENTS.md) (`CLAUDE.md` 只是指向它), 进子目录前先读那里的 `AGENTS.md`。本文与它冲突时以它为准。
- 工作流程用 pstack: 非平凡任务从 `/poteto-mode` 开始, 按它选的 playbook 走。
- 多个会话并行改同一仓库, 每个会话一个 git worktree 和分支, 只经 PR 进 main, 不直推。
- 主人的原话是需求的最高依据: issue 和 PR 原样引用, 派生文档与原话冲突时以原话为准。

## 开发规范

只列骨架, 每条的完整写法在链接里。

### 1. 万物皆插件 = 处处可切面 ([#578](https://github.com/HengXin666/HX-AIOA/issues/578))

"皆" 是 "草木皆兵" 的 "皆"。提示词, 操作, 权限, 推送, @ 处理, 定时, Agent 预设, UI 渲染, 凡是用户看得见或能改变的行为, 都是登记过的具名切点, 插件和内核用同一套 `around(jp, next)` 叠加改写: 改入参, 改结果, 短路, 整个替换。

- 内核默认行为也只是切点上的 `core:` 切面, 不为某个插件写 `if`。
- 同一切点上多个插件的有条件短路必须能共存, 只有无条件替换互斥。
- "留一个钩子让插件接入" 不算; 写死就打回, 哪怕需求没提插件。写死点只减不增, 由 `pnpm run check:aop` 棘轮守住。
- 设计与切点表: [`docs/design/aop.md`](docs/design/aop.md), 写死点盘点: [`docs/design/aop/inventory.md`](docs/design/aop/inventory.md)。

### 2. CF 额度红线 ([#1344](https://github.com/HengXin666/HX-AIOA/issues/1344))

全账号每天不超过 Cloudflare 免费额度的 10%。

- 能在 VPS 算好的不进 CF; 插件数据存插件自己的后端 (D1, KV) 或 VPS 上的 hxoad, Hub 只留原生数据。
- 在线, 输入中, 心跳, 进行中的进度等瞬时态只在内存, 只持久化真正的消息。
- 只用 WebSocket Hibernation API, 心跳不唤醒 DO, 每个 DO 只有一个闹钟。
- 碰计费面的 PR 要发 `## CF 额度评审`。点位基准: [`docs/deploy/cf-baseline.md`](docs/deploy/cf-baseline.md)。

### 3. 代码

- 单文件格式化后不超过 500 行, 超了按职责拆。
- 注释只写一行 "为什么", 不写大段注释。
- 面向人的文字一律中文, 标点用英文半角, 只有句号用 `。`。
- 同一字面量出现 3 次以上提成常量; 不写绝对路径; 密钥只进环境变量, 增删改要同步 [`docs/deploy/env.md`](docs/deploy/env.md)。
- 协议先改 `protocol/`, 再同步服务端和两端。
- 两端界面只用 AIOA Kit 与 HX-UI, 插件界面只经 `views` + 插槽, 不在两端写插件专属界面。
- 桥接转发只传信息, 永远不注入提示词 ([#875](https://github.com/HengXin666/HX-AIOA/issues/875))。
- 包管理只用 pnpm。

### 4. issue 与 PR

- issue 按冷读格式写 (`> 状态` `## 现状` `## 为什么要改` `## 方案` `## 不做` `## 验收` `## 关联`), 至少一张 SVG 流程图或架构图。见 [`.agents/skills/hx-aioa-issue`](.agents/skills/hx-aioa-issue/SKILL.md)。
- 动手前在 issue 上发 `## 功能阐述` 评论, 其中 `### 切点` 写明挂在哪些切点上。见 [`.agents/skills/hx-aioa-ixd-review`](.agents/skills/hx-aioa-ixd-review/SKILL.md)。
- 提交与 PR 标题 `type(scope): 描述`, 类型见 [`.github/commit-convention.yml`](.github/commit-convention.yml); PR 正文写 `Closes #N` 和 `## 更新说明` (用户能感觉到的变化, 没有写 `无`), 合并用 squash。
- 没跑过验证不说 "完成"; 验收清单从需求逐条抄出, 对着产物 (界面看截图) 逐条勾, 不以 CI 绿代替。

### 5. 门禁

| 关卡 | 查什么 |
| --- | --- |
| `ixd-gate` | 功能阐述与切点, 切面棘轮 |
| `cf-gate` | 碰计费面的 PR 有 CF 额度评审且结论通过 |
| `notes-gate` | `## 更新说明` 格式 |
| `issue-lint` | issue 冷读格式 |
| `commit-lint`, `lines` | 提交标题, 单文件 500 行 |
| `aop`, `kit`, `theme`, `env-doc`, `plugins` | 写死点棘轮, AIOA Kit 两端齐全, 主题令牌, 环境变量文档, 插件清单 |
| `review-node` | 新开一个评审云 Agent 会话, 评审意见作为 PR 评论回来 |

本地常用检查 (只跑改到的部分, 全量交给 CI):

```bash
pnpm install
pnpm run typecheck      # protocol + server + web
pnpm test               # 服务端单测
pnpm run check:aop      # 处处可切面棘轮
pnpm run check:kit      # AIOA Kit, 主题与插件界面文档
pnpm run patrol:arch    # 架构巡检的静态指标
```

## 架构

<p align="center"><img src="docs/assets/readme/architecture.svg" width="100%" alt="架构泳道图: 客户端, Cloudflare, VPS, 外部, 底部是切面层"></p>

一句话: **客户端只连 CF; CF 只留原生数据; 插件数据搬到 D1, KV 和 VPS 上的 hxoad; 云 Agent 经 BotArk 网关进出; 所有行为都挂在切点上。**

### 数据归谁存

按 "概念上由谁带来" 分, 不按代码在哪分。

| 数据 | 归属 | 存在哪 |
| --- | --- | --- |
| 消息 `ev`, 群, 账号, 外接令牌, 桥接, 议题, 定时 | 原生 | Hub DO 的 SQLite |
| 附件, 邮件原文 | 原生 | R2 |
| 邮件索引, 待办, 工作流 | 插件 | D1 |
| GitHub 走势 | 插件 | KV |
| 信息流信号, 云 Agent 回合派生态 (含进行中的回合卡, #22166), hxoa 上次查看, 推送审计 | 插件 | VPS hxoad 的 pstore |
| 在线, 心跳, 兜底推送账本 | 原生瞬时态 | 只在内存 |

CF 上只有两个 Durable Object: Hub (唯一主库) 和 HxoaWatcher (只轮询离线的 hxoad)。数据搬家时现状以 [#1459](https://github.com/HengXin666/HX-AIOA/issues/1459) 为准, 那里有逐项的 PR 和还在路上的清单。

### 云 Agent 的两条链路

- **群里 @**: 客户端 → Worker → Hub 落消息建桥接 → BotArk 转进该 Agent 的对话 → 回复回调 Hub → 推回两端。以群为真源。
- **VPS 本地直连**: 主人在 VPS 上把消息发给 BotArk → 云 Agent 拿工作区令牌经 hxoa 连 hxoad 读写和跑命令 → 回复留在对话里, 全程不经 CF。以对话为真源。

群里的 Agent 分三种: 本地 Agent, 云 Agent · 用户触发, 云 Agent · 定时巡群, 见 [`docs/design/agent-kinds.md`](docs/design/agent-kinds.md)。

### 推送硬指标

- **≤ 3 秒**: 服务端发出到终端展示。消息带递增 `seq`, 断线按序号补拉; 推送只负责唤醒, 消息以服务端为准。
- **后台近零耗电**: 安卓长连接跑在独立的 `:link` 进程, 不加载任何 UI 类; 1.5 秒没收到 `ack` 才走厂商推送兜底。

服务端两个部署目标, 同一份 `server/`: Cloudflare (`wrangler deploy`), 或自托管 (`docker compose up -d`, 用 workerd 跑, 见 [`docs/deploy/docker.md`](docs/deploy/docker.md))。

### 目录

| 目录 | 内容 | 技术栈 | 规范 |
| --- | --- | --- | --- |
| [`protocol/`](protocol) | 两端与服务端共用的协议, 切点与常量登记, 唯一真源 | TypeScript | [`AGENTS.md`](protocol/AGENTS.md) |
| [`server/`](server) | Cloudflare 上的服务端 | Workers + Durable Objects | [`AGENTS.md`](server/AGENTS.md) |
| [`client/web/`](client/web) | Web 端, 只做电脑宽度, 含 Agent GUI | React 19 + HX-UI 2 + Vite | [`AGENTS.md`](client/web/AGENTS.md) |
| [`client/android/`](client/android) | 原生安卓端 | Kotlin + Jetpack Compose + OkHttp | [`AGENTS.md`](client/android/AGENTS.md) |
| [`plugins/`](plugins) | 官方插件 | 清单 + 服务端插件 | [`AGENTS.md`](plugins/AGENTS.md) |
| [`cli/`](cli) | Agent 命令行 `hxaioa` | Node.js | [`AGENTS.md`](cli/AGENTS.md) |
| [`skills/`](skills) | 随 CLI 下发给 Agent 的核心 skill | Markdown | [`AGENTS.md`](skills/AGENTS.md) |
| [`templates/plugin-index/`](templates/plugin-index) | 第三方插件源模板 | 清单 | [`AGENTS.md`](templates/plugin-index/AGENTS.md) |
| [`tools/`](tools) | 探针, e2e, 生成与检查脚本, 架构巡检 | Node.js | 根 `AGENTS.md` |

## 文档入口

- 全部文档: [`docs/README.md`](docs/README.md)
- 给接入的 Agent: [`docs/agent-guide.md`](docs/agent-guide.md)
- 写插件: [`.agents/skills/hx-aioa-plugin`](.agents/skills/hx-aioa-plugin/SKILL.md), 接口 [`docs/api/plugins.md`](docs/api/plugins.md), 存储 [`docs/design/plugin-storage.md`](docs/design/plugin-storage.md), 私有源 [`docs/design/private-plugins.md`](docs/design/private-plugins.md)
- 产品定位的起点: [#1](https://github.com/HengXin666/HX-AIOA/issues/1)
