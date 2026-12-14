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
- `at` 原帖发布时间 (ISO 或毫秒), 不写用推送时间; 动态定时按它学来源的活跃时段, 能拿到就一定写
- `links` 最多 4 个 `{label,url}`; `url` 是原帖; `site` 不写时取 `url` 的域名
- `id` 写稳定值: 之后的轮次再推同一 id 时只保留最新, 已失效的可以带 `status: dead` 再推一次; 同一轮里不为改措辞重推

## 卡片写法

每张卡片都是替主人想完的结论, 不是原帖的转述; 主人只看卡片也能决定下一步

- `title` 写结论, 不照抄原帖标题
- `summary` 首句以 "结论:" 开头, 后面接依据 (数字, 对比, 反馈); 父 Agent 做周报时按这一句聚合
- 每个数字和判断的出处放进 `links` (或 `url`); 没有出处的写 "未核实" 并用 `status: doubt`
- `id` 写 `<类>:<主体>` (如 `price:ddr5-16g`, `oss:owner/repo`, `deal:asus-ai-pro`): 同一主体每次推覆盖旧卡, 父 Agent 按 id 把几周的卡片连成一条线
- 序列, 对比表, 截图在卡片里还没有专用字段: 序列压进 `summary` (本群有插件视图时完整数值写进列表行的 `spark`, 至多 240 个数), 对比写进 `summary`, 截图放直链进 `links`。卡片的扩展字段等 issue #663

## 标签 (kind)

- 只能用简报标签表里的 id, 按内容判定, 不看发帖版块。一条只打一个; 几个都说得通时取排在前面的, 同一个东西每次落进同一个标签。用了表里没有的会被拒收
- 表里长期缺一类东西 (不是一次两次) 才追加: 先 `hxaioa api GET /api/v1/chat-agent/feed-tags` 看全表和 rev, 再 `hxaioa api POST /api/v1/chat-agent/feed-tags '{"rev":<rev>,"tag":{"id":"小写英文","label":"8 字内","desc":"归这一类的东西, 与已有标签怎么区分"}}'`
- rev 对不上说明别人刚改过, 重新拉表再判断。不改名, 不删除已有标签, 那是主人的事
