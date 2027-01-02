# HX-AIOA Agent 指南

本文件是所有 AI 编程 agent 在本仓库工作的统一规范, 也是作者其他项目的默认标准。

界面模式 (硬性, #535): 任何任务 (哪怕与界面无关) 开头先判断是否碰到用户看得见的东西; 碰到就先读 `docs/design/ui-spec/patterns/README.md`, 再只读涉及的模式文件, 按它改当前代码 (旧副本当场迁走删掉)。

## 0. 万物皆插件 = 处处可切面 (硬性, #578)

主人原话 (2026-12-10, 原样; "CRI 的消息推送" 指系统自带的推送):

> 云 Agent 或者所有可选项的提示词, 操作, 权限, 甚至是后续的交互, 都是可以改变的。无论是从插件端还是我们内部的源码, 都能以 AOP (面向切面编程) 模式进行变换。举个例子: 我接入了云 Agent 的 HARK, 希望用户在群里所有 @ 他的操作, 都不会触发 CRI 的消息推送, 而是使用我们自定义的方式推送给他。我指的是这种自由过滤的功能, 相当于这里直接执行了一个 Lambda 表达式, 可以灵活处理。因此, 系统必须具备这种 AOP 面向切面的设计意图。我认为很多地方都应该有这种设计, 才能更方便地为我们的插件提供发挥空间。目前所有的设计和架构, 根本就没有时时刻刻满足我们 "万物皆插件" 的行为。你可能以为只是在一个地方新增一个方块叫做 "接插件", 你的意图是把它 "接入", 而我的意图是 "草木皆兵" 的那个 "皆"。比如, 我这个 UI 渲染是不是也可以 AOP 的? 我给它覆盖一层表皮, 然后别人又可能会在我们覆盖的这层表皮之上再去覆盖一层, 这种就叫 AOP。这叫做插件之间甚至都能被插件联动起来, 我们的自由度是极高的, 你甚至可以去关联到相应的 issue。如果你认为这种意图或者我们的业务需求你总是犯错, 总是被忽略, 你就写清楚, 在 agents.md 文件里面和相应各目录里面的子 agent .md 文件里面。我说过的话, 你就永远不要再第二次犯。

规则 (每个任务都适用, 子目录 `AGENTS.md` 顶部同一条):

- "万物皆插件" 的 "皆" 是 "草木皆兵" 的 "皆": 提示词, 操作, 权限, 后续交互, 推送, @ 处理, 定时, Agent 种类预设, UI 渲染 (件, 页面, 主题), 凡是用户能看到或能改变的行为, 都必须是登记过的具名切点, 插件与内部源码用同一套 `around(jp, next)` (等价于一个 Lambda: 拿到上下文与入参, 可改入参, 改结果, 短路, 整个替换) 叠加改写; 插件能盖住内核, 也能盖住别的插件 (皮上再盖皮)。设计与切点表见 `docs/design/aop.md`, 写死点盘点见 `docs/design/aop/inventory.md`
- 内部默认行为也只是切点上的 `core:` 切面, 不为某个插件写 `if`; 切点按设计第 8 节分期迁, 迁好的业务代码只经 `aop.run` 调, 不直接调默认实现; 还没迁的按下面 "P1 落地前" 一条做
- 同一切点上多个插件各自有条件短路 (`是我的 ? 自己处理 : next()`) 必须能共存, 只有 "无条件替换" 互斥; 设计 "一个位置只能接一个插件" 也是写死
- "加一个接插件的方块" (新开一个扩展点, 在某处留一个钩子, 让插件 "接入") 不算; 写死 = 打回, 哪怕需求没提插件
- 切点运行时 (P1) 落地前: 新功能在功能阐述的 `### 切点` 段写明切点 id, 入参与结果, 默认 `core:` 实现 (`ixd-gate` 只查写了切点 id, 确实不挂第一行写 `无, 理由: <理由>`, "不涉及" "暂无" "N/A" 都拦; 入参, 结果与 `core:` 实现写得对不对由评审查); 盘点 `docs/design/aop/inventory.md` 里已登记的写死点只许减少, 不许新增调用; 不得已新写死, 在 PR 里说明理由并登记 (盘点加一行; 新文件在 `tools/aop-ratchet.json` 的 `registered` 写 `写死: <理由>`, 已有文件多用一次在 `raise` 写 `to` 与一行 `理由`), 默认敏捷直接合入 (2026-12-19 主人定): 新登记与提高写清理由即可, 不等放行; 只有主人明确要走 review 时 PR 打 `需评审` 标签, 这时才要主人在 PR 上发首行 `## 切面放行` 的评论逐行贴出每一项 (只写理由不过, **Agent 不得代发这条评论**, 只把要放行的项列给主人); 必需检查 `ixd-gate` 用 base 分支的 `check-aop` 核 PR 合进 base 后的树 (PR 改脚本, 棘轮或 workflow 都绕不过), 拦: 名单上的默认实现多了一次直调 (换名导入, 解构, 模板 `${}` 照数), 定义文件里起别名或再用, 多了一处固定推送路由或路由常量, 未登记的新行为文件 (`server` `protocol` `client/web` `cli` 的 `src` 下全部脚本, 含 `.mts` `.cts`), 打了 `需评审` 标签却没放行的 `raise` / `registered`; `pnpm run check:aop` 本机同样核; `--write` 只往下收, 不收新写死。已有文件里新写的常量或分支, 藏进别的对象键的路由它数不到, 靠评审第 7 问
- 交互评审与盲审必须检查这一项 (skill `.agents/skills/hx-aioa-ixd-review` 第 7 问); 发现写死是 `[主要]`

## 1. 项目定位

HX-AIOA (All In One App) 是 "消息总线 + Agent" 架构的个人 App。软件交互分三类: 只读数据图表 (只需好看, 没有壁垒), 消息总线 (和任何人或 Agent 交流, 邮件, CI, 通知像适配器一样接入), Agent (第一公民, 看得见全局上下文并协作动手)。万物皆插件 (= 处处可切面, 见第 0 节), 内核不点名插件; 一套 Cloudflare 全私有部署, 跑在免费额度内, 任何人都能搭起自己的 App。对外说法以根 `README.md` 的 "定位" 一节为准。

推送链路的两条硬指标:

- 延迟: 服务端发出到终端展示, 最多 3 秒。
- 后台: 安卓后台驻留接近零耗电, 内存占用极小, 理想情况等价于只保留一条网络连接。

## 2. 目录与归属

| 目录 | 内容 | 技术栈 |
| --- | --- | --- |
| `protocol/` | 客户端与服务端共用的消息协议, 唯一真源 | TypeScript |
| `server/` | 部署在 Cloudflare 的服务端 | Workers + Durable Objects (SQLite, 休眠 WebSocket) |
| `client/web/` | Web 端 (只做电脑宽度, 终端页例外, 随 Worker 静态资源部署), 架构见 `docs/design/web-arch.md`, 规范见 `client/web/AGENTS.md` | React 19 + HX-UI 2 + Vite (#155) |
| `client/android/` | 原生安卓端, 规范 (组件白名单, 插件界面排法, 验证) 见 `client/android/AGENTS.md` | Kotlin + Jetpack Compose + OkHttp |
| `cli/` | Agent 命令行 `hxaioa` (定时巡群: 一轮 next, 收发消息, 长连监听, skill 安装, 读信息流反馈 `feedback --new`; 本地 Agent 与用户触发的云 Agent: 外接令牌 `ctx`), 单文件发布见 `.github/workflows/cli.yml` | Node.js (esbuild 打成单文件) |
| `services/` | 有 VPS 的部署跑在 VPS 上的独立服务: `ev-store/` 群消息存储 (#1649, 复用 `server/src/store.ts` 的 `EventStore`, Docker 起法见其 README) | Node.js (`node:sqlite`) + Docker |
| `tools/` | 主机探针 (`probe*.mjs`, 装法 `server/public/install.sh` / `install.ps1`), 端到端自测 (`e2e-*.mjs`), 延迟压测等辅助脚本; `skill-eval/` 是核心 skill 的 forward-test 与评分 (`docs/design/skill-eval.md`); `arch-patrol.mjs` 架构巡检尺子 (#1144) | Node.js; skill-eval 用 Python (uv) |

issue 按端打标签: `安卓` (`client/android`), `Web` (`client/web`), `后端` (`server` `protocol`), 另有 `插件` `Agent`; 跨端的同时打多个。某一端专属的文档放 `docs/client/<端>/` 与 `docs/deploy/<端>/`, 与代码目录对应。

写, 改, 审插件 (清单, 扩展点, 服务端插件 SDK, 上架) 先读 skill `.agents/skills/hx-aioa-plugin/SKILL.md`; 插件链路有变化时同一个 PR 更新它。

做看板, 调度, Agent 协作, UI 类需求前先查调研沉淀 skill `.agents/skills/hx-aioa-research/SKILL.md` (B站等处学来的做法, 每条带来源和落点 issue); 用了哪条就把它的落点改成你的 issue

两端界面先用 AIOA Kit (#214, 设计 `docs/design/ui-kit.md`): 目录 `protocol/src/v1/ui-kit.ts` 是唯一真源, Web `client/web/src/ui/kit` 与安卓 `kit` 包同名实现; 插件界面经 `views` + 插槽 `mounts` (`protocol/src/v1/ui-slots.ts`), 或插件自带前端 (#2624, 主人原话 (2027-01-02): "他没有自定义的 UI 吗? 为什么总是要用我们这边的 UI? 他自己不能自带吗?"): 清单 `contributes.frontends` + 高危权限 `ui.webview`, 整页插槽 (`app.page` / `space.page`) 里只给脚本的沙箱 iframe, 数据与动作只经桥, 必须带 `views` 里的 fallback, 设计 `docs/design/plugin-frontend.md`; 两种都不在主仓为某个插件写专属界面 (插件前端的代码在插件目录 `plugins/<id>/web/`, 宿主只有通用的 `FrameHost`); 改了目录或插槽后跑 `pnpm run gen:ui-docs`。

界面改动提交前自审, 不等人提醒 (#214), 结果写进提交正文或 issue 评论:

1. 只用 AIOA Kit 与 HX-UI 白名单 (两端 `AGENTS.md`), 没有新增原生控件与写死样式, `pnpm run check:kit` 通过。
2. 插件界面经 `views` + `mounts` (每个界面的单测调用 `expectView` 且通过), 或插件自带前端 `contributes.frontends` (#2624, 规则见 `docs/design/plugin-frontend.md`); 不在主仓为某个插件 (含私有源插件) 写专属界面或判断插件 id。
3. 两端一起改; 只改一端时在 issue 里写明原因与另一端的跟进。
4. 截图与主应用同类页面并排对照 (Web `?pvmock`, 安卓 `PluginViewCompareTest`), 看不出是两套 UI。
5. 新件或新插槽先登记 `protocol/src/v1/ui-kit.ts` / `ui-slots.ts`, 跑 `pnpm run gen:ui-docs`, 再写两端实现。
6. 改动的界面部位与行为能被插件和内部源码叠加切面改写 (第 0 节, #578), 切点写进提交正文或功能阐述的 `### 切点`。

主人私有源的服务端插件 (#207) 构建时挂到 `server/src/private/` (`pnpm run gen:private`, `pnpm install` 时也跑), 私有源克隆放 `private/`; 这些目录与生成的 `protocol/src/v1/plugin-l2a-private.ts` 都不进仓库, 契约见 `docs/design/private-plugins.md`。私有源仓库与第三方源模板 (`templates/plugin-index`) 各自带一份 `AGENTS.md`, 写同一套插件与界面规则, 改这里的规则时同步它们。

协议改动必须先改 `protocol/`, 再同步 `server/`, `client/web/`, `client/android/` 中的对应实现 (安卓端在 `proto/Frames.kt`)。

## 3. 工作流程

- 工作流程用 pstack: 非平凡任务从 `/poteto-mode` 开始, 按它选的 playbook 走 (pstack 在 HX-Home `.agents/pstack/`, 名称映射在 `.agents/pstack-harness/`)。本文件的规则比 pstack 的风格优先。
- 验证证据 (命令, 退出码, 截图) 写进提交正文或 PR 正文, 截图放 PR 评论, 不在仓库里另建记录目录。
- 改动保持最小且可验证, 不要新增没有证据支撑的目录, fallback 或兼容路径。
- 没有跑过验证命令, 不要声称 "完成" 或 "通过"。
- 合入 (当前协作模式, 严格执行): 需求完成并验证后, 直接合入 main, 推到远程并部署; 推到远程的改动都必须合入主线。只有用户明确说不合入时例外。
- 派子 agent 与验收 (#336): 任务说明原样引用用户原话与需求里的例子, 并单列 "不能做"; 验收清单从需求逐条抄出, 合入前对着产物 (界面看截图) 逐条勾, 不以 CI 绿代替。派生文档 (如 `navigation.md`) 与需求或用户原话冲突时以后者为准。PR 的 Tradeoffs 里有与需求冲突的 "保留 X", 先问用户, 不合。界面 PR 合入前的盲审见 `client/android/AGENTS.md` "界面改动"。
- 交互门禁 (#502, 强制): 每个 PR 正文写 `Closes #N` / `Refs #N`, 该 issue 上先发首行为 `## 功能阐述` 的评论 (含 `### 切点`: 这次改动的行为挂在哪些切点上, 第 0 节); 出处加功能阐述即算核过意图, 界面 PR 不再要 `## 交互评审` 评论 (#1009, 主人 2026-12-22: "目前根本就不需要交互评审，全部一律放行确保符合我的意图即可")。CI `ixd-gate` (`tools/ixd-gate.mjs`, 跑 base 分支的脚本, 同时核切面棘轮与 `## 切面放行`, 第 0 节) 是 main 的必需检查, 不过不准合; 格式与评审做法见 skill `.agents/skills/hx-aioa-ixd-review/SKILL.md`。
- 关联面 (#1780, 强制, 规范 `docs/process/assoc-review.md`): 主人原话: "新架构上了旧功能没及时更新, 关联性的东西不该都靠用户去查, 协作规范里写清每次做都要主动考虑关联面并 Code Review, 静态扫描能扫的落成检查。" 每次动手前想关联面 (另一端的移植, 同类特化入口, 生成物, 样例, 文档, 预设); PR 正文写 `## 关联面`, 跑 `node tools/assoc-gate.mjs --list` 拿候选逐条写 `已跟` 或 `不跟, 理由: ...`; 评审加关联面一问。规则表 `tools/assoc-rules.json` (rules + 两端成对的 pairs), 每发现一次漏跟就在修它的 PR 里补一条规则。CI `assoc-gate` 是 main 的必需检查, 表态不齐不准合。
- CF 额度评审 (#767, 强制): 每个增量功能 PR 触发 CF 额度评审。主人原话: "我觉得需要有一个CF额度评审。对于每一个增量功能, 对一个 PR, 我们需要去触发评审。" 碰到 CF 计费面的 PR (服务端 Worker / DO / D1 / KV 代码, `server/wrangler.toml`, 客户端新加的请求, 长连接, 轮询, 重连; 规则只在 `tools/cf-gate-rules.json`) 要在 PR 上发首行为 `## CF 额度评审` 的评论: 每项指标 (Worker 请求, DO 请求, DO 时长, DO 与 D1 行读写, KV) 按当前用量估本 PR 每天增加多少, 对照免费额度, 写最费路径 (每次唤醒 / 每个连接 / 每条消息的乘数) 与缓解, 逐条回应检测标出的费钱写法, 末行 `结论: 通过` 或 `结论: 需改`。先跑 `node tools/cf-review.mjs --pr <N>` 出带基线的草稿; Agent 可写, 与实现同一会话要在 `评审人` 行写 `同会话: 是`, 不要主人签字; 白名单机器人 (`tools/gate-trust.mjs` 的 `BOT_LOGINS`, 只认 base 分支上的名单) 贴的评审与功能阐述直接算, 内容合格即过, 不等仓主 Approve; 路人与名单外的机器人照样不算, `## 切面放行` 永远不认机器人 (#2328)。CI `cf-gate` (`tools/cf-gate.mjs`, 跑 base 分支的脚本与规则) 是 main 的必需检查, 不过不准合; 只改文档, 测试, 样式的 PR 自动跳过; 写法见 skill `.agents/skills/hx-aioa-cf-review/SKILL.md`。红线 (2026-12-25 定版, #1344): 全账号每天不超过免费额度的 10%, 能在 VPS 计算好的不进 CF 库; 评审先答原生还是插件、插件的为什么不存插件后端 / VPS、UI 点位走没走注册点、能不能放 VPS、预算占全账号日额度多少、超了怎么办, 合入后任一项超 10% 即需改 (主人明确认账并引用原话除外)。CLI 能直连 BotArk/本地缓存复用的 (映射/名单/分组/额度) 不许每次回 CF 查, 失效才刷新。
- 代码评审 (#2273, 取代独立评审节点 #769): 启用了代码评审插件且配置了仓库时, PR 打开或推新提交由云 Agent 新会话审, 服务端闸门核对后一次 review 发行评与总评 (`## 代码评审`), 需改把总评发回 PR 正文 `作者会话: <令牌 id>` 的会话; 交互评审与 CF 额度评审由必需检查 `ixd-gate` `cf-gate` 管, 不再由评审 Agent 写; 见 `docs/features/code-review.md`。
- 更新说明 (#787, 强制): 主人原话: "提交 PR 时, 必须提供该更新说明... 展示形式要明显, 让用户一眼就能看出更新了什么; 必须是让用户有体感, 能感知到的优化说明, 不要陈述技术细节或内部密语。" 每个 PR 正文写 `## 更新说明`: 1 到 3 条, 每条 `- <功能区> | <哪个功能 改了什么>` (功能区只取 `protocol/src/v1/release-areas.json`, 不计入 6 到 60 字; 没写功能区的 `- <一句话>` 归 "其他"; 不带图或别的列), 只写用户能感觉到的变化; 行首 `安卓:` / `Web:` 只给对应端 (写在功能区前); 没有就写 `无`。CI `notes-gate` (`tools/notes_check.py`) 不过不准合。合入后 `tools/release_notes.py` 经 gh 读合入 PR 的正文收集 (不读 squash 提交正文): 安卓发版写进 update.json 新版首启弹出; Web 部署时生成 `release-notes.json` (合入日 UTC+8 一天一版, 版本号是日期, 每条带功能区与 PR 号), Web 头像行 ⚙ 菜单的 更新动态 (没看过时 ⚙ 上一个点, 菜单行尾标版本号) 进独立更新页 `#/updates` (每版一块, 块内按功能区分组), 有没看过的版本时打开弹窗; 不放 设置 → 关于; 见 `docs/features/release-notes.md`。
- issue 冷读格式 (强制): 开或改 issue 前读 skill `.agents/skills/hx-aioa-issue/SKILL.md`; 正文按 `> 状态` `## 现状` `## 为什么要改` `## 方案` `## 不做` `## 验收` `## 关联` 写, 让没有上下文的人读完就能开工, 结论回写正文; CI `issue-lint` 检查, 不过打 `需补上下文` 标签。
- 提交标题写 `type(scope): 描述`, 不超过 72 字, 细节放正文, 类型见 `.github/commit-convention.yml`; PR 标题同样, 合并按 squash。

## 4. 代码规范 (硬性)

1. 每个文件格式化后不超过 500 行, 超过就按职责拆分。
2. 禁止大段注释。只在必要处写一行简短注释, 解释 "为什么" 而不是 "做了什么"。
3. 所有面向人的文字使用中文: 注释, 文档, 日志, 报错信息, UI 文案, 提交说明。
4. 中文里的标点一律使用英文半角标点 (`,` `:` `;` `!` `?` `()` `""`), 唯一例外是句号使用 `。`。
5. 同一个字面量出现 3 次及以上, 提取为常量, 放进该模块的常量文件 (`constants.ts` / `Constants.kt`)。
6. 代码中禁止出现任何绝对路径, 包括拼接出来的绝对路径。
7. 密钥只放环境变量或 secret, 不进仓库。新增, 改名, 删除环境变量 / 仓库 secret / wrangler 绑定, 必须同一个提交更新 `docs/deploy/env.md` (写清级别和归属插件), CI 会核对。
8. 文档放进 `docs/` 对应子目录 (api, features, deploy, client, design), 新增时在 `docs/README.md` 登记一行; `docs/agent-guide.md` 地址已写进各 Agent, 不得移动。
9. 桥接转发只传信息, 永远不注入提示词 (硬性, #875, 主人 2026-12-20: "这个要固化为规则, 桥接模式, 永远禁止任何的注入提示词, 只能穿信息."): 经网关转给桥接 Agent 的每一条 (`agent-mention-forward`) 只能是谁在哪说了什么, 加事实性的标注 (如 `(这句话在议题 #N「标题」里)`); 不得附议题卡, 用法, 命令示例, "顺手做某事" 一类指示。要 Agent 知道怎么做, 写进初始化提示 `agent-init` (新开对话发一次; 已初始化的会话升 `AGENT_INIT_VERSION` 经 `agent-init-delta` 补一次) 或核心 skill。同一上游对话只交代一次 (#2350): 议题, 规章版本, 文件指纹按令牌 `told` 只在变了时带一行事实 (`server/src/ctx/forward-told.ts`)。测试 `server/test/topic-bridge.test.ts` 守着议题转发。

10. 工作区能不能干活只有一处判据 (硬性, #2024, 复盘 `docs/features/workspace-ready.md`, 主人 2026-12-27: "我说过很多次, 这个事情为什么还会出现?"): 人员池, 选人, 换人, 桥接状态, 在干活, 两端右栏的工作区部分只调协议 `wsBlockOf` (自检 `wsCheck` 优先, 没自检时没带工作区算不通); 不许再从 `grant.workspace` 或回复字眼另推一份, 回复字眼只当统计不进 "不再派"; 新增接人 / 换令牌 / 复用入口不用补挂工作区的特判, 报到自检兜住。

## 5. 验证命令

包管理只用 pnpm (版本见根 `package.json` 的 `packageManager`), 禁止 `npm install` / `npm ci` / `npx`: pnpm 全局 store 硬链, 多个 worktree 不重复占内存与磁盘; 依赖用 `pnpm add` 加进真正用它的包, 不靠提升, 锁文件只有 `pnpm-lock.yaml`

```bash
pnpm install
pnpm run typecheck          # protocol + server + web
pnpm test                   # 服务端单测
pnpm run test:private       # 挂上的私有源服务端插件单测 (#207), 没挂就跳过
pnpm -C client/web build
pnpm run gen:prompts        # 提示词默认正文 (server/src/prompts/*.md, #313) 改了后重新生成 defaults.ts 与探针自带的 tools/probe-agent-prompts-default.mjs, 单测核对是否最新
pnpm run check:theme        # 主题令牌 (#230): design/theme.json 与锁定的 HX-UI 经 pnpm run gen:theme 生成两端令牌; 锁版本 (design/hx-ui.lock.json) 与 Web 的 @hx/ui 一致 (#498), 生成物最新, 只指向存在的 HX-UI 变量, 端内不手写主题覆盖, 安卓 Tokens.kt / Liuli.kt / ChartPalette.kt 不写色值, Web Kit 只用语义令牌, 守卫先自测; check:kit 先跑它
node tools/ixd-gate.mjs --self-test  # 交互门禁规则自测; 核对某个 PR: GH_TOKEN=$(gh auth token) node tools/ixd-gate.mjs --pr <N> (#502)
pnpm run check:aop          # 处处可切面棘轮 (#578): 对照 origin/main 的棘轮 (--base 可换), 默认实现的直调与固定路由不超过 base, 新行为文件要在 tools/aop-ratchet.json 登记; 改小后 node tools/check-aop.mjs --write (只降不升); 放行依据是 ixd-gate; 另核内核点名插件 id (#1912): `server/src` 插件自有目录以外引用协议插件 id 常量的文件只减不增, 在棘轮 `pluginIds` 每个写一行理由, 新代码按能力取 (`L2A_CAPS` + `server/src/plugins/caps.ts` 的 `capOn` / `capOf`)
pnpm run check:contract     # 插件前后端契约 (#2272): 清单 actions / commands / mounts / widgets / settings 与插件路由, act 分支, def.actions / views 对得上, 截断常量不超协议上限; 已知问题进 tools/plugin-contract-ratchet.json (只减不增, 每条中文理由)
pnpm run check:kit          # AIOA Kit 两端齐全, 插件界面文档最新, 页面原生控件只减不增 (#214)
node tools/gen-docker-config.mjs --check  # 自托管配置 (#1480): server/wrangler.docker.json 与 wrangler.toml / env.ts 一致, .env.example 列全密钥; 改了它们后不带 --check 重新生成
node tools/cf-gate.mjs --self-test  # CF 额度评审门禁 (#767) 的规则自测, 改 tools/cf-gate-rules.json 后跑; 评审草稿 node tools/cf-review.mjs --pr <N>
node tools/release-ready.mjs [--wait 秒]  # 发版资产 (#1771): 协议钉死的 CLI_VERSION / CORE_SKILL_VERSION 对应的 cli-v<版本> 与 skill-hx-aioa-v<版本> 资产与 SHA256SUMS 齐; 服务端部署在 wrangler deploy 前跑, 免得 ctx/me 报一个 hxaioa update 下不到的版本; --self-test 规则自测
node tools/probe-do-duration.mjs --out x.json  # Hub DO 时长满载探针 (#1635): 本地 wrangler dev, 25 条长连 + 掉线重连 + listen --poll Agent, 按挂起区间折算 GB-s/h; 改推送 / 长轮询 / 闹钟前后各跑一次
node tools/e2e-init-ddl.mjs  # 结构变更只在 Hub init 进库一次 (#1828): 本地 wrangler dev 冷启动几轮, 打全部 GET 与 ctx 路由, 读本地计量断言 CREATE / ALTER / DROP 每条只进库 1 次且只在 init; 附 workerd 微基准 (建索引与发送记录查询的读写行); 加表, 加索引, 改 init 前后跑
node tools/e2e-ctx.mjs     # 外接令牌端到端 (#473): 自己起本地 wrangler dev, 真 CLI 走颁发, @ 触发, 过滤器, 回帖, 吊销
pnpm run e2e:agent          # Agent GUI 探针 e2e (假 ACP Agent, 不需要服务端): 主流程, 排队, 运行时语义 (串行, 停止超时, 重启补中断)
node tools/e2e-agent-xplat.mjs  # 跨平台 Agent e2e: 回放录制的真 Agent 流量 (经 npm bin / Windows .cmd 包装起); CI agent-xplat.yml 跑三平台, 只在 Agent 相关改动时触发, 录制 / 回放 / 手动触发见 docs/features/agent-gui.md 第 8 节
```

安卓端: 用 Android Studio 打开 `client/android/` 构建; CI 见 `.github/workflows/android.yml`, `docs/deploy/android/signing.md`, 更新与代理见 `docs/deploy/android/update-proxy.md`。加页面或页面间跳转时按 `docs/client/android/navigation.md` 处理返回键, 并更新其中的入口清单与 `TabNavTest`; 界面只用组件库 (`client/android/ui`) 的容器与组件 (允许的组件清单见 `client/android/AGENTS.md`), 遵循 `docs/design/ui-spec/README.md`, 页面关系改 `docs/design/ui-spec/pages.json` 后运行同目录 `gen.py`。

- 密钥, 令牌, 服务端地址不得写进 APK 或仓库, 仓库是公开的。

## 6. 性能约束 (修改推送链路时必读)

- 服务端只用 WebSocket Hibernation API (`ctx.acceptWebSocket`), 禁止 `ws.accept()`, 否则全程计费。
- 寻址 DO 与接 WS 只经 `server/src/bus/hub-bus.ts`, 新 WS / 新 DO 类先改 `docs/design/do-single-bus.md` 的白名单; CI `DO 总线守门` (`tools/check-do-bus.mjs`) 拦总线外寻址 (含对 DO 绑定直接 `.get` 取存根), 白名单外 DO 类 (含改名导入与继承白名单类), 仓库里任何 wrangler 配置的新绑定与迁移, 不休眠的 `accept()`, 以及 HxoaWatcher 越出定时器约束 (#1672 #1712)。
- 心跳用 `setWebSocketAutoResponse` 或 WebSocket 协议 ping, 不唤醒 Durable Object。
- 带等待的 HTTP 长轮询不在 DO 里挂 (挂起的请求与 `setTimeout` 让 Hub 不能休眠, 全程计时长): `/ctx/listen` 由 Worker 代等 (`server/src/ctx/listen-worker.ts`, DO 里只开一条可休眠 WS), 新加的等待照此做, 不在 DO 里 `await` 定时器。
- 免费额度瓶颈是 SQLite 每天 10 万行写入: 只持久化真正的消息, 在线状态与输入中等瞬时状态不落库。
- 安卓长连接运行在独立的 `:link` 进程, 该进程不得加载任何 UI 或 Compose 类。
- 安卓后台安静 (#2224): `:link` 没有界面绑着时建连带 `quiet=1`, 界面绑上 / 走掉时发 `{"t":"quiet","on":..}`; 服务端 `Sockets` 不给安静连接发协议 `QUIET_DROP_FRAMES` 里只给界面画的流式帧 (回合临时帧, 主机卡, 投递状态, 工作区与云 Agent 回调提示)。新加只给界面用的高频帧要进这张表, 界面回前台靠重读正在看的群与 `PushBus` 重连补取兜回; 消息, 任务, 回执类帧永远不进表, 不靠断连省电。
- 消息带递增序号 `seq`, 断线重连按游标补拉; 游标是协议 `evCursor` = max(`seq`, `rev`): 回合卡落定原地写 (#1463), seq 不变 (位置与引用不动), 另从同一序列取号记 `rev`, 增量读 (`since` / `inChannelSince` / `sinceIn`) 并上 `rev > 游标`; 记 "见过的最大游标" 一律用 evCursor, 排序仍按 seq。推送只负责唤醒, 消息以服务端为准。
- 进行中的回合卡 (#1350) 中间版只发实时帧不落库, 只有开张与落定写库 (落定原地 UPDATE 加 rev, 不删不插, #1463; 库里已撤回或清掉就丢弃, 不退回 put), 不为它排闹钟; core (没接 VPS) 里回调前因动态开张还没正文的卡只在 DO 内存, 预留 ev 自增号当 seq, 读路径并入, id 由去重键定, 首段正文才落库 (#1631); 回合卡的读写只经切点 `agent.turn.load` / `agent.turn.store` (`server/src/ctx/turn-store.ts`), 主人 VPS 在时云 Agent 插件把开张, 段落, 动态都放插件后端 (`store.vps.call` 命名空间 `cloud-agent.turns`) 只发临时帧 `turn`, 首段插一行 ev 把位置定住 (只插不删), 落定原地 UPDATE 那一行 (记 rev), 回执的 @ 并进它 (#22166, `docs/features/turn-offload.md`); 不要再直接按去重键读 `bridge:` 卡; hxoa 进度卡 (#1424) 同理, 状态不变的进度只发实时帧与记内存, 状态变, PR 事件, 收卡才写 `ev` 与 `p_hengxin666_hxoa_card`; 桥接转发行的动态, 发送者最近出现只在内存。
- 指标不逐点落库 (每个主体的最新值最多每 30 分钟写一次, #1400); 派生的最近活跃 / 最近使用时间只留内存, 库里的旧于 6 小时才落一次, 没变的不重写, 任务进度最多每 30 秒发一次 (同状态的不落库); 根因与同类合并从最近 `RECENT_SCAN` 条收件箱推算, 不另写表。
- 每个 Durable Object 只有一个闹钟, 兜底推送, 聚合窗口, 确认超时都经 `Timers` 复用它。能从持久源头推出来的定时 (如桥接盯梢) 在插件 `timer.soft` 声明成软定时, 只记内存不写定时表 KV, 回收后闹钟到点探一次由插件推导到期任务 (#1367)。 闹钟只提前不推后 (#1961): 最早到期往后推时不改写 (每次 setAlarm 计 1 行写), 请求收尾 `timers.settle` 在旧闹钟 30 秒内到点时补写一次, 没等到就白醒一次再对齐; 别绕过 `Timers` 直接 setAlarm。

## 7. 端的范围与规范文件维护 (硬性)

- Web 端只做电脑宽度: 手机宽度访问由 `client/web/src/ui/AppGate.tsx` 直接给安卓下载页, 所以不写手机 / 窄屏布局 (底部弹层, `narrow` 分支), 也不为它截图验收。例外只有终端页 (`#/res/term`) 与 Docker 页 (`#/res/docker`, #206): AppGate 给 "网页终端" 与 "Docker" 入口, 终端窄屏单栏 + 文件树抽屉 + 快捷键行, Docker 窄屏列表与详情上下切换, 改它们要截窄屏图。手机上的其它需求只在原生安卓 (`client/android/`) 做; 任务没点名安卓就不动安卓。
- Agent GUI (`client/web/src/agentgui`, `client/web/src/ui/agent/gui`) 目前只有 Web 端。
- 群里的 Agent 分三种 (#534): 本地 Agent, 云 Agent · 用户触发, 云 Agent · 定时巡群 (原 "群 Agent"), 真源 `protocol/src/v1/agent-kinds.ts`, 设计 `docs/design/agent-kinds.md`。两端入口是会话输入卡的 + (更多) → 接入 Agent, 群成员的 + 进同一个窗口 (#565): 顶部 云 Agent | 本地 Agent, 两边都先点 "你用的是哪个" (换行单选的品牌 tag, 只有单独展示清单里的产品有独立 tag, 其余归进最后兜底的 其他本地 Agent / 其他云 Agent; 清单是实例设置 `connectFeatured`, 没设时用协议 `FEATURED_PRODUCTS`, 服务端随 `GET /chats/{channel}/ctx` 下发 (#589), 读到前产品区转圈, 回应缺字段时两端按协议默认 (安卓 `AgentFeatured.DEFAULT`, 单测核对协议, #603); 图标两端同一套 `brands.ts` / `AgentBrand.kt`), 点了产品给 "名称" (预填产品名, 群里已有同名加序号, 可改; 新建与改名都只在本群判重名, 重名 409 `AGENT_NAME_TAKEN`, 提示在名称框下) 与默认收起的 "高级设置" (协议 `agent-connect.ts` 的 `CONNECT_OPTIONS` 一张表, 两端照它画; 本地与用户触发的第一项是 范围 (#723): 只列本群所在的 本群 / 本域 / 本项目 / 本工作区, 只有本群时不出; 从议题页 + → 接入 Agent 打开时最前多 本议题 并默认选它, 不给定时巡群, 接成的 Agent 只是这个议题的成员, 切点 `agent.topic.reach`, #844), 只有定时巡群有任务框与任务模板 (主人原话原样嵌进接入语, 必填, 接入语里没有要手改的占位, #693); 本地与用户触发接入后在群里 @ 它派活, 不写任务 (#779), 点 生成一句话 才颁发 (#571 #586); 有云 Agent 网关账号时用户触发, 定时巡群与仅推送都给 "怎么交给它": 直接发送 (选账号, 服务端经切点 agent.connect.deliver 直送整段接入语, 进度 颁发 → 送达 → 接入) 或 复制提示词 (复制一句话, 等 agent_joined); 种类只从数据推导 (`tokenKindOf` / `sourceAgentKind`, 外接令牌的消息来源由服务端盖上种类), 认不出写 "Agent", 不兜底成本地; 只给 Agent 一句 `帮我按照 <url> 严格操作`; 不再用 "群 Agent" 一词。弹窗顶部第三块 消息推送 (#745: 每个账号一把只给 `messages:send` 的接入 key, 名为 `消息推送`, 打码显示, 生成时可复制, 重新生成先吊销旧的, 附 `POST /api/v1/messages` 的 curl 示例, `ConnectSettings.tsx` 的 `PushKey`); 接入用户触发的云 Agent 时产品下方有 "接哪个账号" (#745: 有列表时弹窗整屏, 列表撑满右半; 段头加粗带数量, 段间分隔线, 空分组也列; 空白处右键 新建分组, 行右键 改名 (就地) / 更换头像, 头像存账号设置 `caFaces`; 群资料 群里的 Agent 行右键 改名与头像 走 senders; 按网关分组, 候选带头像, 忙闲与账号详情, 账号多时列表内搜索并滚动, 只有一个或同名默认选中, 有网关必选; 选 Hark 账号后提示 "接入说明发到这个账号的新对话, 群里交给它的事也发到那里", 走网关; 群资料该行菜单 管理 可改目标, 改了下一句活开新对话, #640); 群资料我接入的 Agent 行菜单 管理 里还有 "回复归档到群" 开关 (默认开, 网关回复由服务端转进群, #641); 群主在群管理有 "范围 Agent 读本群" 开关 (`scopeRead`, 默认开, 关了接入范围是域 / 项目 / 工作区的 Agent 在别的群干活时读不到本群, #723); 群里 @ 接了网关账号的定时巡群, 服务端经切点 `agent.trigger.deliver` 马上转进它建定时任务的对话并记为已处理, @ 候选备注, 右栏模式标与投递状态如实写 "即时收 @" / "定时收 @" (#752 #754), 点投递状态的临时窗口写 "已转进它的「关于<任务首行>的任务」对话" (#754)。
- 本文件和子目录的 `AGENTS.md` 是活文档: 改动了目录归属, 端的范围, 验证命令, 协作流程或某个目录的约定, 同一个提交更新根 `AGENTS.md` 和受影响目录的 `AGENTS.md`。发现文件里的说法和代码对不上, 以代码为准当场改掉。每个 issue 收尾前过一遍相关的 `AGENTS.md` 是否仍然准确。
- 子目录规范 (新建时在这里登记一行):
  - `client/web/AGENTS.md`: Web 端 (含 Agent GUI; 组件库白名单与禁用写法, 缺组件怎么加, 插件界面排法, 验证命令)。
  - `client/android/AGENTS.md`: 安卓端 (组件库白名单与禁用写法, 缺组件怎么加, 插件界面排法, 验证命令)。
  - `server/AGENTS.md`: 服务端 (服务端切点: 推送, @, 权限, 提示词, 定时, Agent 预设)。
  - `protocol/AGENTS.md`: 协议 (切点登记表与常量表的归属)。
  - `plugins/AGENTS.md`: 官方插件 (切面与插件自己的切点)。
  - `cli/AGENTS.md`: Agent 命令行 (@ 送达的 Agent 端: 长连监听, 巡群 next, skill 安装)。
  - `skills/AGENTS.md`: 随 CLI 下发给 Agent 的核心 skill (`skills/hx-aioa`, 提示词)。
  - `templates/plugin-index/AGENTS.md`: 第三方插件源模板 (复制到别的仓库后的根规范)。
  - `docs/research/AGENTS.md`: 常驻调研沉淀 (议题 #31332): 条目格式, 编号与落点写法, 批次与通知。
