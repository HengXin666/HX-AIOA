# 文档索引

先看根目录 `README.md` (是什么, 怎么跑), 开发规范见 `AGENTS.md`。类型定义的真源是 `protocol/src/v1/`, 文档给语义与例子。

## 接口 `api/`

| 文档 | 内容 |
|---|---|
| [v1.md](api/v1.md) | 总契约: 账号, 邀请与多人群, 接入 key, 事件模型, 规则, Agent, 工作台, 设置 |
| [agent-tasks.md](api/agent-tasks.md) | Agent 与任务 (#4): 注册与心跳, `TaskOp`, 用户动作, 排队与查询 (从 v1.md §6 拆出) |
| [stream.md](api/stream.md) | `/api/v1/stream` WebSocket 帧 |
| [projects.md](api/projects.md) | 工作区与项目 (#259): 层级, 身份, 可见性, 权限表, 接口, projects 帧, 迁移 |
| [chat.md](api/chat.md) | 群资料, 群消息, 群里的 Agent, 引用转发, 收藏, HTML 卡片 |
| [push-bot.md](api/push-bot.md) | 群推送机器人 (#718): 群里建一把只往本群发的令牌, 脚本与 GitHub Actions 直接 POST, 轮换与吊销, 切点 bot.send |
| [ctx.md](api/ctx.md) | 外接令牌 (#266): 外部 Agent 查聊天上下文, 监听 @ 触发, 回帖; 令牌与过滤器管理 |
| [space.md](api/space.md) | 作用域文件 (#2263): 跟着项目 / 域 / 群 / 工作区走的 skill, 记忆, 文档, 规章; 树, 正文, 历史, 写删, 切点 files.write.allow, 触发包戳 |
| [topics.md](api/topics.md) | 议题 (#830): 群下的一级线程, 议题卡与改卡留痕, 人与外接令牌的接口, 触发包里的议题上下文, 切点 |
| [prompts.md](api/prompts.md) | 提示词 (#313): 注册表, 变量与校验, 仅主账号的覆盖接口, prompts 帧, 怎么生效 |
| [hxoa.md](api/hxoa.md) | hxoa 管理接口: 内置插件 `hengxin666.hxoa`, 按账号独享 (#97, #104, #200) |
| [connectors.md](api/connectors.md) | 各来源适配器的字段映射, 去重与分组 |
| [spaces.md](api/spaces.md) | 工作台布局与组件 |
| [plugin-ui.md](api/plugin-ui.md) | 插件界面: AIOA Kit 组件目录, 写法示例, 插槽与图标 (由 `pnpm run gen:ui-docs` 生成, #214) |
| [theme.md](api/theme.md) | 主题令牌与主题插件契约 1.1: 语义令牌, 旧名别名, tone 表, 用户外观 (由 `pnpm run gen:theme` 生成, #230) |
| [github.md](api/github.md) | GitHub 页面接口 |
| [github-direct.md](api/github-direct.md) | GitHub 直连 hxoad 契约 (#1354): 端点, 数据形状, 总览令牌鉴权, 404 与断开时读云端快照 |
| [ctx-relay.md](api/ctx-relay.md) | 监听与巡检读的 VPS 读副本 (#1409): 直连谁, Hub 的 relay 流帧, hxoad 同形只读接口, 回落规则 |
| [cloud-agent.md](api/cloud-agent.md) | 云 Agent 网关插件: 接入与令牌加密, 工作区与分组, 后台提醒 Webhook, 额度归一 |
| [plugins.md](api/plugins.md) | 插件市场与安装, 白名单, 账号启用与依赖检查, 单选改选, 插件设置, 开发模式, 服务端插件 (L2a, `defineServerPlugin`), 扩展点契约与事件, 握手三档, 插件数据 pdata, 待办插件 |
| [bgm.md](api/bgm.md) | 番剧记录插件 (bgm.tv): OAuth / PAT 连接, 每日放送, 搜索, 我的收藏 |
| [metro.md](api/metro.md) | 地铁通勤插件: 算路, 行程, 位置上报, 到站数据源接口 |
| [rules.md](api/rules.md) | 规则引擎: 匹配顺序, 动作, 降噪 |

## 功能 `features/`

| 文档 | 内容 |
|---|---|
| [workspace-ready.md](features/workspace-ready.md) | 工作区能不能干活 (#2024, 议题 #27878): 复盘定论, 主人提过多次的逐条对照, 唯一判据 wsBlockOf, 报到自检, 硬规则与排障 runbook |
| [review-item.md](features/review-item.md) | 评审件 (#2025): 主人说评审 / 给我看 / 图例 / 效果图 / 定版自动登记, 状态表 (待出图 → 待评审 → 已点头 / 已驳回), 完整性门禁, L1-L3 与关键词默认, 1:1 同视口验收, 待我评审队列, 切点 `review.*`, 存量四件 |
| [topic-ref.md](features/topic-ref.md) | 聊天里引用议题 (#1782): `议题#号` 格式与不认的写法, 三种版式 (胶囊 / 紧凑 / 文字链, 外观里选, 默认胶囊), 点了进议题页, 看不到的原样文字, 两端入口与切点 |
| [ext-link.md](features/ext-link.md) | 聊天里的外部链接胶囊 (#1852): 本机拆短名与本机标题, 不发请求, 存的仍是原 URL; 四种版式 (胶囊 / 紧凑 / 文字链 / 原样网址, 默认胶囊) 与三个开关, 两端入口分期与切点 |
| [release-notes.md](features/release-notes.md) | 更新说明与更新页 (#787): PR 正文的 `## 更新说明` 段 (- 功能区 \| 一句话), notes-gate, 部署时生成 release-notes.json, 侧栏 更新动态, 更新页与新版本弹窗, 对照 Multica |
| [cli-direct.md](features/cli-direct.md) | CLI 直连 BotArk (#1348): `hxaioa direct` 看人员池, 查额度, 发任务等回复, 听终局事件, 对 CF 0 个请求; 密钥来源, 本地缓存与失效, 省额度估算 |
| [dispatch-stats.md](features/dispatch-stats.md) | 按群调度统计 (#1159): 云 Agent 页近 3 天每群派活, 完成, 失败, 超时, 在跑; 读时算一条 SQL 走两个部分索引, 不轮询 |
| [dispatch-fails.md](features/dispatch-fails.md) | 派活没接成 (#1294): 落定出错按策略拒接 / 工作区没开 / 没额度 / 超时没回应四类记, 总览与云 Agent 页给计数与名单 (原话链接), 拒接过的不再派 |
| [turn-offload.md](features/turn-offload.md) | 回合过程状态存插件后端 (#22166): 进行中的回合卡存主人 VPS, 实时走临时帧 `turn`, 刷新与 DO 醒来补回「正在…」卡 (原地盖在首段那一行上), 首段插一行 ev 定位置, 落定原地写它 (回执的 @ 并进它); 切点 `agent.turn.load` / `store` / `replay` / `receipt.post`, 前后行数 |
| [turn-receipt.md](features/turn-receipt.md) | 回合回执与回执监听 (#1209): 桥接回合落定时服务端 @ 回发起人一次; 云 Agent 页 "回执监听" 与 `hxaioa ctx receipts` 看谁在听, 回执数, 省下的等待; 读时算, 不轮询 |
| [quant-compare.md](features/quant-compare.md) | 量化可比化 (#1736): 调度统计, 派活没接成, 回执监听, CF 按时段每个数带现值, 和谁比, 好坏, 一句结论; 口径统一与每日汇总表 quant_day |
| [handoff-quant.md](features/handoff-quant.md) | 交接量化底座 (#2420): 每次派活 / 交接 / 断链记一行观测, 按天按件汇成转手, 深度, 乒乓, 假完成, 空转五个量的样本, 影子检测器只记不拦, 读接口出 P50 / P90 / P95 |
| [scope-agent.md](features/scope-agent.md) | 范围 Agent: 一次接入在工作区 / 项目 / 域内各群通用, 桥接每群一个对话, 3 个坑位与排队 (#723) |
| [cloud-agent-webhook.md](features/cloud-agent-webhook.md) | 回复完成回调 (Webhook), 直连事件流的跨域, 续传与心跳; 含 AIOA 侧实现说明 |
| [mail.md](features/mail.md) | 邮件聚合: CF 邮件路由 / HX-Email / 通用推送, 分类, 搜索, 正文存储 |
| [translate.md](features/translate.md) | 翻译: 微软 F0, 分段, 缓存, 每月自动停止 |
| [sharing.md](features/sharing.md) | 共享: 插件资源按邀请给别的账号 (待办分区), 内核共享面板, 限额与安全边界 (#204) |
| [code-review.md](features/code-review.md) | 代码评审插件: PR 推新提交后云 Agent 新会话审, 闸门核对后一次 review 发出行评与总评, 需改发回作者会话 (#2273, 取代独立评审节点 #769) |
| [workflow.md](features/workflow.md) | 用户工作流: 群资料或设置里编排, 每个 Agent 节点选本群桥接云 Agent 写提示词, 运行时在群里依次 @, 上一步回复传给下一步 (#819) |
| [gh.md](features/gh.md) | GitHub 授权插件: 服务端保管令牌, 仓库范围, Agent 代办 issue, 待办与 issue 同步, 外部接入 (MCP) |
| [github-quota.md](features/github-quota.md) | GitHub Actions 额度: 本月全局与分仓库分钟, 侧栏 / 底部岛入口, 缺权限说明, 缓存与成本 (#766) |
| [feed.md](features/feed.md) | 统一推送卡片: feed 格式, 信息流展示, 用过 / 失效标记 |
| [files.md](features/files.md) | 文件: R2 存储, 票据, 额度 |
| [drive.md](features/drive.md) | 网盘: 接入 HX-CF-Drive 浏览, 上传下载, 分享 (#154) |
| [multi-user.md](features/multi-user.md) | 多用户: 主人与成员各能看什么, 网盘 / GitHub 授权 (#188) |
| [sources.md](features/sources.md) | 接入数据源 (GitHub, Uptime Kuma 等) 的操作步骤 |
| [metrics.md](features/metrics.md) | 实时指标的懒更新 |
| [terminal.md](features/terminal.md) | 一行安装探针, 经探针中转的终端 |
| [docker.md](features/docker.md) | Docker 独立页: 按 compose 项目看容器, 详情, 日志, 找到 compose 配置文件 (#206) |
| [agent-gui.md](features/agent-gui.md) | Agent GUI 本地上手: 要装什么, 探针 --agent, 已装主机开启, 配对, 新会话, 审批 |
| [idle-watch.md](features/idle-watch.md) | Hub 检测与升级 (含无人干活对账): 卡点静音 @ 调度方, 乒乓 / 等待环 / 超轮 / 超时 / 租约过期影子检测与升级链 (#2421), 议题关联全关提示结单, 选人时回填最近可信额度 (#1783) |
| [prompts.md](features/prompts.md) | 提示词业务地图: 四类 Agent (群, 外接机器人, 云, 工作区) 为什么接, 哪个时刻经哪条路收到哪段提示词, 哪些不需要 (#313) |
| [../plugins/README.md](../plugins/README.md) | 插件市场格式 |

## 给 Agent

| 文档 | 内容 |
|---|---|
| [agent-guide.md](agent-guide.md) | Agent 接入说明。地址已写进各 Agent 的长期指令, 不要移动或改名 |
| [client/cli.md](client/cli.md) | `hxaioa` 命令行: 配置一次就能收发消息, 长连监听 |
| [agent-push.md](agent-push.md) | 仅推送接法: Agent 用自己的定时任务跑主人的任务, 有结果才推到群里 (#168, #201) |
| [../.agents/skills/hx-aioa-plugin/SKILL.md](../.agents/skills/hx-aioa-plugin/SKILL.md) | 插件开发 skill: 选层 (L0 / L1 / L2a / L3), 清单与扩展点契约, 服务端插件 SDK, 依赖与事件, 额度约束, 按端兼容, 验证与上架, 审查清单; 插件链路改了要同步它 (#176) |
| [../.agents/skills/hx-aioa-ixd-review/SKILL.md](../.agents/skills/hx-aioa-ixd-review/SKILL.md) | 交互评审 skill: issue 上的 `## 功能阐述` 格式, 对照主流 IM 的 `## 交互评审`, CI `ixd-gate` 的规则 (#502) |
| [../.agents/skills/hx-aioa-issue/SKILL.md](../.agents/skills/hx-aioa-issue/SKILL.md) | issue 写法 skill: 冷读格式, 正文骨架, CI `issue-lint` 规则 |

## 部署与运维 `deploy/`

服务端与通用的在根目录, 某一端专属的放 `deploy/<端>/`。

| 文档 | 内容 |
|---|---|
| [cf-budget.md](deploy/cf-budget.md) | CF 免费额度的每项目标与红线, 怎么回看 (#169) |
| [cf-baseline.md](deploy/cf-baseline.md) | CF 点位基准: 每个读写 DO SQLite 的点位每次读写几行, 每天几次, PR 的 `## CF 额度评审` 按它比 (#1043 #1080) |
| [env.md](deploy/env.md) | 环境变量与密钥总表 (必填, 可选, 插件携带), 改变量必须同步 |
| [cloudflare.md](deploy/cloudflare.md) | 服务端部署 (Workers, 密钥, CI) |
| [upgrade.md](deploy/upgrade.md) | 升级与回滚: 迁移前的 DO 书签与恢复, 数据版本闸门, expand/contract 门禁, 部署后冒烟回滚, 部署会断哪些连接与各端怎么续上 (#2460) |
| [docker.md](deploy/docker.md) | 自托管: docker compose 起 workerd 跑同一份服务端, 数据卷, 反代, 升级备份, 与 CF 的能力差异 (#1480) |
| [cf-usage.md](deploy/cf-usage.md) | CF 额度页与免费额度 |
| [android/signing.md](deploy/android/signing.md) | 安卓签名与自动发布 |
| [web/push.md](deploy/web/push.md) | Web Push: 生成 VAPID 密钥, 配置, 何时发, 限制 (浏览器没运行收不到, Chrome 走 FCM, iOS 要添加到主屏幕) |
| [android/update-proxy.md](deploy/android/update-proxy.md) | 安卓自动更新与订阅代理 |

## 客户端开发 `client/`

按端分目录, 与代码目录 `client/<端>/` 和 issue 标签 (`安卓` / `Web`) 一一对应; `cli.md` 是 Agent 命令行, 不属于某一端。

| 文档 | 内容 |
|---|---|
| [android/ui-gallery.md](client/android/ui-gallery.md) | 组件库与电脑端预览画廊 |
| [android/settings-map.md](client/android/settings-map.md) | 安卓 "我的" 与设置页结构 |
| [android/battery.md](client/android/battery.md) | 后台耗电测量方法与记录 |
| [android/testing.md](client/android/testing.md) | 客户端测试: 单测, 布局静态检查, 截图测试计划 |
| [android/browser.md](client/android/browser.md) | 安卓内置浏览器: 链接入口, 登录态, 走订阅代理, 广告拦截 |
| [android/permissions.md](client/android/permissions.md) | 安卓权限清单: 现有, 规划, 申请时机 (#121) |
| [android/navigation.md](client/android/navigation.md) | 安卓返回键与页面跳转规则, 入口清单 |
| [android/notifications.md](client/android/notifications.md) | 安卓通知: 渠道, 同类合并与去重, Agent 待确认的按钮 |
| [web/dev.md](client/web/dev.md) | Web 端本地开发, 目录, 规则, 部署方式 (#155) |
| [web/parity.md](client/web/parity.md) | Web 与安卓按接口逐组对照, 缺口与进度 (#155) |

## 设计与调研 `design/`

计划, 草案与实验记录, 留作背景; 与现行实现不一致时以 `api/` 和代码为准。

| 文档 | 状态 |
|---|---|
| [product/positioning.md](design/product/positioning.md) | 产品定位: 一句话, 插件三类 (看 / 输出 / 自动化), 核心 / Plus / 非目标, 竞品缺口 (企业微信, Slack, Telegram Bot, Discord), 设计原则 (收件箱优先, 一切皆消息, Agent 一等参与者, 上下文操作); 方向以它为准 |
| [product/ia.md](design/product/ia.md) | 信息架构: 安卓与 Web 现有导航盘点, 目标四个一级入口 (消息, 联系人, 资源, 我), 手机与平板导航模型, 关键流程, 现有页面去留, 总线已支持的能力与协议缺口 (G1-G14), 待定 (D1-D5) |
| [im-plan.md](design/im-plan.md) | 消息 (IM) 改造计划 |
| [chat-rules.md](design/chat-rules.md) | 群聊规则两端与服务端同一份: 主人拍板的 8 条 (未读基线, 打开定位, 上屏即读, 菜单顺序, 子号推送, 免打扰灰数, 会话行, 协议纯函数 + 向量), P0-P7 落地表, @ / 超时重试 / 分组 / 撤回 / 提醒口径 (#525) |
| [do-single-bus.md](design/do-single-bus.md) | DO 全局单例与总线: 寻址与接 WS 只在 `server/src/bus/hub-bus.ts`, DO 白名单 (Hub, HxoaWatcher), HxoaWatcher 例外理由, 闹钟口径与退役条件, CI `do-bus` 守门规则与扫过的出入口 (#1672 #1712) |
| [cf-load.md](design/cf-load.md) | ev 写入满载模型: 每入口乘数, 可改满载参数 (并行数, 回合, 在线端, 消息), 复算与 #1567 对数 (#1582) |
| [multi-account-draft.md](design/multi-account-draft.md) | 多账号早期草案, 已被单库方案取代 |
| [push-experiment.md](design/push-experiment.md) | 推送延迟与耗电实验手册 |
| [research-cf-probe-panels.md](design/research-cf-probe-panels.md) | CF 探针面板调研 (#11) |
| [mockups/mail-feed.html](design/mockups/mail-feed.html) | 邮件页与统一推送 (福利群) 手机设计稿 (#66 #70) |
| [mockups/mail-detail.html](design/mockups/mail-detail.html) | 邮件详情重做设计稿: 原文内嵌, 图片拦截, 深色, 链接去向, 转进群 / 交给 Agent (#46) |
| [mockups/gh-todo.html](design/mockups/gh-todo.html) | GitHub 授权插件与待办关联 issue 手机设计稿 (#90 #98) |
| [private-plugins.md](design/private-plugins.md) | 私有源带服务端代码: 构建时编入部署, 挂载契约与保密边界 (#207) |
| [code-review.md](design/code-review.md) | 代码评审插件 `hengxin666.codereview`: 云 Agent 新会话审 PR, 自有 D1 `REVIEW_DB` 经 `ReviewStore`, 4 张表与发现状态机, 轮会话令牌与 CLI, 行号 diff, 闸门与逐轮收敛, 评论版式, 切点, 与独立评审节点的关系, CF 额度, 切片; 架构图 [code-review.svg](design/code-review.svg) (#2273) |
| [ui-kit.md](design/ui-kit.md) | AIOA Kit: 两端同名品牌组件, 特色背景与徽章, 插件界面插槽 (mounts), 手搓检查与盲审修订 (#214) |
| [aop.md](design/aop.md) | 处处可切面 (AOP): 万物皆插件的 "皆", 统一切点模型 (具名切点, `around(jp, next)` 切面链, 叠加顺序, 隔离降级, 权限, 可观测), 服务端与 UI 切点 (皮), 可叠的有条件短路, 链由哪些账号的切面组成, 列表型切点 (操作), Agent 归属与种类放开, 主人的 Hark 例子与两层皮走查, `ixd-gate` 查切点与 `check-aop` 棘轮, 分期 P0-P5; 盘点 [aop/inventory.md](design/aop/inventory.md) (#578) |
| [agent-kinds.md](design/agent-kinds.md) | 三种 Agent: 本地 Agent, 云 Agent 用户触发 / 定时巡群; 一句话接入的网页指引, 范围 x 权限, 群内入口, 迁移 (#534) |
| [agent-avatar-rename-757.svg](design/agent-avatar-rename-757.svg) | 接入的 Agent 改名与换头像流程图: 两端入口 → `PATCH /ctx-grants/{id}` → 切点 `agent.grant.profile` (创建者) → 令牌 → `agent.face` → 名单 → 两端渲染; 支线首次接入 `agent.face.generate` 生成种子, 默认头像 `ui.avatar.fallback`: 种子 → 图序号 → 内置二次元头像, 只给 Agent (#757) |
| [workspace-mapping.md](design/workspace-mapping.md) | 工作区映射: 项目 / 域 / 群 对应哪台 hxoad 的哪个工作区, 继承 (群 > 域 > 项目), 租户与权限, 一条授权 = 外接令牌 + hxoa 令牌 (吊销级联), 云 Agent 会话初始化一次 / 复用 / 重置, 进度卡, hxoa 仓改动, 界面对齐本机面板, 切点, 分期 P0-P12 (#612) |
| [agent-skill.md](design/agent-skill.md) | 云 Agent 设计统一草案: 现状图, 重构后图, skill 从 Git 下载, 两种提示词 (#117) |
| [skill-eval.md](design/skill-eval.md) | 核心 skill 的 forward-test 与评分: 固定样例, 假 hxaioa, 确定性检查与 LLM 评分 (#664) |
| [ui-spec/README.md](design/ui-spec/README.md) | 安卓 UI 与交互规范 (对齐 HX-UI 2), 页面关系图 `sitemap.svg`, 可点原型 `prototype.html` (#121) |
| [ui-spec/patterns/feedback.md](design/ui-spec/patterns/feedback.md) | 反馈与复制分享: 一个 toast (`kitToast`, 底部 2 秒, 失败带重试), 一个复制按钮 (`KitCopy`), 乐观保存失败回滚, `tools/check-feedback.ts` 守 (#549) |
| [ui-spec/patterns/glow.md](design/ui-spec/patterns/glow.md) | 流光着色: 光效只经 `KitGlow` (两端同名, 颜色取令牌, 浅色 lighten 深色 darken, 常驻 / 悬停 / 一次性), `tools/check-glow.ts` 守 (#577) |
| [ui-spec/patterns/README.md](design/ui-spec/patterns/README.md) | 界面模式索引: 三条原则 (一个对象一个入口一种操作, 复用 Kit 不许第二套, 改界面先查索引), 每个模式一个文件用到才读 (#535 #536) |
| [ui-spec/icons.md](design/ui-spec/icons.md) | 功能图标: 一个功能一个图标, 两端同形; 协议 `FN_ICON` 是唯一真源, 议题一族自绘, 盘点与并行分支该用的图标, `tools/check-kit.ts` 守 (#846) |
| [ui-spec/liuli-audit.md](design/ui-spec/liuli-audit.md) | 琉璃审计: 材质之外拼出的玻璃 / 半透明 / 表面, 档位表与该换的 Kit 件 (#281) |
| [ui-spec/home-spaces.md](design/ui-spec/home-spaces.md) | 新总览: ChatGPT 式侧栏, 空间切换, 插件的空间与区块怎么挂 (#121) |
| [ui-spec/hx-ui-sync.md](design/ui-spec/hx-ui-sync.md) | 安卓端如何跟随 HX-UI: 令牌导出, 组件对照, 版本锁定 (#121) |
| [agent-gui.md](design/agent-gui.md) | Agent GUI 方案: 全部 ACP, 探针多路代理, 直连 (本机 / 局域网 / CF Tunnel) 不占 Worker 与 DO, 审批模式, 实时统计 (#126) |
| [agent-gui-ui.md](design/agent-gui-ui.md) | Agent GUI 界面方案: 桌面工作台, 手机工作 / 审批模式, 原型图 3-desktop.svg 4-mobile.svg (#126) |
| [agent-gui-t3code.md](design/agent-gui-t3code.md) | Agent GUI 对齐 t3code 清单: 已搬的交互, 遥测换成本地诊断 (含端到端加密口径), 未搬项 (#126) |
| [ui-spec/message-pages.md](design/ui-spec/message-pages.md) | 消息页: 人 / 群 / 域 / Agent 概念, 群会话与群资料页, 每个元素的请求数, 省 CF 额度的改法, 兼容性 (#121) |
| [ui-spec/android-rebuild.md](design/ui-spec/android-rebuild.md) | 安卓前端全量重构: 分期, 接口对账 (够不够用), 对接是否合理与要改的地方 (#121) |
| [ui-spec/motion.md](design/ui-spec/motion.md) | 动效与状态呈现: Apple 式弹簧 token 与 Compose 换算, 元素进出变化表, 聊天与 Agent 状态的触发, 打断, 减弱动态效果 (#230) |
| [ui-spec/chat.md](design/ui-spec/chat.md) | 聊天页: 结构, Agent / 对方 / 投递三套状态机, 输入框左上角驻留 Agent 队列, 交互动画清单, 落地情况 (#230) |
| [ui-spec/video-ui-concepts.md](design/ui-spec/video-ui-concepts.md) | 视频笔记: Kole Jain 的 11 个 UI/UX 概念, 每节画面从什么改成什么, 以及落到 AIOA 的做法 (暗色底不用纯黑, 字距, 间距档, 状态, 叠加层) (#230) |
| [ui-spec/liuli.md](design/ui-spec/liuli.md) | 琉璃 (安卓): qqnt-liuli-theme 1:1 移植的材质, 投影与微光, 暗色配色, 组件数值, 没有照搬的部分, 与 #268 引擎文档的出入 (#275) |
| [ui-spec/material.md](design/ui-spec/material.md) | 材质 (质感): 7 张参考 (AGFlow, SuperGrok, DeerFlow, 玻璃面板, 紫色玻璃, 虹彩焦点环, liquid glass) 的逐层拆解与实测取色, 合成的石墨灰阶, 表面档位与令牌, 元素对档, 发光与虹彩环规则, Compose 每层画法与成本, 与现有 kit 的差异; 待定强调色与点阵字体 (#230) |
| [ui-spec/presence.md](design/ui-spec/presence.md) | 元素生命周期动效: 出现 / 更新 / 定位 / 消失 / 驻扎五阶段, 每类元素的预设表, 统一 Kotlin API (控制器, 懒列表, 打断, 减弱), 插件与 Agent 驱动的白名单与协议增补, 消息控件完整性 (#230) |
| [ui-spec/layouts.md](design/ui-spec/layouts.md) | 安卓页面布局: 现有页面盘点, 共同令牌 (页边距, 间距, 圆角, 行高), 页面骨架模板, 页面到模板的迁移步骤 (#230); 外壳, 导航与根页已由 layouts-v2 取代, 令牌仍有效 |
| [ui-spec/layouts-v2.md](design/ui-spec/layouts-v2.md) | 布局 v2 总纲 (R1, 盲审第 1 轮后修订): 18 个参考的取舍表; 手机导航选 "总线台" (底部玻璃板: 托盘 = 需要我的唯一面与唯一强调色角标, 台 = 搜索井 + 参与者 / 资源 / 我 三键), 与底部四栏, 侧栏, 初稿指令坞逐项对比 (ia D1, D2); 返回表, 手势规则, 亮起仲裁, 实测可达坐标; 平板两栏 / 三栏; 每屏 "今天可做 / 需 Gx" 与降级, 新增缺口 G15 (服务器搜索) G16 (审批声明) C1 (多档案) C2 (本机时间索引); 现有页面映射, 待定 W1-W11, §10 盲审记录 R1 (#230) |
| [ui-spec/layouts-v2-screens.md](design/ui-spec/layouts-v2-screens.md) | 布局 v2 逐屏 S01-S09: 总线根与托盘, 托盘全屏逐条, 会话, Agent 工作 + 上下文条 + 安全审批卡, 工作台 (ACP 全版与降级), AI 对 AI 发起与手动交棒, 上下文加工 sheet (范围预设, 超 100 条分批), 输入坞, 指令面板与 "上周的消息"; 每屏线框, dp 尺寸, material.md 档位, presence.md 动效, 就绪表 (#230) |
| [ui-spec/layouts-v2-screens-2.md](design/ui-spec/layouts-v2-screens-2.md) | 布局 v2 逐屏 S10-S18: 来源镜头 (多来源合流) 与单个来源, 插件界面, 资源站与钉住的工具 / 空间, 参与者, 我与插件管理, 连接与一键接入, 全局状态与系统会话, 平板, 身份 (账号 / 服务器 / 空间切换); 每屏就绪表 (#230) |
| [ui-spec/hx-ktui.md](design/ui-spec/hx-ktui.md) | HX-KTUI: 安卓 Compose 对齐 HX-UI 的组件对照表, 复杂控件 (终端, Markdown, 图表, 蓝图等) 的实现方案, 分阶段路线图 |
| [web-arch.md](design/web-arch.md) | Web 端架构: 同源 CF 静态资源部署, HX-UI 2 电脑三栏布局, 额度规则, Web Push, 图表重做, 插件按端兼容声明与 CI 校验; 桌面客户端候选 (#155) |
| [agent-gui-impl.md](design/agent-gui-impl.md) | Agent GUI 实现契约: 探针, 服务端 + 协议, Web 三路的接口, 改契约先改它 (#126) |
| [agent-gui-t3code-features.md](design/agent-gui-t3code-features.md) | Agent GUI 与 t3code 的功能对等表, 每项的入口与验收 (#126) |
| [agent-clients.md](design/agent-clients.md) | Agent 客户端接入说明: t3code 每客户端一个驱动 vs 我们只走 ACP 的探针, 各客户端怎么拉起, 能力差异, 如何新增一个; 网页 Agent 设置 → Agent 实例 → 接入说明 打开 (#182) |
| [probe-cross-platform.md](design/probe-cross-platform.md) | 探针跨平台: 对照 t3code 的平台层 (#126) |
| [plugin-market-v2.md](design/plugin-market-v2.md) | 插件市场 v2: 信任, 展示, 标签, 共享与邀请 (#202 到 #205) |
| [plugin-arch.md](design/plugin-arch.md) | 插件体系定稿 v1 (D 方案): 结论, 清单 v2, 运行时, 数据, 权限, 请求预算, 实施顺序 (#99) |
| [plugin-theme.md](design/plugin-theme.md) | 主题插件 hxTheme 1: 清单 `contributes.themes[]` 与纯主题插件, 主题文件字段 (14 seed, 材质, 数值令牌, 派生覆盖, 代码高亮, 壁纸), 语义色锁定, 三色扩展与对比度, 资源代理, 运行时切点 |
| [plugin-frontend.md](design/plugin-frontend.md) | 插件自带前端 (#2624): 清单 `contributes.frontends[]` + 权限 `ui.webview`, 整页插槽里只给脚本的沙箱 iframe, 桥 `aioa.frame/1` 与切点 `ui.plugin.frontend` / `ui.plugin.bridge`, 随 Web 构建分发到 `/plugin-web/<id>/<版本>/`, 三方源白名单, 安卓跟进 |
| [plugin-storage.md](design/plugin-storage.md) | 插件数据在 CF 上的存储模型: 全在 Hub DO 的 SQLite, pdata 共用表与自建表, 隔离, 每种写法的读写行, 对照免费额度, 该用哪一种 (#199) |
| [weekly-report/prototype.html](design/weekly-report/prototype.html) | 周报原型: 单文件无外链, 平台使用 (前台时长, 打开次数, 活跃时段), 消息, 人际, 配置计数, 本机记录 (传输, 终端, 请求, 电量, 通知), GitHub 一角; 模拟数据 (#140) |
| [arch-patrol.md](design/arch-patrol.md) | 架构巡检尺子 `tools/arch-patrol.mjs`: 主人五项巡检原话, 每个指标的含义与测法, `--out` 存一轮 `--diff` 比下一轮, 只出数不做门禁 (#1144) |
| [agent-ops.md](design/agent-ops.md) | Agent 能力 (op): 一张登记表, 一条模板管线, 处处可切 (#1042) |
| [product/topic.md](design/product/topic.md) | 议题: Agent 的上下文按 "哪件事" 给, 不按群给 (#829) |
| [product/topic-impl.md](design/product/topic-impl.md) | 议题实现进度, 断点续做用 (#829) |
| [workspace-knowledge.md](design/workspace-knowledge.md) | 工作区知识库: 来源, 索引, 检索切点, 权限隔离, Agent 引用 (#953) |
| [ui-spec/visual-principles.md](design/ui-spec/visual-principles.md) | 视觉准则: 层级, 层次感, 数据卡, 图表; 与 `android-components.md` 配套 |
| [ui-spec/android-components.md](design/ui-spec/android-components.md) | 安卓组件规范: 每类控件一种写法, 令牌与动效出处 (#230) |
| [ui-spec/hx-ui-kt.md](design/ui-spec/hx-ui-kt.md) | HX-UI-KT: 安卓的 HX-UI 设计规范, 只定视觉与动效 (#1107) |
| [ui-spec/motion-audit.md](design/ui-spec/motion-audit.md) | 安卓动效与一致性盘点: 现状哪里不对, 改了什么, 还剩什么 (#1107) |

## 调研沉淀 `research/`

| 文档 | 内容 |
|---|---|
| [research/README.md](research/README.md) | 常驻调研沉淀 (议题 #31332): 放哪, 怎么加载复用, 更新怎么通知, 条目目录与批次; 条目在 `research/entries/`, 每条 = 来源链接 + 做法 + 落点 |

## 文档体检

`pnpm run check:docs` (即 `node tools/check-docs.mjs`) 扫所有 `AGENTS.md`, `docs/`, `skills/` 与根 `README.md`, 按文件列出行号:

| 检查 | 级别 | 查什么 |
|---|---|---|
| `paths` | 错误 (`design/` 下为警告) | 行内代码里的仓库路径存在; 按仓库根, 文档目录, 最近子项目 `src` 解析 |
| `api` | 警告 | `GET /xxx`, `/api/v1/...` 在 `server/src`, `protocol/src` 或插件源码里出现 |
| `ports` | 禁用端口报错 | 汇总 `127.0.0.1:NNNN` / `localhost:NNNN` 各在哪些文件 |
| `banned` | 错误 | 主人否过的说法 (`tools/check-docs/tables.mjs`, 每条带日期与原因) |

- 选项: `--json`, `--only paths,api`, `--errors-only`, `--self-test` (先自测规则), 跟路径只查那部分 (`node tools/check-docs.mjs docs/api`); 有错误退出码 1, 警告不影响
- 不算死引用的: 源码常量里的应用内路径 (`context/SKILL.md`), `类名.成员` (`browser/Browser.open`), 带 `:param` 的路由 (归 `api` 查); 写过去状态的行 (已删, 改名为, 已勾的清单项, 表头 "盘点时 / 当时" 的列), 表头点名别的仓库 (t3code 等) 的列; 开头 `状态: 草案 / 设计稿 / 调研` 的文档不查路径与接口
- `api` 不查: 开头有 `<!-- arch-patrol: upstream -->` 的上游网关文档, 行里写了未做 / 没有这个接口, 或小节标题标了未实现 / 草案 / 未做
- 定期跑: 每周一次或大改 (改名, 删文件, 改路由) 之后, 把输出贴进文档体检 issue, 按条改文档或登记例外
- 确实不是本仓库的东西 (外部接口, 别的仓库路径) 在那行写 `<!-- check-docs: ignore -->`, 或上一行写 `<!-- check-docs: ignore-next-line -->`
- 主人新否掉的说法或端口加进 `tools/check-docs/tables.mjs`, 写明日期与原因

## 新增文档

放进上面对应的目录, 并在本页登记一行。
