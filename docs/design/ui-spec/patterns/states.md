# 模式: 空态, 加载, 出错 (#535 #537)

什么时候读: 一块内容 (整页, 区块, 列表, 弹层里的一段) 还没取到, 取不到, 或取到了但是空的。总原则见 [README.md](README.md)。

## 1. 一条规则

每块内容在任一时刻只处于四态之一: 加载, 出错, 空, 有内容。前三态只用三个 Kit 件画, 两端同名, 页面不自己写:

| 态 | Kit 件 | 画成 | 不许 |
| --- | --- | --- | --- |
| 加载 | `KitLoading` | 与列表行同形的骨架 (圆点 + 两行), 依次变淡, 呼吸; 减少动画时不动 | 留白; 一行 "加载中" 文字; 整页转圈 |
| 出错 | `KitError` | 红色图标 + 标题 (哪样东西没取到) + 原因原样 + "重试" | 红色文字; 只弹 toast; 失败后留白或当成空 |
| 空 | `KitQuiet` | 图标 + 一句话说清为什么空, 可带次行说明与一个动作 | 灰色文字; "暂无数据" 不说原因; 插图 |

- 加载不留白 (#537): 第一次取数时立刻画 `KitLoading`, 行数接近真实内容 (列表 3 到 6 行, 卡片里 1 行)。已经有旧内容时不换回骨架, 原地刷新 (安卓 `PageStates` 的缓存, Web 的本机缓存先画)。
- 出错一定能重试: 能重取就给 `onRetry`; 原因原样给 (服务端或探针的原话), 下一步提示放次行 (如 "在主机上运行 gh auth login 后重试")。
- 空态文案: 一句话, 主语是用户看到的东西, 说为什么空或下一步: "还没有令牌。在群信息里群成员的 + 接入"; 筛选造成的空要和 "一个都没有" 分开, 并给 "清除筛选"。半角标点, 句号用 `。`。
- 操作失败 (发送, 保存, 上传) 不归本模式: 那是反馈 (toast / 行内失败 + 重试), 见反馈模式。
- 按钮自己的等待 (提交中) 用按钮的 `loading`, 不归本模式。

## 2. Kit 件 (两端同名同义)

登记在 `protocol/src/v1/ui-kit.ts`。Web 在 `client/web/src/ui/kit/states.tsx`, 安卓在 kit 包 `States.kt`。

| 件 | Web | 安卓 |
| --- | --- | --- |
| `KitQuiet` | `<KitQuiet icon? hint? action? tone?="muted"\|"success" size?="compact"\|"page">一句话</KitQuiet>` | `KitQuiet(text, modifier, icon = "inbox", tone = KitTone.Muted, action: (@Composable () -> Unit)? = null)` |
| `KitLoading` | `<KitLoading rows?=3 divided? label?="正在读取" height? inline? />` (`aria-busy`) | `KitLoading(modifier, rows = 3, height: Int? = null, inline = false)` |
| `KitError` | `<KitError title?="读取失败" reason? onRetry? size?>{提示}</KitError>` | `KitError(reason, modifier, title: String? = null, onRetry: (() -> Unit)? = null)` |

- `size="page"` (整页只有这一块, 如手机拦截页) 的那一句是页标题, 加粗正文色; 列表与卡片里的 `compact` 是灰色正文。
- 安卓按 `CardState` 选态的外壳 `StateBody(state, emptyText, onRetry, emptyIcon) { 内容 }` 只是分派到上面三个件, 外加 "过期" (内容变淡 + 最后更新时间); 不另画。
- 插件界面的 `{ t: "empty" }` 节点就是 `KitQuiet`; 插件界面的加载与出错由宿主画 (`KitLoading` / `KitError`), 插件碰不到。
- 与内容同形的骨架: 列表与详情用 `rows`; 图表, 热力格, 编辑器这类一整块用 `height` (内容的高度, 不跳版); 一个还没到的值 (计数, 连接状态, 额度, 路径) 用 `inline`, 行内一小段骨架; 还没到的一排标签 (`KitChips`) 用 `chips`, 一排胶囊。页面不另写骨架。
- 按钮自己的等待 ("加载更早的") 用按钮里的 `Spin`, 文字不变。

## 3. 主流做法 (对标)

- 微信 / Telegram: 会话与联系人列表首屏是灰色占位行, 不出 "加载中"; 网络不通时顶部一条状态, 列表保留旧内容。
- Slack / 飞书: 频道与消息先画骨架行; 取不到时区块里一张卡: 原因 + "重试"; 空频道一句话 + 一个动作 ("邀请成员")。
- Apple: 空态一句话 + 一个主动作, 不放插图与解释性长文。

## 4. 守卫

`pnpm run check:kit` 跑 `tools/check-states.ts`:

- Web 页面 (`client/web/src/ui`, kit 目录与截图入口除外) 出现 `加载中` / `读取中` / `TXT_LOADING`, 或直接 import `@hx/ui/ui/empty` / `@hx/ui/ui/skeleton`, 报错。
- 安卓 App, 组件库, 画廊的字符串里出现 `加载中` / `读取中`, 或调已删的 `Skeleton(` / `BusEmpty(`, 报错。
- 存量在脚本的 `ALLOW` 里 (注释 `迁移中 #535`), 只减不增; 某个文件迁完却没从 `ALLOW` 删掉也报错。

## 5. 迁移状态

已迁 (PR "统一空态加载与错误态"):

- [x] Kit: Web `KitLoading` `KitError` 新增, `KitQuiet` 搬进 `states.tsx` 并加 `hint` `action` `size`; 安卓 `KitLoading` (替换 `Skeleton`) `KitError` 新增, `KitQuiet` 加 `action`, `StateBody` / `StatCard` / `DataCard` 改为分派到三个件。
- [x] 删除旧副本: Web `Panes.EmptyState`, `WfSkeleton` `WfError` (工作流), `IssueSkeleton` `IssueError` (issue); 安卓 `Skeleton`, `BusEmpty`, `ParticipantsPage.Empty`。
- [x] Web 一行 "加载中" 文字与 `EmptyState` 共 50 个文件改成 `KitLoading` / `KitQuiet` / `KitError` (我的, 群聊, 邮件, 云 Agent, 空间, 项目设置, 插件界面, 网盘, 待办, GitHub, 工作流, issue)。
- [x] 安卓 26 个页面: "加载中..." 文字, `KitQuiet("加载中")`, 直接用的 `Skeleton`, `BusEmpty`, 云 Agent 对话的手拼出错 + 重试。

已迁 (PR "三态存量清零", #535):

- [x] Kit: 两端 `KitLoading` 加 `height` (整块) 与 `inline` (行内一小段)。
- [x] Web 行内状态字 9 个文件: 连接状态, 文件计数, 账号代理, 额度, 收藏 / 回收站 / 分享计数, 铃铛数据道 → `KitLoading inline`; Agent 时间线 "加载更早的对话" 用按钮里的 `Spin`; `TXT_LOADING` 常量删除。
- [x] Web 与内容同形的骨架 23 个文件 (总览各卡, GitHub 卡, CF 用量, 插件页, 网盘, 工作流 / issue 详情, 接入说明) → `KitLoading height` / `rows`; 直接拼 `Empty` 的 4 处 (Agent 终端抽屉, 时间线空态, 手机拦截页, 终端欢迎页) → `KitQuiet` / `KitLoading`。
- [x] Web: 等你决定 (Inbox), 会话列表首屏, Docker 日志, 网盘文本预览 → `KitLoading`; 大图查看已在 image 模式迁走。
- [x] 安卓 8 个页面: Docker 日志, GitHub 历史 "加载更多", 云 Agent 出口 IP, 代理状态摘要, 终端文件树路径, 配置计数, 网盘预览与列表底部 → `KitLoading` (`inline` / `rows`)。

守卫 `ALLOW` 已清空: 新出现的 "加载中" 文字与直接引 `Empty` / `Skeleton` 一律报错。
