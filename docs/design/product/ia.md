# 信息架构

> 上游是 [positioning.md](positioning.md): 统一消息总线是唯一亮点, 收件箱是核心入口, Agent 是会话参与者, 插件分 看 / 输出 / 自动化 三类, 只有一套深灰科技配色。本文先盘点现有导航, 再给目标架构, 页面去留, 关键流程与协议缺口。视觉参考应用待定 (见 §7 D5)。

## 0. 概念收敛 (#2426)

一件事 "做到哪了" 只看一处, 同名概念只留一个意思:

- **三层**: **项目** (一组群和它们的议题) → **议题** (群下一级线程, 唯一回答进度的地方: 子项 `children[]`, 关卡 `gate`, 交付证据) → **回合** (Agent 一次干活; 回合卡, 进度卡, 任务卡, 工作流运行都算回合, 要挂议题)。协议 `protocol/src/v1/topic-tree.ts` `converge.ts`。
- **域**: 并入项目 (迁成项目或项目内标签, 由主人在 #2426 选), 迁移前只出只读清单 `GET /api/v1/converge/inventory`; 导航不再画域。
- **工作区**: 只指权限与成员边界 (`Workspace`)。hxoa 管的电脑上的代码目录叫 **代码位置** (协议别名 `HxoaCodeSite`, 存储键不变)。
- **看板**: 只指 **任务看板** (议题与子项的看板视图, 原 "Agent 看板" #2215 与看板行 #1062)。总览的 日常 / 服务器 / 网盘 是 "总览" 的分页; 插件空间叫 "插件页面"。
- **需要我**: 每端只有一个入口 (Web 侧栏顶部, 安卓底栏铃铛), 其他地方只给计数并跳过去; 列表由服务端 `GET /api/v1/need-me` (切点 `need_me.collect`) 合并, 分诊存账号设置 `needMeTriage`, 两端同一份 (G5)。

下文 §1 是收敛前的盘点, 保留作对照。

文中安卓路径省略前缀 `client/android/app/src/main/java/com/hengxin/aioa/`, 记作 `aioa/...`; Web 路径省略 `client/web/src/`, 记作 `web/...`。

## 1. 现状盘点

### 1.1 安卓外壳

入口 `aioa/ui/Shell.kt`。一级页面是枚举 `Tab`:

| Tab | 名字 | 页面 | 内容 |
| --- | --- | --- | --- |
| `OVERVIEW` | 总览 | `aioa/ui/OverviewPage.kt` | 按 `chat.spaces.board` 切看板: `#daily` 日常 (`OverviewV2.kt`: 概况, 今日脉搏, 需要我入口行 (#2426 起跳底栏铃铛), Agent, 重点待办, 正在发生, 资源, 值得一看, 插件卡片), `#servers` 服务器, `#drive` 网盘 (`ui/drive/DrivePage.kt`), 插件空间 (`SpacesSection.kt`; 待办空间整页 `ui/todo/TodoBoardSlot.kt` (待办插件的插件界面, #1309); 云 Agent 空间整页 `ui/cloudagent/CloudAgentBoard.kt`) |
| `CHAT` | 消息 | `aioa/ui/ChatScreen.kt` | 会话列表 `ChatGroupList.kt` (置顶折叠, 群平铺不画域 (#2426), 标签筛选; 列表时间与空状态 `ListTime.kt`), 收藏 `FavoritesPage.kt`, 会话 `ChatThread.kt`, 群设置 `GroupSettingsPage.kt`; 邮件群与推送群用专属展示 (`ui/chat/Mail*.kt`, `ui/feed/`) |
| `AGENT` | Agent | `aioa/ui/AgentPage.kt` | agent harness: 接入电脑上的交互式 CLI (Codex, Claude Code 这类) 的任务卡, 等待确认 / 运行中 / 已结束, 卡上批准 / 拒绝; 顶部一排接入的 Agent (在线 / 离线) |
| `RESOURCES` | 资源 | `aioa/ui/MetricsPage.kt` | CF 额度卡, 主机行与详情, 终端标签 (`ui/term/`), Docker 页 (`ui/docker/`), hxoa 代码位置 (`ui/hxoa/`, #2426 前叫 "hxoa 工作区"); GitHub 与网盘从侧栏 "资源" 子项进 |
| `ME` | 我的 | `aioa/ui/settings/MeHost.kt`, `MeRoot.kt` | 账号, 通知, 外观 (壁纸与样式), 数据源, 接入, 插件, 共享, 工作台与组件, 存储, 服务器, 代理, 网站登录 (内置浏览器, `aioa/browser/`), 调试模式, 成员, CF 额度, 系统发送者, 系统, 更新, 关于 |

不属于任何 Tab 的叠层: GitHub 页 (`GithubPage.kt`, `GithubRepoPage.kt`, 叠在当前栏上), 全局搜索 (`HomeSearch.kt`), 消息横幅 (`MessageBanner.kt`), 共享面板 (`ui/share/`), 总览条目详情 (`EventSheet.kt`), 周报 (`ui/report/`, 从总览打开), 内置浏览器 (`aioa/browser/`), 跳转分派 (`NavDispatch.kt`)。返回路径由 `TabNav.kt` 记录 (最多 8 层, 回不去就回总览)。

两套外壳并存:

- 手机 (最短边 < 600dp 且开了新外壳): `aioa/ui/HomeFrame.kt` (已删, 见下面 "现状")。没有底栏; 左侧栏推开 (账号头, 搜索, 收藏, hxoa, "空间" 树: 总览 / 消息 / Agent / 资源 (子项 主机 / GitHub / 网盘) / 插件空间, 最近 5 个会话, 我的); 顶栏是当前空间名 + ⌄ 空间切换 (`SpaceSwitcher`) + ⋯ 菜单 (新建群聊, 加入群聊, 编辑这个空间, 我的与设置); 顶栏下一排置顶空间标签 (`SpaceTabs`, 最多 5 个, 顺序与置顶存账号设置 `homeTabs`, `HomeTabsStore.kt`); 管理抽屉 `SpaceManage.kt`。
- 平板与旧外壳 (最短边 ≥ 600dp, 或手机关了 "新外壳" 开关 `newShell`): 组件库 `AppScaffold` + 五项 `NAV`, 栏内页面相同。
- 现状: `HomeFrame.kt` 已删; `aioa/ui/Shell.kt` 按最短边分流, 手机走总线外壳 `aioa/ui/bus/BusShell.kt`, 平板走 `TabletShell` (`AppScaffold` + `NAV`); `newShell` 只剩设置存储, 没有读它的地方。

问题:

1. 同一组页面有三处切换 (侧栏, 置顶标签, ⌄ 切换), 加上 ⋯ 菜单和 "我的" 里的 "工作台", 入口重复。
2. 默认落在总览 (看板), 不是收件箱; "需要我" 只在总览日常看板里。
3. Agent 页是任务卡片墙: agent harness 的任务不属于任何会话 (任务信封没有 `channel`); 云 Agent 的对话在插件空间里另有一套 (`ui/cloudagent/`)。
4. GitHub, 网盘, 服务器各有一级或准一级入口, 都是 "看" 类界面却和收件箱平级。
5. 明暗: 安卓外观曾只剩深色 (#230), #2585 起按 v5 浅色稿恢复 跟随系统 (默认) / 浅色 / 深色, 同 Web; Web 外观有浅色 / 深色 (`web/ui/me/Look.tsx`), 主题扩展点 `core.theme.base` 仍要求 `light` 与 `dark` 两套, 与只有深色的定位冲突。

### 1.2 Web 外壳

路由 `web/app/router.ts`: hash 路由 `#/<栏>/<段>`, 栏 `AREAS = overview, chat, agent, res, plugins, me`。外壳 `web/ui/Shell.tsx`: HX-UI 侧栏 (`web/ui/shell/Sidebar.tsx`) + 顶栏 + 栏内容, 每栏一个懒加载包; Ctrl/⌘ K 命令面板 (`web/ui/CommandPalette.tsx`); Alt+1..6 切栏。

导航表 `web/ui/shell/nav.tsx`:

| 栏 | 子项 | 角标 |
| --- | --- | --- |
| 总览 `overview` | 日常, 服务器 (主人) | 需要我条数 (红) |
| 消息 `chat` | 侧栏 "项目" 组 (#399, `web/ui/shell/ProjectTree.tsx`): 工作区 → 项目树形, 每个工作区露星标 + 当前 + 最近活跃前 3 个, "更多" 展开, 点一下切项目; 侧栏收起时由列表页头的切换弹层兜底 (列表在栏内, `web/ui/ChatList.tsx`, 会话 `web/ui/Conversation.tsx`, 右侧检查栏 `web/ui/Inspector.tsx`) | 未读 |
| Agent `agent` | 无 (任务卡; `#/agent/gui` 编程工作台 `web/ui/agent/gui`) | 等你确认条数 (红) |
| 资源 `res` | 主机, CF 额度, GitHub, 网盘, 终端, Docker, hxoa | 无 |
| 插件 `plugins` | 插件空间 (运行时填入), 独立页面 `#/plugins/_page/<挂载>` (`web/ui/space/PluginRoute.tsx`) | 无 |
| 我的 `me` | 账号, GitHub 绑定, 通知, 外观 (含浅色 / 深色, `web/ui/me/Look.tsx`), 数据源与接入, 插件, 共享, 存储, 外接令牌, 成员与邀请, 提示词, 快捷键, 关于 (`web/ui/me/index.tsx`); 只放账号与整个应用的设置, 项目设置与工作区设置从侧栏项目树的 ⋯ / 右键打开 (侧栏收起时从切换器), 画在消息栏详情区 (#393) | 无 |

手机宽度的 Web 直接换成下载页 (`web/ui/AppGate.tsx`), 所以 Web 只需要电脑布局。问题与安卓相同: 六个平级栏, "需要我" 在总览和 Agent 各算一份红点 (#2426 已收成侧栏顶部一处, 总览与任务看板只给计数并打开它)。

### 1.3 现有规范文档

`../ui-spec/home-spaces.md` (侧栏 + 空间切换), `../ui-spec/message-pages.md` (会话概念与页面), `../ui-spec/README.md` (容器与返回), `../../client/android/navigation.md` (返回规则与入口清单)。本文取代它们里关于 "一级入口是什么" 的部分; 会话内页面结构, 省额度改法, 返回规则仍以它们为准。与本文冲突, 需在 D1 定下后同步改的地方:

| 文档 | 冲突 | 按本文 |
| --- | --- | --- |
| `home-spaces.md` 开头, §1, §2, §4 | 按 Telegram 的结构 (侧栏 + 会话页), 默认进总览, 三处切换 (置顶横排, 标题 ⌄, 侧栏 "空间"), ⋯ 菜单含 "编辑这个空间" | 默认进收件箱; 空间不是导航单位; Telegram 不再作参考 |
| `home-spaces.md` §5 | "已定: 去掉底部五栏, 都从侧栏进" | D1 推荐底部四栏, 与此相反, 需主人重新拍板 |
| `home-spaces.md` 设计稿 | 侧栏底部有 "明暗" | 只有深色 |
| `message-pages.md` §2, §6 | 消息是 "顶部标签" 之一, 底栏去掉; 列表最上面一排是标签筛选 | 消息是默认一级入口; 顶部是 "需要我" 分诊区与筛选条, 标签筛选收进筛选条的 "更多" |
| `../ui-spec/README.md` §3 | 栏根页是 "五个底部栏首页", 非总览回总览 | 四个入口, 非消息回消息 |

## 2. 总线已经支持什么

依据 `protocol/README.md`, `protocol/src/v1/`, `../../api/stream.md`, `../../api/chat.md`, `server/src/`。

| 能力 | 现状 | 出处 |
| --- | --- | --- |
| 统一消息 | `Envelope` 四种 kind (`metric` `event` `task` `report`), 来源 `source`, 群 `channel`, 优先级 `need_me / happening / worth_reading`, 动作 `actions`, 跳转 `open` (`NavTarget`: chat / plugin / agent-gui / url) | `protocol/src/v1/event.ts`, `nav.ts`, `constants.ts` |
| 序号与补齐 | 全局递增 `seq`; 连接带 `since` 补发 (一次最多 500, 更多走分页); `welcome.head`; 发送回执 `cid` | `../../api/stream.md` |
| 已读 | 每人每群一个只前进的 `read` 游标, `chat_read` 只推给本人设备 | `server/src/chat-read.ts`, `../../api/chat.md` |
| 在线 | `online` 帧 (在线名单 + 最后在线时间) | `protocol/src/v1/presence.ts` |
| 正在输入 / 正在监听 | `typing` 帧 (人与 Agent 都能发, 约 6 秒过期), `presence` 帧 (监听名单, 输入名单), 群可关 | `presence.ts`, `../../api/stream.md` |
| 群里的 Agent | 每群最多 8 个 (`MAX_CHAT_AGENTS`), 一把 key 一个来源, `reads` 授权可读群, 专属指令带版本 (`guide` 帧), 长期记忆 4000 字 (`AGENT_MEMORY_MAX`), `agent_active` (只推给主人); 长连 `role=chat` 推可读群里的全部消息 | `protocol/src/v1/chat.ts`, `chat-ext.ts`, `presence.ts`, `../../api/chat.md`, `../../api/stream.md` |
| Agent 处理游标 | `chat-agent/next` 返回游标之后没处理的人发消息 (`isHuman`), @ 它或 @全体的带 `mentioned: true`; `done` / `covers` 记为已处理 | `server/src/api-agent-next.ts`, `server/src/agent-cursor.ts` |
| @ | `mentions`: 账号 id, `agent:<keyId>`, `all`; 默认档提醒, 免打扰时 @ 也不提醒 (#843) | `../../api/chat.md` |
| 引用 / 转发 / 合并转发 | `reply` 快照, `fwd`, `bundle.refs` (最多 100 条) + `via` 跨群读取 | `../../api/chat.md` |
| 撤回 / 删除 | 墓碑: 同 id 换新 seq 下发 | `event.ts` `DeletedInfo` |
| 任务与审批 | `task` 快照, `Prompt` 选项, 用户动作 `reply / approve / reject / cancel / ask`, `act` 帧排队投递给交互 Agent; 任务信封没有 `channel`, 不在任何会话里 | `protocol/src/v1/task.ts`, `frames.ts`, `server/src/agents.ts` |
| 事件组 | `groupKey` 同组, `root` 根因, 规则只为根因提醒 | `event.ts` `EventGroup` |
| 规则 | 响铃 / 推送 / 静默 / 摘要 / 聚合 / 丢弃 | `protocol/src/v1/rule.ts`, `../../api/rules.md` |
| 插件 | 扩展点 `commands widgets settings collections push.route message.beforeSend core.theme.base core.chat.renderer core.push.transport views mounts actions`; 插槽 `space.panel app.page overview.card plugin.detail host.detail res.detail res.nav space.page space.action chat.message repo.detail`; 内核事件 `core.message` 等 | `protocol/src/v1/plugin-v2.ts`, `ui-slots.ts` |

## 3. 目标架构

### 3.1 一级入口 (四个)

| 入口 | 是什么 | 收什么 | 角标 |
| --- | --- | --- | --- |
| **消息** (默认) | 收件箱: 顶部 "需要我" 分诊, 下面全部会话 | 群 (人 + Agent), 单聊 (只限人与人, Agent 只在群里), 插件群 `plugin-<id>`, 交互 Agent 与云 Agent 的会话 (G11), 来源群 (输出类插件), 备忘 | 未读 + 需要我 (需要我用强调色) |
| **联系人** | 通讯录: 人, Agent, 来源 | 人 (成员, 单聊对象); Agent (本地 Agent, 交互 Agent 及其接入的电脑, 云 Agent, 自动化插件的 Agent); 来源 (输出类插件, Webhook, 探针, 推送 key, 系统发送者) | 只有异常: Agent 掉线, 指令待更新, 来源报错 |
| **资源** | "看" 类界面的家 | 主机 (含终端, Docker), 网盘, GitHub, CF 额度, hxoa, Agent GUI, 插件独立页面 (`app.page`), 插件空间面板 | 无 |
| **我** | 账号与设置 | 账号 (含 GitHub 绑定), 通知与规则, 外观, 插件 (市场, 已装, 每个插件的设置), 接入 key, 共享, 成员, 存储, 服务器与代理, 网站登录, 系统, 调试模式, 快捷键 (Web), 更新, 关于 | 只有待办设置项 (如电池白名单, 新版本) |

去掉的一级入口: 总览, Agent, 插件。

- 总览看板的内容拆开: "需要我" 进收件箱顶部; "正在发生 / 值得一看" 本来就是消息, 回到各自会话; 概况 / 今日脉搏与周报变成日报会话里每天一条总结消息 (一切皆消息); 资源格子进资源页; 插件卡片 (`overview.card`) 改挂到资源页或由插件改发消息。
- Agent 页的任务卡: 等你确认的进 "需要我"; 进行中的显示在该交互 Agent 的会话 (会话顶部状态条 + 消息里的任务卡, 需 G11); 已结束的留在会话历史。Agent 列表与接入的电脑进联系人。
- 插件栏: 管理进 "我 → 插件"; 界面进资源; 空间概念收窄为 "资源里的一组面板", 不再是一级导航单位。

### 3.2 收件箱结构

```
┌ 消息                      搜索  新建 ┐
│ [全部] [未读] [@我] [Agent] [来源]     │  筛选条 (标签筛选放进 "更多")
│ ┌ 需要我 · 3 ─────────────── 全部 ┐ │  分诊区: 最多露 3 条, 可折叠
│ │ ● 审批 发布 v2.9.1   DSH · 2分钟 │ │  每条可就地操作 (批准 / 拒绝 / 回复)
│ │ ● 磁盘 92%  nas      探针 · 8分钟 │ │
│ └──────────────────────────────────┘ │
│ 置顶会话 (超过 3 个折叠)              │
│ 会话行 ... (域是一行)                 │
└──────────────────────────────────────┘
```

- "需要我" 的来源: `priority = need_me` 且未处理的事件, 等待回答的 `task` 提问, @我 且未读的消息。三者合并按时间倒序, 同 `groupKey` 合成一条。
- 分诊动作只有三个: 处理 (就地完成或进入会话定位到那条), 稍后 (1 小时 / 今晚 20:00 / 明早 9:00 / 自定义, 按设备本地时区), 忽略 (标记已处理)。状态跨设备同步 (见 §6 缺口 G5)。
- 筛选条是视图, 不是新的数据源; "Agent" 筛选列出有 Agent 参与或 Agent 发起的会话, "来源" 列出来源群。
- 收藏, 最近, 搜索都从收件箱顶栏进, 不放侧栏。

### 3.3 会话页

- 顶栏: 名字 + "n 人 · m 个 Agent" + 活动状态 (谁在监听, 谁在输入, 哪个 Agent 正在执行第几步)。
- 消息流: 人与 Agent 同样的行结构; Agent 的任务卡, 审批卡, 推送卡, HTML 卡, 合并转发卡都是消息。
- 输入栏: @ 选人或 Agent; `/` 出插件命令 (`commands`); 多选后出现 "上下文操作" (总结, 浓缩, 重组, 交给 Agent)。
- 会话资料页: 成员, Agent (每个 Agent 的可读范围, 状态, 指令版本), 公告, 展示方式, 通知, 清空。

### 3.4 插件三类放在哪

| 类 | 安装与设置 | 日常出现的位置 | 打开方式 |
| --- | --- | --- | --- |
| 看 | 我 → 插件 | 资源 (独立页面, 面板组); 资源详情插槽 (`host.detail`) | 资源页点开; 消息的 `open: { to: "plugin" }` 直达; 会话里点卡片 |
| 输出 | 我 → 插件 (写明会写哪些群, 大约多频繁) | 收件箱里的来源群; 联系人 → 来源 | 就是会话 |
| 自动化 | 我 → 插件 (写明它的 Agent 能读哪些群) | 联系人 → Agent; 所在会话 (插件群 `plugin-<id>` 或被拉进的群) | 在会话里 @ 它; 用 `/` 命令 |

### 3.5 资源, 网盘, 设置

- 资源页是分组列表: 主机 (每台一行, 点开详情: 指标, 终端, Docker, 插件挂的 `host.detail`), 存储 (网盘, CF 额度), 代码 (GitHub, hxoa), 插件页面 (每个 `app.page` 挂载一行)。
- 网盘不再挂在总览看板或资源子标签的同时两处, 只在资源 → 存储下。文件消息长按 "存到网盘" 不变。
- 设置只在 "我"。外观只留与明暗无关的项 (强调色, 圆角, 紧凑, 壁纸), 没有明暗切换。

### 3.6 导航模型

**手机 (最短边 < 600dp)**

- 底部四栏: 消息, 联系人, 资源, 我。只在四个根页出现。
- 子页 (会话, 资料, 资源详情, 设置子页) 右侧推入, 盖住底栏 (与 `../ui-spec/README.md` §3 一致)。
- 不要侧栏, 不要置顶空间标签, 不要标题 ⌄ 切换。最近会话就是收件箱本身。
- 返回: 子页逐级退; 根页非 "消息" 时回 "消息"; "消息" 根页退出 App。跨栏跳转 (通知, 横幅, 消息里的 `open`) 记来源, 规则沿用 `TabNav`, 默认根改为消息。

**平板与电脑 (Web 同此)**

- 最短边 ≥ 600dp: 左侧窄导航栏, 四个入口图标 + 角标, 底部账号头像。
- 宽度 ≥ 840dp (与 `../ui-spec/README.md` §4 一致; Web 只有电脑布局, 总是此档): 消息与联系人用主从两栏, 左列表, 右会话或资料; Web `wide` 再加右侧检查栏 (会话资料, 正在看的插件界面, Agent 状态)。600 到 840dp 之间单栏, 子页右侧推入。
- 资源与我: 左分组列表, 右详情。
- 命令面板 (Web Ctrl/⌘ K, 平板键盘同键) 可直达任一会话, 联系人, 资源, 设置项。

**通知与深链**

- 通知点开: `need_me` 的进收件箱并展开那条分诊项; 普通消息进会话定位到 `seq`; 带 `open` 的按 `NavTarget` 走。
- 插件界面深链 `{ to: "plugin", plugin, path }` 一律以子页打开在资源栏下, 返回回到发起它的会话。
- `{ to: "agent-gui" }` 打开资源 → 代码 → Agent GUI; `{ to: "url" }` 在安卓用内置浏览器打开, 返回回到原处。

## 4. 关键流程

### 4.1 收到 → 分诊 → 处理

1. 来源或 Agent 发出 `need_me` 事件; 规则决定响铃或推送。
2. 手机收到通知; 打开 App 落在 "消息", 分诊区顶部是这条, 高亮一次。
3. 用户在分诊行上:
   - 能就地处理的 (批准 / 拒绝 / 选项): 点按钮, 发 `act` 或 `UserAction`, 行变为 "已处理" 后滑出。
   - 需要看上下文的: 点行, 进会话并定位到该 `seq`, 处理后返回, 分诊区已少一条。
   - 暂时不处理: 左滑 "稍后", 选时间 (选项见 §3.2); 到点重新出现并再提醒一次。
   - 不需要处理: 右滑 "忽略"。
4. 事件被来源标为 `resolved` (例如告警恢复) 时, 分诊行自动移走, 不需要人动。
5. 所有设备同时更新分诊区。

### 4.2 在会话里 @Agent

1. 在群里输入 `@`, 候选里人和 Agent 分组, Agent 带在线状态。
2. 选中 Agent, 写问题, 发送; 消息 `mentions` 含 `agent:<keyId>`。
3. 会话顶栏出现 "<Agent> 正在监听" (长连的) 或在下一轮拉取时出现 "正在输入"。
4. Agent 读取上下文: 不只这一条, 而是游标之后的增量与它可读的群。
5. Agent 回复: 普通结论直接发消息 (带 `reply` 指向提问); 需要确认的发 `task` 提问, 同时进入提问人的 "需要我"。
6. 长任务: 会话顶部状态条显示 "执行中 · 第 n 步", 点开看步骤; 完成后状态条消失, 结果是一条消息。

### 4.3 AI 与 AI 对话

1. 主人在群资料页为 Agent A 打开 "可读其他 Agent 的消息" (默认值见 D3)。
2. 人在群里 @A 提问, 或 A 按定时自己开始。
3. A 回复时 @B 请求协助; B 的待处理里出现这条 (被 @ 的 Agent 消息)。
4. B 回复并可再 @A; 会话里按普通消息呈现, 每条标出 "由 A 发起" 的链路。
5. 防循环: 一条链路超过设定轮数 (例如 6 轮) 或预算, 服务端停止投递并发系统提示 "Agent 对话已暂停, 需要你决定是否继续", 这条进 "需要我"。
6. 人随时插话, 插话的消息对两个 Agent 都是 "人发的", 优先处理。

### 4.4 总结 / 浓缩 / 重组上下文

1. 会话里长按一条 → 多选, 或在会话菜单选 "按时间段选择"。
2. 底栏出现上下文操作: 总结, 浓缩, 重组, 交给 Agent。
3. 选 "总结", 指定由哪个 Agent 做 (默认本群主 Agent)。
4. 客户端发一个上下文操作请求 (带所选 `seq` 范围或列表); Agent 收到后读取原文, 产出一条消息, 带 `refs` 指回原文。
5. 选 "浓缩": 结果消息发出后, 原消息在会话里折叠成 "已浓缩为 ↑", 可展开。
6. 选 "重组" (例如把 Agent 之前分三次给的清单合成一份): 新消息标记 `supersedes` 原输出; 原输出折叠为 "已被新版本替代", 可展开看原文, 点开跳到新版本。不开放编辑消息, 改动一律走替代, 历史可追溯 (定位 §5.4)。
7. 结果可以转发, 精选进日报群, 被别的 Agent 继续读。

### 4.5 安装与配置插件

1. 我 → 插件 → 市场, 每个插件卡片标出它的类: 看 / 输出 / 自动化 (可多选)。
2. 详情页按类说明影响:
   - 看: 会在资源里多出哪些页面。
   - 输出: 会写哪些群, 优先级上限, 预估频率。
   - 自动化: 它的 Agent 能读哪些群, 会不会被别的 Agent @, 每天请求预算。
3. 安装 → 依赖与权限确认 → 设置 (`settings` 扩展点) → 完成。
4. 完成后落点按类: 看类跳到资源里新页面; 输出类跳到它的来源群 (显示 "已接入, 等第一条消息"); 自动化类跳到它的插件群, 第一条是 Agent 报到消息。
5. 停用 / 卸载在同一详情页; 卸载时说明哪些群和消息会保留。

### 4.6 从消息打开插件界面

1. 一条消息带 `open: { to: "plugin", plugin, path }` (例如降价提醒带商品走势)。
2. 点消息卡或卡上的按钮, 以子页推入插件界面 (宿主外框 + 插件 `views` 内容)。
3. 插件界面收到消息上下文 (群, `seq`), 可以据此定位到对应条目。
4. 界面里的动作 (命令 `run.api`, `run.send`) 结果回到原会话成为新消息。
5. 返回回到原会话原位置。

## 5. 现有页面去留

| 现有页面 | 位置 | 去留 | 去向 / 说明 |
| --- | --- | --- | --- |
| 总览 日常 `#daily` (`OverviewV2.kt`, `web/ui/overview`) | 一级 | 拆除 | 需要我 → 收件箱分诊区; 正在发生 / 值得一看 → 各自会话; 资源格子 → 资源页; 概况 / 今日脉搏 → 日报会话里每天一条总结消息 |
| 总览条目详情 (`EventSheet.kt`) | 总览底部抽屉 | 合并 | 会话里点消息看详情 (同一份 Markdown / HTML 渲染) |
| 周报 (`ui/report/`) | 总览里打开 | 移动 | 日报 / 周报会话里的 `report` 消息, 点开是同一个详情页 |
| 总览 服务器 `#servers` | 一级看板 | 移动 | 资源 → 主机 |
| 总览 网盘 `#drive` | 看板 | 移动 | 资源 → 存储 → 网盘 |
| 插件空间 (`SpacesSection.kt`, `web/ui/space`) | 看板 / Web 一级 | 合并 | 资源 → 插件页面 (每个空间一组面板) |
| 待办空间 (`ui/todo/TodoBoardSlot.kt`, `web/ui/todo/TodoBoardHost.tsx`, 待办插件的插件界面 #1309) | 看板 | 移动 | 资源 → 插件页面 (待办插件的独立页面); 待办提醒走消息 |
| 云 Agent 空间 (`ui/cloudagent/`, `web/ui/cloudagent`) | 看板 | 合并 | 云 Agent 会话进收件箱 (G11); 账号, 额度, 工作区管理进联系人 → Agent 详情 |
| 消息 会话列表 (`ChatGroupList.kt`, `web/ui/ChatList.tsx`) | 一级 | 保留 | 成为收件箱主体, 顶部加分诊区与筛选条 |
| 收藏 (`FavoritesPage.kt`) | 侧栏 / 消息子页 | 移动 | 收件箱顶栏菜单 |
| 域 (原 `ChatDomain.kt`) | 列表一行 | 拆除 (#2426) | 列表不画域行; 域的新建, 改名, 提醒只在项目设置里, 迁成项目或标签待主人选 |
| 会话 (`ChatThread.kt`, `web/ui/Conversation.tsx`) | 子页 | 保留 | 加活动状态条与上下文操作 |
| 群设置 (`GroupSettingsPage.kt`, `web/ui/Inspector.tsx`) | 子页 | 保留 | Agent 段加 "可读其他 Agent" 开关与状态 |
| 邮件群, 推送群展示 (`ui/chat/Mail*.kt`, `ui/feed/`) | 会话展示方式 | 保留 | 属于来源群的展示方式 |
| Agent 页 任务卡 (`AgentPage.kt`, `web/ui/agent`) | 一级 | 拆除 | 等你确认 → 分诊区; 进行中 → 该交互 Agent 会话的状态条 (G11); 接入的 Agent 与电脑 → 联系人 |
| 定时巡群的云 Agent 接入与设置 (`ui/agents/`) | 群设置子页 | 保留 | 群资料页的 Agent 段; 联系人 → Agent 详情链到同一页 |
| Agent GUI 编程工作台 (`web/ui/agent/gui`) | Agent 子页 | 移动 | 资源 → 代码 → Agent GUI (全屏工具页, 它是工具不是参与者); 它的审批进分诊区 |
| 资源页 主机 / 终端 / Docker (`MetricsPage.kt`, `web/ui/res`) | 一级 | 保留 | 改为分组列表 + 主机详情 |
| hxoa (`ui/hxoa/`) | 资源子项 + 侧栏 | 合并 | 只在资源 → 代码 |
| GitHub 页 (`GithubPage.kt`) | 叠层 + 侧栏 | 移动 | 资源 → 代码 → GitHub (子页, 不再叠层) |
| CF 额度 (`aioa/ui/settings/CfUsagePage.kt`) | 我的 + 资源 | 合并 | 资源 → 存储 (主人) |
| 我的 (`MeRoot.kt`, `web/ui/me`) | 一级 | 保留 | 改名 "我"; "工作台与组件" 行去掉 (空间排序进资源页); 外观去掉明暗 |
| 我的 → 网站登录, 内置浏览器 (`aioa/browser/`) | 设置 + 叠层 | 保留 | 网站登录留在我; 浏览器由 `url` 跳转与消息里的链接打开 |
| 我的 → 系统发送者, 调试模式 | 设置 | 保留 | 系统发送者同时出现在联系人 → 来源; 调试模式留在我 → 系统 |
| 共享面板 (`ui/share/`), 我的 → 共享 | 叠层 + 设置 | 保留 | 共享邀请作为消息进收件箱; 管理在我 → 共享 |
| 我的 → 数据源 / 接入 (`aioa/ui/SourcesPage.kt`, `aioa/ui/settings/IntegrationsPage.kt`, `web/ui/me/Sources.tsx`) | 设置 | 合并 | 联系人 → 来源 (看与管理); 我 → 接入 key 只管密钥 |
| 我的 → 插件 (`aioa/ui/settings/PluginsPage.kt`, `web/ui/me/Plugins.tsx`) | 设置 | 保留 | 加三类标注与按类的安装后落点 |
| 侧栏 `HomeSidebar` (手机) | 外壳 | 移除 | 由底部四栏取代 |
| 置顶空间标签 `SpaceTabs`, 标题 ⌄ `SpaceSwitcher`, 管理抽屉 `SpaceManage.kt` | 外壳 | 移除 | 空间不再是导航单位; 资源页内排序代替 |
| ⋯ 菜单 (新建 / 加入群聊, 编辑空间, 外观) | 外壳 | 合并 | 新建 / 加入进收件箱顶栏 "新建"; 其余删 |
| 明暗切换 (`web/ui/me/Look.tsx`; 安卓 设置 → 外观 → 明暗, #2585) | 设置 | 保留 | 跟随系统 (默认) / 浅色 / 深色 |
| 全局搜索 (`HomeSearch.kt`, 命令面板) | 叠层 | 保留 | 入口在收件箱顶栏 (手机) 与命令面板 (宽屏) |
| 消息横幅 (`MessageBanner.kt`) | 全局 | 保留 | need_me 横幅点开进分诊项 |
| 账号设置 `homeTabs` (`HomeTabsStore.kt`, `protocol/src/v1/home-tabs.ts`) | 数据 | 移除 (待迁移) | 一级入口固定后不再需要顺序与置顶; 旧值忽略 |
| 新外壳开关 `newShell` 与旧外壳 `AppScaffold` 五栏 (`aioa/config/AppearanceStore.kt`) | 设置 + 外壳 | 移除 | 新 IA 上线即移除, 只留一套导航 |

## 6. 协议缺口

按 IA 需要的程度排序。编号供 issue 引用。

| 编号 | 缺口 | 现状 | 需要 | 影响流程 |
| --- | --- | --- | --- | --- |
| G1 | Agent 读不到别的 Agent | `pendingOf` 只返回人发的消息 (`isHuman`, `server/src/agent-cursor.ts`); 长连 `role=chat` 推可读群全部消息, 但 skill 版 Agent 按 `next` 处理 | `ChatAgent` 加开关 (如 `peers: true` 或按 keyId 白名单); `next` 带上被 @ 的或白名单内 Agent 的消息; 消息加因果链 (`cause`: 触发它的 seq, `hop`: 轮数); 服务端按轮数与预算截停并发系统提示 | 4.3 |
| G2 | 没有 "替代" | 只有撤回 / 删除墓碑 (同 id 换新 seq) | 消息加 `supersedes: [seq]`, 被替代的下发标记 (复用 "同 id 新 seq" 机制写 `replacedBy`); 不做编辑 | 4.4 重组 |
| G3 | 没有上下文操作请求 | 只有合并转发 `bundle` (最多 100 条) 与 `via` 读取 | 一个 "上下文操作" 请求: `{ op: summarize / condense / restructure / delegate, channel, seqs 或 from..to, agent }`, 投递给指定 Agent (可走 `act` 或 `next` 的新字段); 结果消息带 `refs` 与 `op` | 4.4 |
| G4 | 浓缩后原消息折叠 | 事件组 `groupKey` / `root` 只用于提醒 | 结果消息声明 `folds: [seq]`, 客户端据此折叠; 或复用 `groupKey` 加 "已浓缩" 状态 | 4.4 |
| G5 | 分诊状态不跨设备 | "需要我" 已看 / 已处理多在客户端 (Web `seen`, 安卓 `SeenStore.kt`); 服务端只有 `resolved` | 每人每条的分诊状态 `{ done, snoozeUntil }`, 存服务端并推帧同步; `overview` 帧按此过滤 (#2426 已落: 账号设置 `needMeTriage`, `{ act: done / later, at, until? }`, 经 settings 帧同步) | 4.1 |
| G6 | 线程 | 只有 `reply` 快照, 没有线程根与线程列表 (`root` 是事件组根因, 不是线程) | 提议改为 "议题" (群下一级, Agent 上下文按议题给, 待拍板, 见 [topic.md](topic.md) #829); 原定: 暂不做, 靠引用 + G1 的 `cause` 链 + 上下文操作; AI 对 AI 链路多到会话难读时, 再加 `thread` (根 seq), 会话内按线程折叠, 接口按线程取 | 4.2, 4.3 |
| G7 | 群里 Agent 的执行状态 | `typing` 与 `presence.listening`; `agent_active` 只推主人; 步骤只有 `task` 快照有 | `presence` 加 `working: [{ id, name, step?, until }]`, 群里的 Agent 可上报 "第 n 步: ..." | 4.2 |
| G8 | Agent 已读 | Agent 处理游标 `handled` 只在服务端 | `done` / `covers` 推进游标时推帧 `{ t: "agent_read", channel, keyId, handled }` 给群成员, 会话显示 "Agent 已看到"; 人与人的已读见 D4 | 4.2 |
| G9 | 从消息打开插件界面带不了上下文 | `NavTarget` `to: plugin` 只有 `path`; 插槽没有 "消息详情" | 新插槽 `message.detail` (frame `page`, ctx `channel` `seq`), 或 `NavTarget` 加 `ctx` | 4.6 |
| G10 | 插件类别 | 清单没有 "看 / 输出 / 自动化" 字段; 输出插件写哪些群, 频率没有声明 | 清单 `kinds: ["view", "output", "automation"]`, 输出类声明目标群与优先级上限, 安装页据此展示 | 4.5 |
| G11 | 交互 Agent 任务与云 Agent 会话不在总线 | agent harness 的 `task` 信封没有 `channel` (`server/src/agents.ts`); 云 Agent 网关的会话在插件自己的存储与事件流里, 只把回调通知带 `open` 发进通知群 | 交互 Agent 的任务已归群: 任务快照与信封带 `channel`, 即任务事件落进的群 (目前是该 Agent 自己的群), 进度与结果是这个群里的消息; 待做: 由群里的消息触发的任务归回那个群 (TaskOp 带群); 每个云 Agent 会话映射一个 channel (消息镜像进 channel), 收件箱与分诊统一处理 | 3.1, 4.2 |
| G12 | 流式回复 | 群消息只有整条; 云 Agent 有自己的流 | 最小做法: Agent 先发一条带 `streaming: true` 的消息, 之后用同 id 新 seq 覆盖正文, 结束时去掉标记; 中间态不触发提醒, 不进分诊, `since` 补发只给最新版 | 4.2 |
| G13 | 明暗与主题 | `core.theme.base` 要求 `light` / `dark` 两套 (`protocol/src/v1/plugin-v2.ts`); Web 外观有浅色 / 深色 | 去掉 `light` (旧清单里的 `light` 忽略), 主题插件只覆盖强调色; Web 删明暗设置 | 3.5 |
| G14 | 首页布局设置 | `homeTabs`, 空间 `pinned` / `hidden` 用于导航 | 一级入口固定后废弃导航用途; 空间状态只用于资源页内排序 | 3.1 |

已经够用, 不需要改的: 统一信封与 `seq` 补齐, 本人已读游标, 在线与输入, @ 与 `mentioned`, 合并转发与 `via`, 任务提问与用户动作, 优先级与规则, `NavTarget` 的会话定位。

## 7. 待定

只列需要主人拍板的。以下已按定位定下, 见正文: 概况与周报变成日报消息 (§3.1), 线程暂不做 (G6), 浓缩 / 重组后原消息折叠可展开 (§4.4), 不开放编辑只做替代 (G2), "稍后" 的时间选项 (§3.2), Agent GUI 放资源 (§5), `newShell` 与旧外壳上线即移除 (§5)。

| 编号 | 问题 | 选项 | 建议 |
| --- | --- | --- | --- |
| D1 | 手机一级导航用底部四栏还是只用侧栏 (`home-spaces.md` §5 已定过 "去掉底部五栏, 都从侧栏进") | A 底部四栏; B 收件箱全屏 + 左侧栏 (四个入口在侧栏) | A: 入口少且固定, 拇指可达, 返回语义清楚; 侧栏方案每次换入口多一步 (先拉开侧栏) |
| D2 | 第二个入口叫 "联系人" 还是拆成 "Agent" 单列 | A 联系人 (人, Agent, 来源三段); B 单独 Agent 栏 | A: Agent 是参与者, 和人放一起; 单列会让它又像任务中心 |
| D3 | Agent 互读默认开还是关 (G1) | A 默认关, 群资料页逐个打开; B 默认开, 靠轮数与预算截停 | A: 额度可控, 行为可预期; AI 对 AI 是亮点, 所以开关放在群资料页 Agent 段最显眼处 |
| D4 | 人与人的已读是否公开 (G8) | A 只公开 Agent 已读; B 人与人也公开 | A: Agent 已读帮人判断要不要等, 人与人已读是社交压力, 小圈子里收益小 |
| D5 | 视觉参考应用 | 正在重新选择 (不用 Telegram) | 选定前按现有 HX-UI 深灰令牌推进, 不阻塞 IA 改造; 定了补进定位 §5.6 与 `../ui-spec/` |
