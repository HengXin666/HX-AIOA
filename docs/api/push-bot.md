# 群推送机器人 (#718)

群里建一个推送机器人, 拿一把只能往本群发消息的令牌; 脚本, 定时任务, GitHub Actions 用一条普通 HTTP POST 以机器人的名字在群里说一句话。不用 Agent 接入, 不装 hxaioa, 不占群 Agent 名额。

入口: Web 会话输入卡的 + → 接入 Agent → 推送机器人。

## 身份与令牌

- 一个机器人 = 一条 `pushbot` 来源 (名字, 绑定的群) + 一把 `hxk_` 令牌: scope 只有 `messages:send`, 白名单只有这个群, 每分钟最多 20 条。服务端只存令牌哈希。
- 令牌只在新建与轮换的回应里出现一次; 列表只给前缀。
- 轮换: 旧令牌立即失效, 回新令牌。吊销: 来源与令牌一起删, 群里已发的消息保留。

## 群主管理 (主人令牌, 只限看得见的群)

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/v1/chats/{channel}/bots` | 本群的机器人 `{ bots: PushBot[] }` |
| POST | `/api/v1/chats/{channel}/bots` | 新建, 请求体 `{ name }` (1 到 24 字, 本群不重名, 重名 409); 回 `{ bot, token }` |
| POST | `/api/v1/chats/{channel}/bots/{bot}/rotate` | 轮换令牌; 回 `{ bot, token }` |
| DELETE | `/api/v1/chats/{channel}/bots/{bot}` | 吊销 |

单聊与自己的通知群不能建; 每群最多 10 个。

## 发消息

```
POST /api/v1/bots/{bot}/send
Authorization: Bearer <令牌>      (或 ?token=<令牌>)
Content-Type: application/json

{ "text": "构建失败", "title": "HX-Workflows", "level": "critical", "link": { "url": "https://github.com/...", "label": "看日志" } }
```

- `text` 或 `markdown` 必有其一 (8000 字内); `title` 可选。
- `level`: `info` (默认) / `warning` / `critical`; 分别对应级别 info / warning / critical 与提醒优先级 值得看 / 正在发生 / 需要我。
- `link.url` 只收 http(s), 成为消息的点开地址。
- 成功回 `{ id, seq }`。
- 错误: 401 令牌无效 (含已轮换, 已吊销); 403 令牌不是这个机器人的, 或主人令牌冒充; 404 机器人不存在或群已删; 400 请求体不合格; 429 超过每分钟限速, 带 `Retry-After` (秒)。
- 这把令牌调别的接口: 读接口 403, 往别的群发 403。

GitHub Actions:

```yaml
- name: 推到 AIOA 群
  if: failure()
  run: |
    curl -fsS -X POST https://<你的 AIOA>/api/v1/bots/<bot>/send \
      -H "Authorization: Bearer ${{ secrets.AIOA_BOT_TOKEN }}" \
      -H "Content-Type: application/json" \
      -d '{"title":"${{ github.workflow }}","text":"失败","level":"critical"}'
```

## 切点

- `bot.send` (协议 `AOP_POINTS`, 服务端 `server/src/push-bot/points.ts`): 入参 `{ bot, chat, payload }`, 结果 `{ id, seq? }`; `core:` 把正文转成群消息走默认推送路由。插件可改正文, 改路由或短路。

## 第一片之后

安卓入口, 改名换头像, 群里 "机器人" 标记与级别色 (`bot.render`), markdown 渲染, `dedupeKey` 覆盖, 限流记录展示, `hxaioa bot send` 都在 #718 后续切片。
