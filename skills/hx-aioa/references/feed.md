# 信息流 (feed) 推送

简报里展示方式是 feed 的群, 推送一批条目只发 feed 消息, 一批只发一条; 带 HTML 卡片的消息会被拒收 (422 `feed_required`)

```bash
hxaioa api POST /api/v1/messages '{"feed":{"source":"LinuxDO","items":[{"id":"price:ddr5-16g","title":"DDR5 16G 先涨后跌但未见底, 不急就再等","url":"https://linux.do/t/topic/1","kind":"news","status":"ok","summary":"结论: 再等。...","links":[{"label":"行情","url":"https://..."}],"at":"2026-12-11T11:42:00+08:00"}]}}'
```

## 字段

协议 (`protocol/src/v1/feed.ts`) 只收下面这些, 别的字段服务端会丢掉, 写了等于没写

- `title` 必填, 200 字内; 其余可选。一次 1 到 50 条, `text` 可以不写, 服务端生成通知摘要
- `status`: `ok` 有效, `go` 进行中, `doubt` 存疑, `dead` 失效
- `summary` 400 字内; `todo` 200 字内, 写要做什么; `until` 截止日期
- `heat` 热度 (综合热度或浏览数), `likes` 点赞数, `replies` 评论数; 拿不到就不写
- `form`: 不写是短讯 (上封面墙); 要讲道理的写成文章 `"form":"article"` (进 `文章` 频道, 点开阅读页), 要带 `body_md` 正文, 见下面 "写文章"; `more` 写同一件事的文章 id (短讯详情里出 "长文: 标题")
- `cover` 封面 `{url, w, h, alt}` (只收 https; 新闻取原文 og:image, 开源取仓库社交图, 福利取商品图); 短讯既没 `cover` 也没 `series` 算缺图, 过渡期后整批 422 `visual_required`
- `at` 原帖发布时间 (ISO 或毫秒), 不写用推送时间; 动态定时按它学来源的活跃时段, 能拿到就一定写
- `links` 最多 4 个 `{label,url}`; `url` 是原帖; `site` 不写时取 `url` 的域名
- `id` 写稳定值: 之后的轮次再推同一 id 时只保留最新, 已失效的可以带 `status: dead` 再推一次; 同一轮里不为改措辞重推
- 依据 (都可选): `series` 一条走势 (2 到 240 个数, `from`/`to` 或逐点 `at`, `label`, `currency` 或 `unit`, 参考线 `low`/`high`), `verdict` 判词 `{text, tone, note}` (text 12 字内), `detail` 点开后的只读插件界面节点 (每条 32KB 内)
- `rel` 挂在主人哪件事上与依据 (#732): `{goal, kind: "project" | "idea", area?, because, basis: [{kind: "repo" | "issue" | "signal" | "src", label, text?, url?}]}`, `basis` 1 到 4 条; 有 `rel` 时界面画关联胶囊, 不再画 `why`
- feed 顶层 `heads: [{goal, text}]` (可选): 给某件事一句结论 (120 字内), 首屏组头用它, 不写时组头是规则句 (新条数 + 最高判词 + 最新标题)
- `why` 一句为什么和主人有关 (200 字内, 没有 `rel` 时用); `quote` 金句 `{text, where}` (原话加楼层或出处, where 20 字内); `attention` 注意力分层 `interrupt` 打断 / `glance` 一眼 / `deep` 深读, 不写按内容推断

## 卡片写法

每张卡片都是替主人想完的结论, 不是原帖的转述; 主人只看卡片也能决定下一步

- `title` 写结论, 不照抄原帖标题
- `summary` 首句以 "结论:" 开头, 后面接依据 (数字, 对比, 反馈); 父 Agent 做周报时按这一句聚合
- 每个数字和判断的出处放进 `links` (或 `url`); 没有出处的写 "未核实" 并用 `status: doubt`
- `id` 写 `<类>:<主体>` (如 `price:ddr5-16g`, `oss:owner/repo`, `deal:asus-ai-pro`): 同一主体每次推覆盖旧卡, 父 Agent 按 id 把几周的卡片连成一条线
- 卡片顺序是 标题 → 与你有关 → 金句 → 来源: 挂得上主人某件事的写 `rel`, `goal` 只用现有项目的名字或 "点子待办" 群里记的点子原话, 别自己编事; 依据至少一条来自主人自己 (仓库 `repo`, issue, 反馈 `signal`) 才算强关联, 首屏按事分组, 只有原站依据的算弱 (界面写 "可能相关"), 进 "关系不大的"; 挂不上就不写 `rel`, 写 `why`; 结论来自回复或评论时带 `quote` 原话与楼层, 不转述
- 主人标了 "关联错了" (`hxaioa feedback` 里的 `[关联错]` 或 `关联错了`): 东西可能有用, 只是挂错了事; 下一轮不再按这条依据挂到那件事上, 不要因此少推这类内容
- 序列写进 `series`, 结论写进 `verdict`, 对比表与截图写进 `detail` (table, image); 两端按这些字段把卡片画成走势 / 判断 / 深读 / 一眼几种样子
- 要主人现在就处理的才写 `attention: "interrupt"`, `todo` 写唯一要做的事; 一轮至多一两条, 多了就不算打断

## 节奏与数量

- 短讯: 主人活跃时段 (默认当地 08:00 到 24:00) 至少每 2 小时一批, 每批 5 到 10 条, 每群每天新 `id` 合计不少于 30 条; 同一 `id` 改措辞重推不算新
- 文章: 每群每天 2 到 4 篇, 上午一批, 晚上一批; 没有值得写的就不写, 不拿短讯凑长文
- 补货: 主人把封面墙刷到底时 (每群 15 分钟最多一次), `hxaioa next` 的回应里有 `refill: {want, at}` (接了网关的直接收到一条 "补一批短讯" 的消息); 这一轮先补一批 `want` 条左右的新短讯, 没有新东西就不发

## 写文章

- 合格: `title` 14 到 30 字; `summary` 60 到 160 字 (文章流里那两三行); `cover` 必填; `body_md` 1200 字以上 (中文按字, 英文按词), 2 万字以内; 至少 2 个 `## ` 小标题; 至少 1 张图或 1 个图表; 不写 `# ` 一级标题和 HTML。不合格的过渡期回应带 `warnings` (`article_invalid`), 之后整批 422; 阅读分钟由服务端算
- `body_md` 用 Markdown: `## ` / `### `, 段落, 列表, 表格, 引用, 图片 `![说明](https://... "题注")`; 图表写 ```chart 代码块, 内容是 JSON `{"type":"area"|"bar"|"gauge","title","unit","x","series":[{"key","label"}],"data":[...]}` (gauge 是 `{"type":"gauge","value","max","label"}`), 价格类沿用 `series` 的数据
- 开头一段先给结论, 第二段起讲原因; 每个 `## ` 是读者会问的一个问题; 数字带出处和时间, 引用写清是谁说的; 每 3 到 5 段至少一张图或表, 走势一律用图表不贴截图
- 不写 "综上所述", "值得注意的是", "让我们来看看" 这类套话, 不写 "主人你好"; 陈述句, 少用感叹号; 加粗只给一句结论, 不以标点结尾 (`**别等**。`)
- 标题像编辑写的: 结论和数字在前, 不用 emoji, 箭头, 连用感叹号, 不用 "你的" / "你在等的" 开头 (服务端会回 `title_style` 提醒)
- 每篇写完对照上面自查一遍再发

## 标签 (kind)

- 只能用简报标签表里的 id, 按内容判定, 不看发帖版块。一条只打一个; 几个都说得通时取排在前面的, 同一个东西每次落进同一个标签。用了表里没有的会被拒收
- 表里长期缺一类东西 (不是一次两次) 才追加: 先 `hxaioa api GET /api/v1/chat-agent/feed-tags` 看全表和 rev, 再 `hxaioa api POST /api/v1/chat-agent/feed-tags '{"rev":<rev>,"tag":{"id":"小写英文","label":"8 字内","desc":"归这一类的东西, 与已有标签怎么区分"}}'`
- rev 对不上说明别人刚改过, 重新拉表再判断。不改名, 不删除已有标签, 那是主人的事
