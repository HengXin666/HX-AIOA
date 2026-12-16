# 统一推送卡片 (feed)

一批条目 (福利, 开源项目, 资讯) 用一条消息推送, App 原生绘制, 不再各自写 HTML。对应 #70, 设计稿见 [mail-feed.html](../design/mockups/mail-feed.html)。

## 格式

`POST /api/v1/messages` 或 `POST /api/v1/events` 的 `data` 里带 `feed`:

| 字段 | 说明 |
| --- | --- |
| `source` | 来源名, 如 `NodeLoc`, 用于摘要 |
| `items[]` | 1 到 50 条 |
| `items[].title` | 必填, 200 字内 |
| `items[].id` | 稳定 id (帖子 id), 默认取 `url` |
| `items[].url` / `site` | 链接与站点 (不写取 `url` 域名), 站点决定图标 |
| `items[].kind` | 本群标签的 id, 见下方 "标签"; 没设置的群为 `deal` 福利 / `oss` 开源 / `news` 资讯 / `other` |
| `items[].status` | `ok` 有效 / `go` 进行中 / `doubt` 存疑 / `dead` 失效 |
| `items[].summary` | 400 字内结论 |
| `items[].todo` | 要做什么 |
| `items[].until` | 截止日期 |
| `items[].heat` | 热度 (数字, 综合热度或浏览数) |
| `items[].likes` | 点赞数 (非负数字, 可选) |
| `items[].replies` | 评论 / 回复数 (非负数字, 可选) |
| `items[].at` | 原帖发布时间, 毫秒或 ISO (秒级时间戳也认), 存成毫秒; 不写时 App 用消息时间 |
| `items[].links[]` | 最多 4 个 `{label, url}` |
| `items[].series` / `verdict` / `detail` | 走势, 判词, 点开后的只读详情 (#666) |
| `items[].why` | 为什么和主人有关, 一句, 200 字内 (#710) |
| `items[].quote` | 金句 `{text, where?}`: 原话 200 字内, 出处 (如 "23 楼") 20 字内 (#710) |
| `items[].attention` | `interrupt` 打断 / `glance` 一眼 / `deep` 深读; 不写按内容推断 (#710) |
| `items[].rel` | 挂在主人哪件事上 (#732): `{goal, kind: project \| idea, area?, because, basis[1..4]: {kind: repo \| issue \| signal \| src, label, text?, url?}}`; 至少一条依据来自主人自己是强关联, 只有原站是弱 (`protocol/src/v1/feed-rel.ts`) |
| `heads[]` | 顶层, 父 Agent 给某件事一句结论 `{goal, text}` (120 字内, 最多 20 条), 首屏组头用它 (#732) |

定义与校验在 `protocol/src/v1/feed.ts` (`parseFeed`, `feedText`)。没写 `text` / `title` 时服务端用 `feedText` 生成通知摘要, 一批只响一次。信息流群 (`view: feed`) 里 Agent 发带 `html` 的消息会被拒收 (422 `feed_required`, 错误里给出 feed 写法和本群标签, `server/src/feed-guard.ts`); 主人和普通文字不受影响。旧的 HTML 推送在 App 里按摘要 "【类别】a；b" 拆成条目, 点开看原卡片 (`ui/feed/FeedLegacy.kt`)。

## 展示

- 普通群: 每批是一张卡片气泡 (`ui/feed/FeedCard.kt`)。
- 群设置打开 "信息流展示" (`ChatMeta.view = "feed"`, 仅群主, 邮件群和备忘不可切换): 整个群变成信息流 (Web `ui/chat/feed/FeedView.tsx`, 安卓 `ui/feed/FeedView.kt`), 分 今天 / 全部 / 收藏 / 用过 / 噪音, 按类别筛选, "只看有效"。同 id 的条目只保留最新一次。
- 首屏按主人的事分组 (#732, #731 方向 A, 切点 `ui.feed.home`, 规则在协议 `feedHome`, 两端照 `protocol/fixtures/feed/home.json` 核对): 今天 / 全部 页签顶上一行 "上次打开 <时刻> 之后新增 N 条 · 要你处理 a · 挂在你的事上 b · 顺便 c" (上次打开存本机, 5 秒内重进算同一次; 第一次打开写 "共 N 条"); 打断卡置顶; 强关联的按事 (项目 / 点子) 分组, 组头一行是父 Agent 的 `heads` 结论, 没有时是 "新 N 条 · 判词 X · 最新 标题" (判词取语气最重的); 弱关联, 无关联, 我标了关联错了的进 "顺便看看", 默认收起 (露前 3 条标题, Web 展开记在 `?faside=1`); 一条强关联都没有时不分组, 平铺; 类别与只看有效先筛再分组; 收藏 / 用过 / 噪音 页签平铺。
- 关联胶囊 (切点 `ui.feed.rel`): 带 `rel` 的卡上 "关联 事 · 子域 · 强/弱 · 依据 N" 加一句为什么, 取代 `why` 一行; 点胶囊就地展开依据 (出处种类, 原话, 有链接的 "打开"; Web 记在 `?frel=<条目>`), 底部 "关联错了"; 菜单 (Web 右键与 ⋯, 安卓长按) 也有这一项 (带 `rel` 才有)。
- 标记是本人存服务端的反馈信号 (#678, `GET` / `POST /api/v1/feed/signals`): 收藏 / 用过 / 失效 三选一, 有用 / 噪音 (可带理由) 二选一, 关联错了 (`rel: "wrong"`, #732, 和有用 / 噪音互不影响), 打开过; 改了先显示再写, 失败退回并可重试, 成功可撤销; 本群 Agent 用 `hxaioa feedback --new` 读增量。以前只存本机的旧标记打开群时搬上服务端后删掉。
- 安卓右滑 = 用过了 (再滑一次取消), 左滑露出 "失效" 按钮, 点了才标记。
- 每条都显示时间: 有 `at` 用 `at`, 否则用消息的服务端时间。站点, 摘要, 要做什么, 截止, 热度缺哪个就不画哪个, 不留空行。
- 卡片按 `feedShape` (#710) 分层, 两端同一张表: 打断 (`attention: interrupt`, 语气色描边, 顶上 "要你处理", 要做是唯一动作, 信息流页排最前) > 走势 (带 `series`, 迷你走势悬停 / 按住读数) > 判断 (带 `verdict`, 判词大字与理由在标题下一行) > 深读 (带 `detail` 或写了 `deep`, 左侧色条与标题前书本, 底部 "读原文" 直接去原站, 不做二次总结, 依据是次要折叠) > 一眼; 两端都是 标题 → 与你有关 → 金句与出处 → 站点与时间, 热度 / 点赞是次要色; 时间与走势读数补零 (`12-06`, `08:05`)。
- 版式细节 (#710 打磨, 两端一致): 走势卡标题前有走势标记 (随涨跌着色), 一眼卡行距最紧; 迷你走势起点空心, 最低点绿, 最后实心, 推送方给的 `low` / `high` 画成带名字的虚线, 下面写起止日期与 现在 / 最低 / 最高 / 变化; 读数是一行气泡 "日期 · 名称 数值 · 环比", 浮在图顶另留的一条里, 居中于点, 不盖图外的字; 没给时刻时写 "最新" "3 次前", 不写 "第 N 个点"; "要做" 是带勾选图标的动作块; 截止写在底部站点行 (日历图标); 多个链接收成 "第一个 等 N 个链接"。
- 反馈入口两端一致: 有用 / 噪音… / 收藏 / 用过了 / 标失效 只在同一份菜单里 (Web 右键与悬停 ⋯, 安卓长按, 按 context-menu.md), 星标是收藏的快捷, 标过的在标签行显示 (有用 / 噪音 / 用过了); 卡片上不再单放 用过了 / 标失效; 点卡片 Web 展开详情, 安卓出过渡层。
- 桥接云 Agent 的回复里整段或代码块是信息流 JSON 时拆成卡片 (#705 #708); 群资料里该 Agent 的管理弹层 "回复按信息流展示" 关掉 (`CtxGrant.feed = false`) 后按原文显示, 已拆的不动 (#710)。定时巡群 (含网关直送接入的, 如早报) 在它的设置页有同一个开关 (`ChatAgent.feed = false`, `PATCH /chats/{群}/agents/{key}`): 关掉后它推的 `feed` 不画成卡片, 正文换成推送的原文 (JSON 代码块), 在信息流群的写入检查之后做。
- 有链接点开链接 (内置浏览器); 旧格式有原 HTML 的点开看原卡片; 两样都没有的点开看详情 (全部字段不截断, `ui/feed/FeedDetail.kt`)。

## 标签

每个信息流群有自己的标签表 (`ChatMeta.feedTags`, 版本 `feedRev`), 没设置时用默认四类。定义在 `protocol/src/v1/feed-tags.ts`。

- 标签: `{id, label, desc, color?}`; id 小写英文, label 8 字内, desc 是归类定义 (必填), color 取 orange/blue/green/red/purple/teal/pink/gray。顺序即优先级。
- 群主: 群设置 → 信息流标签 (增删改, 排序, 恢复默认); 接口 `PATCH /api/v1/chats/{c}` `{"feedTags":[...]}`, `null` 恢复默认。每次改 rev 加一。
- 专属指令列出全部标签和定义, 规定一条只打一个, 好几个都说得通时取靠前的; 标签表一变指令版本就变, Agent 会收到更新通知。
- 服务端拒收信息流群里未声明的 `kind` (400, 错误里列出可用标签)。
- Agent 追加: 先 `GET /api/v1/chat-agent/feed-tags` 拿 `{tags, rev}`, 再 `POST` 同路径 `{"rev":<rev>,"tag":{...}}`; rev 过期或重名返回 409。Agent 不能改名或删除。
- 客户端按群的标签表显示名称和颜色; 旧消息里表中没有的标签显示原 id, 中性色。类别筛选的计数按标签顺序。
- 测试: `tools/e2e-feed-tags.mjs`, `server/test/feed-tags.test.ts`。
