# 群聊接口 (v1)

群 = 事件的 `channel`。客户端把同一 channel 的消息显示为一个群。群挂在 工作区 → 项目 → 域 下 (#259), 见下面的 "群的位置" 与 [projects.md](projects.md)。

## 群的位置 (#259)

- 位置存服务端表 `chat_place (channel PK, project, domain, ord)`: 一个群只在一处, `domain` 为空表示平铺在项目下, 没有行就是 "未归类"。域必须属于同一个项目。
- `PUT /api/v1/chats/{channel}/place` `{ project | null, domain?, ord? }` 放置, 移动或移出; `POST /api/v1/chats` 可带 `project` / `domain` 直接建在项目里。权限与校验见 [projects.md](projects.md) 5.4, 位置变化随 `projects` 帧下发。
- 单聊 `dm:*` 不进 `chat_place`, 一律显示在内置 "私聊" 项目 (`j:dm`) 里; 单聊与账号自己的通知群 (`self:*`) 设位置返回 400。
- 能看到项目的人就能读写其下所有群 (含以后新加的), 不用逐群拉人: 读消息不必先加入; 在看得到但没加入的项目里发言, 服务端先把发言人加为项目成员 (`project_member`, 角色 `member`) 再收消息, 之后他收这个项目的推送与未读。
- 群成员 = `room_member` 里的人 ∪ 群所在项目的成员; 群内角色取两者较高者; 母号不算进合并结果。成员列表, 人数, 推送扇出, presence 都按这个合并结果。未加入的人 `GET /chats` 里没有这些群, 群名与头像从 `projects` 帧取。
- 只经项目进群的人没有 `room_member` 行, 他的置顶存 `chat_pref`, 已读照旧在已读表。

## 提醒 (#259)

默认只提醒这几种消息, 其余只计未读:

1. 自己创建的 Agent 机器人发的消息 (只有母号能接入 Agent, 所以 Agent 的消息都算母号自己的)。
2. 别人 @ 我的消息 (`mentions` 含我的 uid 或 `all`)。
3. 单聊里对方发的每条消息。

- 引用即 @: 引用一条消息时, 输入框自动带上 @ 被引用的人 (可删), 发出后就是普通 @, 判定只看 `mentions`, 回复不单开规则。引用自己的消息不带。
- 可设三层: 群 (`notify_pref` 的 target 为 channel), 域 (target 为 `d:<域 id>`, 作用于域下所有群), 全局 (个人设置 `notifyAll`, 布尔, "所有消息都提醒")。群和域的 mode 为 `mute` (免打扰), `all` (全部提醒), `default` (默认那几种)。
- 优先级 群 > 域 > 全局: 生效的 mode = 群 ?? 域 ?? (`notifyAll` ? `all` : `default`)。显式设成 `default` 的群或域也盖住上一级; 没设 (或用 `null` 清掉) 才跟上一级。
- `mute`: 人, Agent 与外接机器人说的话一律不提醒, @ 我, @全体与自己 Agent 的消息也不提醒; 单聊同样 (主人 2026-12-20: "@ 都不通知", #843)。想被 @ 提醒用 `default`。推送源的定时提醒照下面 `pushNotifies` 仍响。`all`: 群里每条都提醒。自己发的永远不提醒。
- 设置接口 `PUT /api/v1/me/notify` `{ target, mode | null }`, 只有群成员 (域为项目成员) 能设, 见 [projects.md](projects.md) 5.6。
- 群资料带 `notify` (我对本群的 mode, 没设不写)。`GET /chats` 的 ETag 含本人的提醒设置。
- 判定在服务端只有一处 (`server/src/projects/push.ts`), 用协议导出的纯函数 `notifyOf` / `pushNotifies` / `effectiveNotify`; 人, Agent 与外接机器人 (来源类型 `ctx`) 在群里发的消息按 `notifyOf`, 外接机器人不算 "自己的 Agent", @ 我才按默认提醒。推送源 (告警, 数据, 邮件, 含旧架构按来源名成群的那些) 的消息按 `pushNotifies` (#573): 推送源不会 @ 人, `priority: need_me` 就是它的 "@我"; `all` 都提醒, `default` 只提醒 `need_me` 与定时提醒 (`data.remind`), `mute` 只提醒定时提醒; 没有群的 (指标) 照规则路由。只有群成员收推送: 母号看得到全部群, 但群在项目里时要是项目成员才推; 系统管理员与工作区管理员不是成员时不收推送。
- 送达: 长连接照旧把群消息发给所有在线成员, 客户端用同样的 `notifyOf` (聊天) / `pushNotifies` (推送源) 决定是否响铃, 列表的未读与提醒角标也按它们由客户端在本地已收消息上算 (安卓本机库没存优先级, 系统消息按推送源的普通消息算, need_me 可能少算), 服务端不维护计数。离线推送 (#532): 厂商通道 (小米推送, WxPusher) 与推送插件 (`core.push.transport`) 只到母号的设备, 等安卓 ack 超时后按母号的提醒设置与 `notifyAll` 判定; 子号在浏览器订阅了 Web Push 的, 按自己的提醒设置 (群, 域; 全局一层对子号未开放, 按关着算) 立刻收 Web Push, 只发他自己的订阅, 开着页面的设备跳过, 同群的旧通知被新的替换。收件人由 `memberRecipients` 算, 送达都经切点 `push.deliver` (入参 `uid` 为收件人)。
- `notifyAll` 存在设置里, 而 `/api/v1/settings` 目前只有母号能读写, 所以全局一层现在只对母号生效。

## 群资料

- `GET /api/v1/chats` → `{ chats: [ChatMeta] }`, 带 `ETag`, 没变时 304。带 `events:read` 的 key 只看到白名单内的群, 且不含 `agents`。ETag 由群资料版本号 (任何一行群资料写入 +1, 存在行里) 与本人已读, 提醒设置算出, 304 时不读全表; Agent 活跃时间不进 ETag (靠 `agent_active` 帧更新)。别人之间的单聊不出现在主人的列表里。
- 未读基线 (#529): 人 (主人与子号, 不含 key) 调 `GET /chats` 时返回 `{ chats, head }`, 每群按本人算 `unread` (已读之后群流里别人发的未撤回消息条数, 最多数到 1000, 0 不写), `mention` (这些未读里有 @我 或 @所有人时为 `true`), `unreadAt` (第一条未读的 seq, 只在不到 1000 条时带); `head` 是算的那一刻的最新 seq。ETag 另加 `head`, 有新消息才重算, 没变照旧 304。已读到最新的群不查; 其余第一次每群一次查询, 从新往旧最多读 1000 行, 之后按 (人, 群) 记在 Hub 实例内存并存一份到边缘缓存 (Cache API, 不落库; 冷唤醒接上), 已读没变时只数新来的 (撤回或换号覆盖了已数过的消息, 或记了 6 小时以上, 整群重数)。端上以它为基线, 只把 `seq > head` 的 `ev` 帧按协议规则加上去, 已读前进 (本机或 `chat_read`) 后按本地重算。`chat_sync` 不带这三项 (补未读要读存储, 会让帧晚发打乱名单增量的先后, 且每次群资料变动都多一轮行读); 端上收到 `chat_sync` 时沿用已有基线。
- `PATCH /api/v1/chats/{channel}` (母号) `{ title, avatar, notice, pinned, read, digest }`; 群不存在时即新建。值为 `null` / 空串 / `false` 表示清除。`notice` 为群公告, 最多 500 字 (群主与管理员可改)。返回 `{ chat }` (本人视图)。提醒改用 `PUT /me/notify`, 见上面的 "提醒"。
- 已读 (#129): `read` 只前进, 存在每人每群一行的已读表里, 不改群资料也不改 `updated`, 不触发 `chat_sync`; 只给本人的设备推 `{ t: "chat_read", channel, read }`。主人与子号都一样, 旧数据 (群资料里的 `read`, 成员表里的 `read`) 读取时取较大者。`digest` 为 `daily` / `weekly`, 标记日报 / 周报群。`hideListening` / `hideTyping` 为 true 时不再推 "正在监听" / "正在输入" (群主, 多人群管理员可改), 见 [stream.md](stream.md) 的 `presence`。
- `DELETE /api/v1/chats/{channel}` (母号) 删除群: 消息, 文件, 接入的 Agent (key 作废), 插件安装与工作台, 待办, 多人群成员与邀请, 群位置, 成员的提醒设置全删, 返回 `{ deleted, cleared }`。群在项目里时, 看得到该项目的在线的人收到该项目的 `projects` 增量 (少了这个群)。群资料只留墓碑 `{ channel, cleared, deleted: <时间> }`, 各端据此删本地记录并隐藏; 之后再有消息进来群会重新出现, 再 `PATCH` 同名群即复活为新群。
- 定时巡群的云 Agent (与其它 Agent 来源) 经 `POST /api/v1/messages` 发的消息带 `hop` (机器人接力深度, #330): 引用的与 `covers` 里处理掉的消息取最深的 + 1, 人发的算 0; 机器人规则见 [ctx.md](ctx.md) 第 5 节。
- `POST /api/v1/chats/{channel}/typing` (群密钥) 报 "正在输入"; 人走长连接的 `typing` 帧。`GET /api/v1/chat-agent/me` (群密钥) 返回 `{ me: { keyId, name, channel, sourceId, reads } }`。命令行见 [cli.md](../client/cli.md)。
- 群资料变化后推 `{ t: "chat_sync", topic: "chats", channel, chat }`, `chat` 是收帧人视图下的整份资料 (主人含 Agent, 子号是成员视图), 客户端直接替换, 不必重拉 `/chats` (不带未读基线, 端上沿用 `GET /chats` 给的, 见上)。只发给该群成员与主人; 只改了主人私有字段 (置顶, 免打扰, 日报, Agent) 时只发主人; 子号改自己的置顶 / 免打扰只发他自己。被移出群或群被删时, 相关的人收到不带 `chat` 的帧, 应重拉列表。
- Agent 活跃 (#129): 内存记录, 同一个 Agent 每 2 分钟最多推一帧 `{ t: "agent_active", channel, keyId, active }` 给主人; 库里的值比现在早 30 分钟以上才写一次, 每 30 分钟的 cron 再把内存里较新的落库。`GET /chats` 里主人视图的 `agents[].active` 已合并内存值。

## 单聊 (#133)

- `POST /api/v1/dms` `{ peer: "<账号 id>" }` (主人或子号) → `{ chat }`。群名为 `dm:<字典序小的 uid>:<大的 uid>` (主人用自己的账号 id), 已有就直接返回, 不重复写。`peer` 必须是已存在且启用的账号, 不能是自己 (400)。
- 单聊里两人都是普通成员: `ChatMeta.kind = "dm"`, `peer` 为对方 uid (按看的人算), `role` 为 `member`, `members` 为 2; 没起名时 `title` 用对方昵称。
- 单聊不能接 Agent, 邀请, 加人, 设管理员, 踢人, 也不能改标题 / 头像 / 公告 / 提示开关, 一律 400 `单聊不能...`; 置顶, 免打扰, 已读照常。
- 主人不是一方的单聊: 主人的群列表, `chat_sync` 与消息推送里都没有。

## 读群消息

`GET /api/v1/chats/{channel}/messages?since=&limit=` → `{ messages: [Envelope], head }`: `limit` 默认 100, 最多 500; 增量按游标 `evCursor` (原地落定过的按 `rev`, #1463), `head` 是这页最后一条的游标。带 `before=<seq>` 时向前翻页 (`head` 为库头, `stream=1` 只取群流, `unreadAfter` 另回 `unreadBefore`, 见 [v1.md](v1.md) 4.3)。谁能读: 母号 (主人可见的群), 群成员或看得到群所在项目的子号, 或 scope 含 `events:read` 且白名单匹配该群的 key; 否则 403。

## 清空聊天记录

`DELETE /api/v1/chats/{channel}/messages?before=` (母号) → `{ deleted, cleared }`。删掉该群 seq < before 的消息 (不填为全部), 群键规则同客户端: 有 channel 用 channel, 本机发的归 `备忘`, 否则按来源名。群资料记下 `cleared` (只前进) 并广播 `chat_sync`, 各端删掉本地 seq <= cleared 的消息。清空只删消息, 群资料, 成员, Agent 都保留, 群仍在列表里。被清空的消息如果收藏过, 收藏变成 `gone` (只剩摘要)。

## 群里的 Agent

主人只定名字和可读的群, 不写提示词。服务端给一段接入语 (文档链接, 服务地址, 群, 任务, 密钥), 主人整段发给外部 Agent, 它装好 skill 后第一个带 `X-Aioa-Skill` 且成功的请求就算报到; 仅推送的 Agent 第一次推消息成功就算报到。只有还没装 skill 的旧 Agent 走专属指令与 `guide --ack`。

- `POST /api/v1/chats/{channel}/agents` `{ name?, reads: [channel], task?, mode?, product? }` → `{ agent, prompt, key }`。`name` 去首尾空白后 1 到 32 字 (`AGENT_NAME_MAX`, 否则 400), 与群里所有 Agent (本群定时巡群与在读的令牌, 含别人的) 重名时 409 `AGENT_NAME_TAKEN` (#586, 规则同协议 `agentNameKey`), 不给时用产品名并避开重名; `mode` 是接法 (`full` 完整接入 / `push` 仅推送, 不给为完整接入, 别的值 400, #168), 只在新建时定; `task` 是主人写的一句任务, 跟在触发语后面; `product` 是主人点的云 Agent 产品 (#571, `CLOUD_PRODUCTS`, 别的值 400), 存进群 Agent 资料, 网页指引标题带产品名, 只在新建时定; 旧客户端带的 `interval` 忽略, 定时由 Agent 按核心 skill 自适应 (#161)。服务端新建一个来源 (默认频道为本群) 和一把 key (`messages:send`, `events:write`, 有 `reads` 时加 `events:read`, 白名单为本群 + reads)。`prompt` 是一句接入语, 含明文 key, 只在这一次返回。
- `POST .../agents/{keyId}/rotate` → `{ agent, prompt, key }`: 作废旧 key 发新 key, 来源与历史不变, 需要重新报到。接入语不写定时间隔 (#161), 插件记录的 keyId 同步更新。改名不变指令版本, 不用重新报到。
- `PATCH .../agents/{keyId}` `{ name?, reads?, autoMajor? }`: key 不变, 只改带了的字段; `name` 规整后 (`agentNameKey`) 与原名不同才校验: 超过 32 字 400, 与群里别的 Agent (在读的令牌与本群别的定时巡群, 不含它自己) 重名 409 `AGENT_NAME_TAKEN` (#586); 与原名相同 (旧客户端保存时带着原名) 不校验, 旧数据同名或超长也能只改 `reads`; 指令内容变了就标 `pending`, 等它下次请求时确认 (带 skill 的请求或 `guide --ack`)。旧客户端带的 `task` / `interval` / `mode` / `product` 只在新建时生效, PATCH 时收下但不改, 不会 400。
- `GET .../agents/{keyId}/prompt` → 当前下发给它的完整指令 (不含 key)。
- `DELETE .../agents/{keyId}`: 删除来源并作废 key。
- Agent 侧 (用它自己的 key, 只有未装 skill 的旧 Agent 走这条): `GET /api/v1/chat-agent/guide` → Markdown 全文, 响应头 `X-Aioa-Guide-Version` 为版本 (内容哈希); `POST /api/v1/chat-agent/ack` `{ version }` 报到, 版本不是最新返回 409。指令要求它每天首次干活前和遇到 401 / 403 时重新拉取, 版本变了整段替换。主人改了设置后服务端当场检查所有已报到的 Agent, 版本变了就在群里发系统通知, 并给它在线的长连推 `guide` 帧 (hxaioa watch 退出码 3), 不用等 Agent 下次请求。
- 拉群消息加 `slim=1` (`GET /api/v1/chats/{c}/messages?since=..&slim=1`): `data.html` 去掉, 换成 `htmlBytes` 长度, 省流量 (`hxaioa history` 用它)。
- Agent 长期记忆: `GET /api/v1/chat-agent/memory` → `{ text, updated }`; `PUT` `{ text }` 整段覆盖 (最多 4000 字, 空串清空)。按 Agent 来源存, 轮换密钥不丢, 只有这把 key 自己能读写 (`hxaioa memory`)。
- 自适应定时 (#161, 群密钥 Agent): `POST /api/v1/chat-agent/plan` `AgentPlanInput` = `{ poolUsed?, poolReset?, dailyUsed?, minInterval? }` → `AgentPlanResult` = `{ mode, budget, cost?, runsPerDay, perHour, cron, single, peakHour, peakIntervalMin?, daysUntilReset?, events, days, tz }` (`protocol/src/v1/agent-plan.ts`): 按本群近 14 天人发消息的时段分布 (宿主时区, 默认 `Asia/Shanghai`) 与剩余额度算新的 cron, 结果存进这个 Agent 的 `plan`。额度三项 (`poolUsed` `dailyUsed` 为 0-100, `poolReset` 为时间串) 要么都给要么都不给, 都不给时保持现有每天次数, 只按时段重新分配; `minInterval` 是宿主最短间隔 (分钟, 1-1440, 默认 10), 不合法 400。
- 旧收消息入口的调用证据 (#1195, 主人): `GET /api/v1/chat-agent/legacy-use` → `{ days: 14, uses: [LegacyUseRow] }`, 按最近调用时间倒序, 只列最近 14 天调过的 key。记的入口是群密钥调的 `GET /chat-agent/next`, `POST /chat-agent/done`, `POST /chat-agent/trigger` (被切面短路或报错的也算) 与群密钥的 `role=chat` 长连 (`ws`, 外接令牌的 `/ctx/*` 长连不算); 主人与子号的调用不记。每行: `keyId`, `channel` / `name` (记下时的群与名字), `title` (群现在的名字), `first` / `last`, `hits: { next|done|trigger|ws: { n, first, last } }`, `days: { "YYYY-MM-DD" (UTC): { next?, done?, trigger?, ws? } }` (最近 14 天), 最近一次看到的 `ua` (User-Agent, 含命令行版本), `skill` (`X-Aioa-Skill`), `pv` 与 `device` (长连握手), key 已不在任何群里 (删了或轮换) 时 `gone: true`。只在内存累计: 一把 key 库里没有或库里的值落后 30 分钟以上才当场写一行, 其余由每 30 分钟的 cron 落库, 14 天没再调的 key 在 cron 时删掉; 所以次数是下限 (DO 被逐出时没落库的会丢), 但每把调过的 key 至少落库一次。查法: `curl -H "Authorization: Bearer <主人访问令牌>" <服务地址>/api/v1/chat-agent/legacy-use` (群密钥与外接令牌一律 403); 按入口的总次数 (不分 key) 另见 `hxaioa ctx cf --entry chat-agent` 的入口明细。 两个入口现在的去向 (#1195): `ws` (role=chat) 已废弃, hxaioa 0.9.38 起不再连, 下线条件见 [stream.md](stream.md) 3.5 节; `next` / `done` / `trigger` 是一轮协议 (简报, 处理游标, 记忆, 重算定时), 每轮单次拉取, 不是收消息的订阅, 新版命令行照调, `/ctx` 里没有对等接口, 所以不废弃, 计数只用来看哪些 key 还在跑旧版 (`ua` 里的版本)。
- 同一份证据的汇总给外接令牌 (#1195, 要 read, 不用主人令牌): `GET /api/v1/ctx/legacy-use` → `LegacyUseSummary` `{ days: 14, since, at, entries: { ws|next|done|trigger: { n, keys, last?, zero, ready } }, daily: [{ day, hits }], clients: [{ skill?, ua?, keys, entries }] }`; 不带 key, 群与 Agent 名字。`zero` 是最近一次调用 (没有就从计量起点 `since`) 之后已过完的整 UTC 日数, 今天不算; `ready` 为 `zero >= 14`。命令行 `hxaioa ctx legacy [--json]` (0.9.40)。计量起点在 cron 或第一次读汇总时记下, 库里有更早的行就取更早的; 调用路径不写它
- `ChatAgent.joined` 为最近报到时间 (重新接入后保留旧值, 只用来不重复发 "已接入", 新密钥之后要重新报到才算已接入), `pending` 为指令变了还没重新确认。旧数据里的 `brief` 不再使用。

## 接入总览

`GET /api/v1/integrations` (母号) → `{ integrations: [Integration] }`, 每把 key 一行:
- `kind`: `push` 单向推送的消息源 (定时任务, 群里接入的 Agent, webhook); `interactive` 可双向交互的 Agent (Codex 等, key 带 `agent` scope, 会注册并接收动作); `probe` 探针; `other`。
- `group` 写入的群, `reads` 额外可读的群, `source` 绑定的来源, `agents` 用这把 key 注册的交互 Agent 及在线状态, `lastActive` 最近一次发消息或心跳。
- 作废: 群里的 Agent 用 `DELETE /chats/{channel}/agents/{keyId}`, 其它用 `DELETE /keys/{id}`。

## 引用, 转发, @ 与合并转发 (长连接 send 帧)

`{ t: "send", cid, body: { kind: "text", text }, reply?: seq, fwd?: seq, channel?: 群, file?: 文件 id, mentions?: [..], bundle?: { from, seqs } }`

- `cid`: 发送超时重发沿用原 `cid` (#321): 同一来源同一群 10 分钟内 (`CID_DEDUPE_MS`) 已落库的同 `cid` 不再存, 直接回原消息的 `sent`。`cid` 随消息存在 `ev.cid` 列, 不建索引 (#1895): 去重从内存尾巴 (最近 300 条, 冷实例从边缘快照接上) 挑, 尾巴盖不住 10 分钟才按 seq 往前读到窗口外, DO 休眠后也认得 (#330); 旧库补列时回填最近 1000 条 (`CID_BACKFILL`)。
- `reply`: 新消息带 `reply: { seq, id, src, text }` 快照 (摘要 200 字)。
- `fwd`: 正文取原消息全文, 带 `fwd: { src, ts, channel? }`。
- `channel`: 发到哪个群, 不写为备忘。
- 子号只能引用, 转发, 合并自己所在群的消息, 看不到的当不存在。
- `mentions` (#131): 被 @ 的, 元素为账号 id, `agent:<keyId>` 或 `all`, 去重后最多 50 个, 原样存进消息 `Envelope.mentions`。客户端 (安卓 `:link`) 收到 `ev` 时看 `mentions` 里有没有自己的 uid 或 `all`, 按提醒设置判定 (默认档提醒, 免打扰时 @ 也不提醒, #843)。云 Agent 的 `GET /api/v1/chat-agent/next` 里, `mentions` 含 `agent:<它的 keyId>` 或 `all` 的条目带 `mentioned: true`。
- `bundle` (#132): 合并转发, `seqs` 最多 100 条。服务端生成新消息, 正文 `[聊天记录] <from>`, `data.bundle = { from, count, refs: [seq], head: [{ src, text }] }`: `refs` 按 seq 升序, 已撤回 / 删除 / 看不到的不算; `head` 为前 4 条, `text` 截 60 字。一条都没有时返回 err。
- 详情: `GET /api/v1/events/seq?seqs=1,2,3` (最多 100 个) → `{ events: [Envelope] }`, 按 seq 升序。主人都能取; 子号与 `events:read` 的 key 只返回自己能读的群里的; 撤回 / 删除 / 不存在的不出现在结果里。可带 `&id=<事件 id>` (#2143): 点引用定位用, 引用快照里的那条换了新 seq (回合卡落定, 回执并卡, 议题卡改状态) 时按 id 补上它的当前版, 同样只给能读的; 两端据此按新 seq 定位。
- 详情带 `via=<卡片 seq>`: 能读到这张卡片的人, 就能取它 `data.bundle.refs` 里的消息, 不管原消息在哪个群 (像 QQ 的聊天记录)。不在 refs 里的 seq 仍按上面的规则。卡片里套的卡片用 `via=<外层>,<内层>` (最多 2 层): 第一张自己要能读, 后面每张都要在上一张的 refs 里, 返回最后一张的 refs。via 格式不对 400, via 不是能读到的卡片 (被撤回, 不是合并转发, 读不到, 不在上一层 refs 里) 403。安卓的聊天记录详情只展开一层, 请求带 `via=<卡片 seq>`。

## 收藏

- 收藏按账号存 (#427): 主人与每个子号各有一份, 只看得到, 只删得掉自己的; Agent key 一律 403。迁移时旧的共用收藏全部归主人。
- `GET /api/v1/favorites` → `{ favorites: [{ seq, saved, ev, gone? }] }`, 带 `ETag`, 只列调用者自己的, 子号读不到的群 (已退群) 里的不列。收藏按引用存 (原消息 id + 一句摘要), 读取时取原消息的当前版本, HTML, 附件, 转发都和聊天里一致; 原消息被清空等找不到时 `gone: true`, `ev` 只剩摘要。原消息被撤回或删除时所有账号的这条收藏一并移除。
- `PUT /api/v1/favorites/{seq}` / `DELETE /api/v1/favorites/{seq}`; 子号只能收藏自己读得到的群里的消息, 否则 403。变化后只给收藏变了的账号自己的设备发 `{ t: "chat_sync", topic: "favorites" }`。

## 头像

- `PUT /api/v1/avatars` (主人或子号, body 为图片, ≤64KB; `image/gif` 单独 ≤512KB 且要以 GIF8 开头, 给动图头像, #2129) → `{ id }` (内容哈希)。不收 `image/svg+xml` (能带脚本, #142), SVG 由客户端光栅化成 PNG 再传; 旧数据里的 SVG 读取时按下载给 (`application/octet-stream`, `nosniff`)。空间自选图标也用它存 (`img:` / `svg:` 加 id, 见 spaces.md)。
- 本人头像 (#130): `PATCH /api/v1/me` `{ display?, avatar?: "<头像 id>" | null }` → `{ user }`, 存在账号资料 `UserPublic.avatar`, 只在改的时候写一次; 改了昵称或头像, 他所在群的资料版本 +1, 成员列表与群列表的 ETag 随之失效。
- `GET /api/v1/avatars/{id}` → 图片, `Cache-Control: immutable`, 客户端按 id 永久缓存。
- 系统发送者 (#123 #128): 服务端自己发言用的来源 (`system`, `system:*`, `终端`) 第一次发言时自动登记。`GET /api/v1/senders` → `{ senders: [{ sid, name, icon, alias, avatar, first, last, updated }] }` (第一次请求时补登历史消息里的); `PATCH` (或 `PUT`) `/api/v1/senders/{sid}` (母号) `{ "alias": "名字" | null, "avatar": "<头像 id>" | null }`, 没登记的 404, 改了推 `chat_sync` topic `senders`。改了名的新消息 `source.name` 直接是别名; 客户端旧消息也按别名显示, 没设头像的用内置图标。安卓入口: 我的 → 管理 → 系统发送者。
- 没有所属群的系统通知 (CF 额度, GitHub 授权到期) 发进 `system` 群 ("系统通知"), 发送者按用途命名 (指令更新, GitHub 同步, GitHub 授权, 待办提醒, CF 额度)。
- 群头像写进群资料 `avatar`; 本人头像写进账号资料 `avatar` (旧版写在设置 `avatar`)。

## 群成员 (#130)

- `GET /api/v1/chats/{channel}/members?cursor=&limit=&q=` (群里任何人) → `{ members: [RoomMember], next? }`。`RoomMember`: `{ id, name, display, role, joined, avatar? }`。
- 按 (joined, id) 翻页, 默认 50 条, 最多 200; `next` 是下一页的 `cursor`, 没有下一页时不给。群主 (主人) 只在第一页最前面; 别人之间的单聊不列主人。`q` 按用户名与昵称过滤 (不分大小写)。
- 带 `ETag` (成员数 + 该群资料版本), 没变时 304; 有人进出群, 改身份, 改昵称 / 头像都会让它变。
- 群主 (主人) 没有入群时间, `joined` 为 0。
- 在线状态: `GET /api/v1/chats/{channel}/presence` (群里任何人与主人) → `{ online: [uid], seen: { uid: 时间 } }`。`online` 为现在有前台长连接的人 (安卓后台常驻连接不算), 主人记成主人的账号 id; `seen` 为最近在线时间, 取本进程里前台连接最近断开的时间与账号设备会话 `seen` (刷新令牌时更新) 的较大者, 读不到的不给。只读内存与会话表, 不落库, 不带 ETag; 客户端打开成员页 / 资料卡时请求一次, 不轮询。
- 推送按账号给在线连接分组 (只在连上 / 断开时重建), 一条消息只查本群成员的连接, 不再逐个解析全部连接。

## 其它

- `GET /api/v1/events/seq/{seq}` → 单条消息, 用于跳转到本地没有的被引用消息。批量见上面的合并转发。

## 表情反应 (#999)

- 消息带 `reactions: [{ emoji, users: [{ id, name }] }]`, 没人贴过时没有这个字段; emoji 按第一次有人贴的先后, users 按贴的先后。`id` 真人是账号 id, Agent 是来源 id; `name` 是贴时的显示名
- `PUT /api/v1/events/seq/{seq}/reactions` body `{ emoji }` 贴; `DELETE` 同路径 `?emoji=<表情>` (或 body `{ emoji }`) 取消; `GET` 同路径查谁贴了。都回 `{ seq, reactions }`
- 按 (人, emoji) 幂等: 已贴再贴, 没贴再取消都回 200 与当前反应, 不写库不推帧
- 读不到这条当不存在 (404); 贴与取消要是这个群的成员 (主人, 群成员子号, 群在范围里且带 `messages:send` 的 key), 否则 403; emoji 只收一个表情 (不超过 16 个 UTF-16 码元), 一条最多 20 种, 撤回 / 删除的, 指标, 任务不能贴 (400)
- 存在这条事件自己那一行, 原地更新, seq 不变; 变化时推 `{ t: "reaction", channel, seq, reactions }` 给收这条消息 `ev` 帧的连接与能读这个群的 CLI 长连; 离线设备不补帧, 重新拉历史时带最新的
- 贴与取消过切点 `message.reaction.set` (`{ room, seq, user, emoji, on }` → `{ skip?, emoji? }`, `core:` 原样放行)

## 消息编辑 (#1033 片6)

- `PUT /api/v1/events/seq/{seq}/edit` body `{ text }` 改一条消息的正文, 回改好的整条消息; 主人, 群成员子号, 群密钥 (带 `messages:send`) 都走这条, 外接令牌走 `/api/v1/ctx/events/seq/{seq}/edit`
- 只能改自己发的 (作者口径同撤回: 人按发送者账号, Agent 按自己的来源), 别人的 403; 读不到 404; 撤回 / 删除的, 指标, 任务 400; text 为空 400, 超过 8000 字 400
- 原地改, seq 不变 (引用, 议题, 表情反应都还认它): 换标题与全文, 丢掉旧 HTML 卡片, 其余字段不动; 不重新解析 @, 不响铃; 和原文一样时不写库不推帧
- 消息带 `edited: { at, count, history: [{ text, at }] }`: 最后一次改的时间, 改了几次, 改前各版 (旧到新, 最多 10 条); 没改过时没有这个字段
- 改好推 `{ t: "ev", ev }` 给收这条消息 `ev` 帧的 v1 连接与能读这个群的 CLI 长连, 各端按 id 覆盖; 离线设备重新拉历史时带最新的
- 改不改过切点 `message.edit` (`{ room, seq, editor, author, old, text }` → `{ allow, text? }`, `core:` 只放行作者, 正文原样)

## 群内消息置顶 (#1033)

与群置顶偏好 `pinned` (把整个群钉在会话列表顶, `PATCH /api/v1/chats/{channel}`) 是两回事, 这里一律叫 `msgPins` / `msg-pins`。

- `GET /api/v1/chats/{channel}/msg-pins` → `{ room, pins: [{ seq, by: { id, name }, at, msg: { from, text, ts } }] }`, 按置顶时间从新到旧; 读得到这个群的都能看 (主人, 群成员, 看得到项目的子号, 带 `events:read` 的 key)。撤回 / 删除了的不列
- `PUT /api/v1/chats/{channel}/msg-pins/{seq}` 置顶, `DELETE` 同路径取消, 都回 `{ room, seq, pinned, changed, pins }`; 已置顶再置顶, 没置顶再取消都回 200 且 `changed: false`, 不写库不推帧
- 读不到这个群或消息不在这个群 404; 坏 seq, 撤回的, 指标, 任务不能置顶 (400); 一个群最多 50 条 (400)
- 能不能置顶 / 取消只看切点 `msg.pin.allow` (`{ room, seq, actor, role, via, perms, on }` → `{ allow, reason? }`), `core:` 群主与管理员可以, 成员与接入 key 不行; 拒绝回 403 带 `reason`
- 列表过切点 `msg.pin.list` (`{ room, viewer, pins }` → `{ pins }`, `core:` 原样)
- 有变化时推 `{ t: "msg_pins", channel, pins }` (整份列表, 直接覆盖) 给收这条消息 `ev` 帧的连接与能读这个群的 CLI 长连

## HTML 卡片

周报, 日报这类想自己定样式的内容可以带 HTML:

- 消息: `POST /api/v1/messages {text, html}`, `text` 仍必填 (通知, 列表摘要, 旧客户端用它)。
- 事件 / 报告: `data.html`。
- 上限 64KB。App 在沙箱 WebView 里渲染: 不执行脚本, 不联网 (样式写内联 `<style>`, 图片用 `data:`), 链接交给浏览器打开。聊天里内联显示 (最高 420dp, 可全屏), 总览点开整页显示。


## 共享上下文 (#2127)

群绑定的活规章 skill (约束规章: 能做, 不能做, 交付标准)。每层 (项目 / 域 / 群) 一份纯 Markdown `共享上下文/SKILL.md`, 正文存进主人的存储路由, 服务端只记修订与装载回执; `## 标题` 分节, 标题带 `(锁定)` 的节下层只读 (协议 `inherit.ts` 合成, 近层覆盖远层)。契约见 `protocol/src/v1/shared-context.ts`。

- `GET /api/v1/chats/{channel}/context`: `ContextView` (生效版 rev / sha / 正文, 每节出处, 各层与看的人能不能改, 修订历史新的在前, 最近一次修订的增删行 `last.lines`, 影响 `impact {agents, acked, behind}`, 回执 `acks`)
- `PUT /api/v1/chats/{channel}/context` `{ level, text, reason }`: 保存一层, 理由必填; 判权只经切点 `context.write.allow` (`core:` 群层群里的人都能改, 项目 / 域层只有主账号); 被上层锁定的节 403; 正文没变回 `changed: false` 不写
- `GET /api/v1/chats/{channel}/context/diff?level=&rev=`: 某一版相对上一版的增删行
- `POST /api/v1/chats/{channel}/context/ack` `{ rev, sha, mode: full|delta|same }`: 装载回执, 同版同方式不重写
- `GET /api/v1/chats/{channel}/context/skill` (#2191): 生效版导出成标准 skill 包 `ContextSkillBundle` (SKILL.md 带 frontmatter + manifest.json 每节出处), 放进任意 Agent 的 skills 目录就能装; 同一版逐字节相同, 只读不回执。群文件 → 共享上下文 页的 "导出 skill 包" 用它
