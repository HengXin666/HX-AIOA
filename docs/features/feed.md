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
- 群设置打开 "信息流展示" (`ChatMeta.view = "feed"`, 仅群主, 邮件群和备忘不可切换): 群打开后是封面墙 (#874, 设计 #853), 页头 群名 + `信息流 | 聊天` 分段 (Web 记在 `?fv=chat`, 聊天就是普通会话视图, 页头同一个分段切回) + 群资料。同 id 的条目只保留最新一次; 群里人发的话 (有发送账号或引用了别的消息) 不上墙。
- 页头下一行频道: 推荐 (全部) + 本群出现过的标签 (顺序跟标签表), 右侧 收藏 / 看过 (Web 记在 `?fch=` `?fsel=`, 切点 `ui.feed.filter`)。墙上排序是切点 `ui.feed.rank` (core: 推送时间新到旧; 标了噪音的不上墙, 失效的淡显)。
- 墙 (Web HX-UI `Masonry`, 容器宽 840 起 3 列, 以下 2 列; 安卓两列交错, 见下): 每张卡 (切点 `ui.feed.card`, HX-UI `CoverCard`) 只有三层: 封面, 最多两行标题, 灰色一行 "来源 · 时间 · 一个数字" (热度 > 点赞 > 评论, 都没有不写)。封面按 图 (`cover`, 宽高比照给的 `w/h` 夹在 3:4 到 16:9) > 走势 (`series`, `TrendCover`: 现价大字 + 标签与站点 + 无轴面积图) > 大字 (`TextCover`, 标题当封面) 选; 图加载失败换大字。卡上不放类别标签, 状态, 判词, 关联胶囊, 按钮, 小圆点与色条。
- 详情 (切点 `ui.feed.detail`): 点卡打开对话框, 地址记在 `#/chat/<群>/<条目 id>` (`ui.feed.expand`)。左边视觉主体放大: 图, 或走势 (现价, 最低 · 最高 · 比起点, 带坐标的 HX-UI `AreaTrend`, y 轴按数据范围); 右边一层看全, 没有折叠: 来源与时间, 标题 (链原文), 摘要, 要做与截止, 建议 (判词与理由), 金句与出处, 和主人的关系 (`why`, 只在这里), 推送方详情节点, 其余链接; 收藏 / 打开原文 / 少推这类 (噪音, 可写理由); "群里聊这条" (本群引用这一批推送, 且一批不止一条时第一行是 "> 这条标题" 的消息); 输入框发出的消息引用这一批推送, 一批多条时第一行自动带 "> 这条标题"。↑ ↓ 或 J / K 换上下条 (输入框里不算), 底部写下一条是什么。
- 信息流页底部: 一行群里最新一句 (点了切到聊天) + 常驻输入框 (@ 与 + 接入 Agent, 发出的进群聊)。
- 标记的入口: 卡片右键是同一份反馈菜单 (有用 / 噪音… / 收藏 / 用过了 / 标失效 / 打开原帖 / 复制链接); 详情里 收藏 与 少推这类 走同一条路。
- 安卓 (#874, `client/android/app/src/pages/.../ui/feed/FeedWallView.kt`): 同一套规则, 两列交错封面墙 (`LazyVerticalStaggeredGrid`, 卡是 kit `KitCoverCard` + `KitTrendCover` / `KitTextCover` / `KitCoverImage`, 对齐 HX-UI 同名件); 频道行 推荐 + 本群标签, 右边 收藏 / 看过; 点卡进整页详情 `FeedReader` (上下滑换条, 顶上封面大图, 下面是过渡层同一份正文与走势大图, 不折叠, 底部写下一条), 返回键回墙; 长按出反馈菜单; 群页头下 信息流 | 聊天 分段, 墙下是群最新一句 (点了切聊天) 与同一个输入框。旧的首屏分组页 (FeedPage) 已删。
- 标记是本人存服务端的反馈信号 (#678, `GET` / `POST /api/v1/feed/signals`): 收藏 / 用过 / 失效 三选一, 有用 / 噪音 (可带理由) 二选一, 关联错了 (`rel: "wrong"`, #732, 和有用 / 噪音互不影响), 打开过; 改了先显示再写, 失败退回并可重试, 成功可撤销; 本群 Agent 用 `hxaioa feedback --new` 读增量。以前只存本机的旧标记打开群时搬上服务端后删掉。
- 桥接云 Agent 的回复里整段或代码块是信息流 JSON 时拆成卡片 (#705 #708); 群资料里该 Agent 的管理弹层 "回复按信息流展示" 关掉 (`CtxGrant.feed = false`) 后按原文显示, 已拆的不动 (#710)。定时巡群 (含网关直送接入的, 如早报) 在它的设置页有同一个开关 (`ChatAgent.feed = false`, `PATCH /chats/{群}/agents/{key}`): 关掉后它推的 `feed` 不画成卡片, 正文换成推送的原文 (JSON 代码块), 在信息流群的写入检查之后做。

## 标签

每个信息流群有自己的标签表 (`ChatMeta.feedTags`, 版本 `feedRev`), 没设置时用默认四类。定义在 `protocol/src/v1/feed-tags.ts`。

- 标签: `{id, label, desc, color?}`; id 小写英文, label 8 字内, desc 是归类定义 (必填), color 取 orange/blue/green/red/purple/teal/pink/gray。顺序即优先级。
- 群主: 群设置 → 信息流标签 (增删改, 排序, 恢复默认); 接口 `PATCH /api/v1/chats/{c}` `{"feedTags":[...]}`, `null` 恢复默认。每次改 rev 加一。
- 专属指令列出全部标签和定义, 规定一条只打一个, 好几个都说得通时取靠前的; 标签表一变指令版本就变, Agent 会收到更新通知。
- 服务端拒收信息流群里未声明的 `kind` (400, 错误里列出可用标签)。
- Agent 追加: 先 `GET /api/v1/chat-agent/feed-tags` 拿 `{tags, rev}`, 再 `POST` 同路径 `{"rev":<rev>,"tag":{...}}`; rev 过期或重名返回 409。Agent 不能改名或删除。
- 客户端按群的标签表显示名称和颜色; 旧消息里表中没有的标签显示原 id, 中性色。类别筛选的计数按标签顺序。
- 测试: `tools/e2e-feed-tags.mjs`, `server/test/feed-tags.test.ts`。
