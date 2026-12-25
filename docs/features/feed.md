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
| `items[].cover` | 封面 `{url, w?, h?, alt?}`, 只收 https (#874) |
| `items[].form` | `brief` 短讯 (默认) / `article` 文章, 见下方 "文章" (#896) |
| `items[].body_md` | 文章正文 Markdown, 只在 `form: article` 收, 2 万字内 (#896) |
| `items[].reading_minutes` | 读完要几分钟, 服务端按正文算好写回, 推送方写了不算 (#896) |
| `items[].more` | 短讯指向同一件事的文章 id, 详情里出一行 "长文: 标题" (#896) |
| `heads[]` | 顶层, 父 Agent 给某件事一句结论 `{goal, text}` (120 字内, 最多 20 条), 首屏组头用它 (#732) |

定义与校验在 `protocol/src/v1/feed.ts` (`parseFeed`, `feedText`)。没写 `text` / `title` 时服务端用 `feedText` 生成通知摘要, 一批只响一次。信息流群 (`view: feed`) 里 Agent 发带 `html` 的消息会被拒收 (422 `feed_required`, 错误里给出 feed 写法和本群标签, `server/src/feed-guard.ts`); 主人和普通文字不受影响。旧的 HTML 推送在 App 里按摘要 "【类别】a；b" 拆成条目, 点开看原卡片 (`ui/feed/FeedLegacy.kt`)。

## 展示

- 普通群: 每批是一张卡片气泡 (`ui/feed/FeedCard.kt`)。
- 群设置打开 "信息流展示" (`ChatMeta.view = "feed"`, 仅群主, 邮件群和备忘不可切换): 群打开后是封面墙 (#874, 设计 #853), 页头 群名 + `信息流 | 聊天` 分段 (Web 记在 `?fv=chat`, 聊天就是普通会话视图, 页头同一个分段切回) + 群资料。同 id 的条目只保留最新一次; 群里人发的话 (有发送账号或引用了别的消息) 不上墙。
- 页头下一行频道: 推荐 (全部) + 本群出现过的标签 (顺序跟标签表), 右侧 收藏 / 看过 (Web 记在 `?fch=` `?fsel=`, 切点 `ui.feed.filter`)。墙上排序是切点 `ui.feed.rank` (core: 推送时间新到旧; 标了噪音的不上墙, 失效的淡显)。
- 墙 (#853 重做: Web 对齐网格, 卡宽 240 起自动排列, 最宽 1280 居中, 每张卡同一个 16:10 封面, 行与行对齐, 刷到底自动续; 安卓两列交错, 见下): 每张卡 (切点 `ui.feed.card`, HX-UI `CoverCard`) 只有三层: 封面, 最多两行标题, 灰色一行 "来源 · 时间 · 一个数字" (热度 > 点赞 > 评论, 都没有不写)。封面按 图 (`cover`, 裁切铺满) > 走势 (`series`, `TrendCover`: 现价大字 + 标签与站点 + 无轴面积图) > 大字 (`TextCover`) 选; 大字封面写这条的重点, 不重复标题 (判词与理由 > 要做 > 摘要第一句 > 标题, `feedPoint`); 图加载失败换大字。卡上不放类别标签, 状态, 判词, 关联胶囊, 按钮, 小圆点与色条。
- 版本更新不进信息流 (#853, 切点 `feed.item.admit`, 协议 `feedIsRelease`): 链到发版页 / 更新日志, 或标题是 "版本号 + 发布 / 更新" 的条目不上墙; 带正文的文章不算。推送提示词也写明不推。
- 指令更新不进信息流 (#1333, 议题 #18843, 切点 `feed.item.admit`, 协议 `feedIsNotice` / 安卓 `FeedStream.isNotice`): 服务端以 "指令更新" 身份 (来源 id `system:guide`) 发的 专属指令已更新 / 已更新到专属指令 / 大版本提醒 按来源整条不上墙; 指令版本是哈希, 标题猜不出, 所以不靠 `feedIsRelease`。按消息过滤, 群里已存的也不再出现; 聊天视图照常显示。
- 重复 (#853): 同 `id` 只留最新一次, 换了 id 的同站同标题也算一条。走势把同一条目历次推送的点按时刻接成一条 (`feedMergeSeries`, 同一天留最新, 最多 240 点), 推送方每次只给两个点也能看到长走势; 推送提示词要求价格类 `series` 覆盖近 180 天。
- 阅读层 (#853, 切点 `ui.feed.detail`, 手势 `ui.feed.swipe`): 点卡从左侧滑出盖住信息流 (页内一层, 不是弹窗), 地址记在 `#/chat/<群>/<条目 id>` (`ui.feed.expand`)。往右滑缩回去 (触屏跟手, 触控板双指横滑, ← 或 Esc, 左上 "信息流"), 往左滑下一篇从右边进来 (→ 或 J, 右上 "下一篇"), K 回上一篇, 上下滚照常读; 最后一篇左滑回弹。判定 `core/feed-swipe.ts` (滑过宽度 22% 或快速一甩; 纵向为主不算)。一列排: 来源与时间, 大标题 (链原文), 视觉主体 (图, 或走势: 现价, 最低 · 最高 · 比起点, `AreaTrend`, 跨一个月以上时可切 近 30 天 / 近半年 (默认) / 全部), 摘要, 要做与截止, 建议 (判词与理由), 金句与出处, 和主人的关系 (`why`), 推送方详情节点, 其余链接; 收藏 / 打开原文 / 少推这类; "群里聊这条" (本群引用这一批推送, 且一批不止一条时第一行是 "> 这条标题" 的消息); 底部输入框发出的消息引用这一批推送, 一批多条时第一行自动带 "> 这条标题"。
- 信息流页底部: 一行群里最新一句 (点了切到聊天) + 常驻输入框 (@ 与 + 接入 Agent, 发出的进群聊)。
- 标记的入口: 卡片右键是同一份反馈菜单 (有用 / 噪音… / 收藏 / 用过了 / 标失效 / 打开原帖 / 复制链接); 详情里 收藏 与 少推这类 走同一条路。
- 安卓 (#853 重做, 原 #874 两列封面墙; `client/android/app/src/pages/.../ui/feed/FeedWallView.kt`): 主人原话 "消息乱七八糟的, 能不能对齐一下, 做得简洁有重点", 改成单列对齐的行, 行间分隔线: 短讯一行 (`FeedRowView.kt`) 只有 来源 · 时间, 两行标题, 一句重点 (判词带语气色 + 理由, 没判词一行摘要), 有走势时一条走势条 (现价, 比起点涨跌, 跨度如 "近 6 个月", 迷你走势按住读数), 有封面图时右侧一张固定小图; 文章一行同文章频道。频道行 推荐 + 本群标签 + 文章, 右边 收藏 / 看过。点一行进阅读页 `FeedReader` (`FeedReaderView.kt`): 从左侧滑入, 往右滑跟手收回列表, 往左滑跟手换下一条 (主人原话 "如果用户往右滑, 就把它缩回去; 如果往左滑, 就展示下一篇文章"), 竖滑读正文, 底部写下一条; 返回键回列表; 长按出反馈菜单; 群页头下 信息流 | 聊天 分段, 列表下是群最新一句与同一个输入框。成流前 (`proto/FeedStream.kt`): 版本更新短讯 (标题带版本号又说发布 / 更新, 或 "已更新到 x") 不进流, 同 id 或同标题只留最新, 同 id 历次推送的 `series` 按时刻并成一条长走势。
- 标记是本人存服务端的反馈信号 (#678, `GET` / `POST /api/v1/feed/signals`; #1441 起不写 Hub 库, 经切点 `store.vps.call` 存主人 VPS 上 hxoad 的 pstore 命名空间 `aioa.feed_signal`, VPS 不可用时回 503 `vps_store`, 见 `server/src/feed-store.ts`): 收藏 / 用过 / 失效 三选一, 有用 / 噪音 (可带理由) 二选一, 关联错了 (`rel: "wrong"`, #732, 和有用 / 噪音互不影响), 打开过; 改了先显示再写, 失败退回并可重试, 成功可撤销; 本群 Agent 用 `hxaioa feedback --new` 读增量。以前只存本机的旧标记打开群时搬上服务端后删掉。
- 桥接云 Agent 的回复里整段或代码块是信息流 JSON 时拆成卡片 (#705 #708); 群资料里该 Agent 的管理弹层 "回复按信息流展示" 关掉 (`CtxGrant.feed = false`) 后按原文显示, 已拆的不动 (#710)。定时巡群 (含网关直送接入的, 如早报) 在它的设置页有同一个开关 (`ChatAgent.feed = false`, `PATCH /chats/{群}/agents/{key}`): 关掉后它推的 `feed` 不画成卡片, 正文换成推送的原文 (JSON 代码块), 在信息流群的写入检查之后做。

## 文章

小黑盒 / 知乎式的长文 (#896, 设计 #853): 推送 Agent 写完整的图文文章, 和封面墙并存, 按每条的 `form` 自动分流, 不做全局开关。

- 推荐与标签频道: 文章和短讯混排在墙上, 文章卡封面角一行纯文字 "文章 · N 分钟", 点开进阅读页; 短讯照旧进详情。
- 频道行最后一个 `文章`: 单列文章流 (Web 正文栏 600px; 切点 `ui.feed.article.row`, HX-UI `ArticleRow`): 作者行 (推送 Agent 头像与来源名, "整理自 站点 · 时间"), 两行标题, 三行摘要, 右侧封面单图, 正文有三张以上图时改为下方三图 (`ImageGrid`); 计数行 `StatActions` 赞同 / 群里 N 条 / 收藏, 右侧 "N 分钟读完"。条目之间只用分隔线, 不套卡片。标了噪音的不出现。
- 阅读页 (切点 `ui.feed.reader`, HX-UI `ArticleReader`): 地址 `#/chat/<群>/article/<条目 id>`, 刷新, 前进后退, 发链接都回到同一篇。正文栏 680px, 左目录 `Toc` 只列 H2 并跟随高亮 (窄屏进抽屉), 页头底边 `ReadingProgress`, 右侧竖排 赞同 / 群里 / 收藏; 正文 `Markdown size="article"` (中文加粗开), ` ```chart ` 围栏画成 `AreaTrend` / `BarCompare` / `Gauge`。文末: 赞同, 收藏, 打开原文, 少推这类; "群里聊这条" (本群引用这篇的消息) 与带引用的输入框 (同短讯详情: 发出的消息引用这一批推送, 一批多条时第一行自动带 "> 这篇标题"); `NextUp` 接着读下一篇, 滚到底继续往下拉直接进入。
- 赞同: 就是反馈标记 "有用" (告诉推送 Agent 这篇有用), 只显示自己按没按过, 不显示全群计数 (反馈是每人各存, 群计数要新的聚合接口, 未做)。群里 N 条 = 本群引用这篇的消息条数。
- 刷到底补货 (`POST /api/v1/feed/refill {channel}`, 切点 `feed.refill.deliver`): 推荐或标签频道滑到墙底且没有更早的了, 客户端发一次 (本机也按群 15 分钟只发一次, 失败不提示, 界面不写 "到底了")。只有群成员能发 (Agent 密钥 403, 非信息流群 400); 服务端按群 15 分钟最多收一次, 重复回 429 `refill_too_soon`, 只记在内存不落库。收下后叫本群的定时巡群 Agent 补 10 条左右短讯: 接了网关的当场送进它的任务对话 (`agent.trigger.deliver`), 其余在下一轮 `next` 回应的 `refill` 里看到。`文章` 频道到底只接着出更早的, 不催 Agent 赶稿。
- 校验 (`server/src/feed-guard.ts`, 切点 `feed.guard.article`, 规则在协议 `feedArticleIssues`): 标题 14 到 30 字, 摘要 60 到 160 字, 必须有封面, 正文 1200 字以上 (中文按字, 英文按词, 不算代码与图表围栏), 至少 2 个 H2, 至少 1 张图或 1 个 chart 围栏, 图片只收 https, 不收 H1 与 HTML, chart 围栏 JSON 要能解析 (type 取 area / bar / gauge)。2026-12-29 00:00 (UTC+8) 前不合格的照收, 回应带 `warnings: [{code: "article_invalid"}]`, 之后整批 422 `article_invalid`, 正文逐篇逐条写原因。标题文案 (emoji, 箭头, 连用感叹号, "你的" / "你在等的" 开头) 只警告 `title_style`, 不拒收。
- 供给要求写在推送格式提示词 (`server/src/prompts/feed-format.md` "写文章") 与 `skills/hx-aioa/references/feed.md` `schedule.md`: 短讯活跃时段 (默认当地 08:00 到 24:00) 每 2 小时一批 5 到 10 条, 每群每天新条目不少于 30 条; 文章每群每天 2 到 4 篇, 每篇 1200 字以上, 有图或图表, 没有值得写的就不写; 先结论, H2 是读者会问的问题, 数字带出处, 不写套话。
- 安卓同一套规则, 画法见 `client/android/AGENTS.md` 信息流条目。
- 样例 `protocol/fixtures/feed/articles.json`; 测试 `server/test/feed-article.test.ts`; 截图 Web `/?mock=feed&fch=文章` (文章流), `#/chat/fd-wall/article/<id>` (阅读页)。

## 标签

每个信息流群有自己的标签表 (`ChatMeta.feedTags`, 版本 `feedRev`), 没设置时用默认四类。定义在 `protocol/src/v1/feed-tags.ts`。

- 标签: `{id, label, desc, color?}`; id 小写英文, label 8 字内, desc 是归类定义 (必填), color 取 orange/blue/green/red/purple/teal/pink/gray。顺序即优先级。
- 群主: 群设置 → 信息流标签 (增删改, 排序, 恢复默认); 接口 `PATCH /api/v1/chats/{c}` `{"feedTags":[...]}`, `null` 恢复默认。每次改 rev 加一。
- 专属指令列出全部标签和定义, 规定一条只打一个, 好几个都说得通时取靠前的; 标签表一变指令版本就变, Agent 会收到更新通知。
- 服务端拒收信息流群里未声明的 `kind` (400, 错误里列出可用标签)。
- Agent 追加: 先 `GET /api/v1/chat-agent/feed-tags` 拿 `{tags, rev}`, 再 `POST` 同路径 `{"rev":<rev>,"tag":{...}}`; rev 过期或重名返回 409。Agent 不能改名或删除。
- 客户端按群的标签表显示名称和颜色; 旧消息里表中没有的标签显示原 id, 中性色。类别筛选的计数按标签顺序。
- 测试: `tools/e2e-feed-tags.mjs`, `server/test/feed-tags.test.ts`。
