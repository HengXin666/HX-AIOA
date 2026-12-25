# 安卓通知

代码在 `client/android/app/src/main/java/com/hengxin/aioa/link/` (`Channels.kt`, `Notifier.kt`, `EventNotifier.kt`, `LiveNotifier.kt`, `NotifyKit.kt`, `AgentActionReceiver.kt`, `NoticeActionReceiver.kt`; 判定 `LinkPolicy.kt`), 小图标是 `res/drawable/ic_stat_*` 单色矢量。

## 渠道

| 渠道 | 重要性 | 用途 |
|---|---|---|
| 常驻连接 (`link_v2`) | LOW, 静音, 不显示角标 | `:link` 进程的前台服务通知 |
| 消息 | HIGH, 顶部弹出, 即时通讯音效 | 人和群的消息 |
| 告警 | HIGH, 顶部弹出 | 探针和来源告警 |
| Agent | HIGH, 顶部弹出 | Agent 任务等待确认 |
| GitHub | DEFAULT | GitHub 事件 |
| 报告 | LOW | 周报等报告 |
| 更新 | DEFAULT | App 更新 |
| 待办 | HIGH, 顶部弹出 | 点子待办提醒 |
| 待办闹钟 | HIGH, 系统闹钟铃声 | 待办的手机响铃 |
| 实时进度 (`live`) | HIGH, 顶部弹出 | 插件的进行中状态, 不知道是哪个插件时用 |
| 插件 (`plugin.` + 插件 id) | HIGH, 归在 "插件" 组 | 每个插件一个, 第一次用到时建 (`Channels.plugin`, #223), 系统设置里能单独静音 |

渠道建好后重要性由用户掌控, 要改默认值只能换新的渠道 id (旧 id 在 `Channels.create` 里删掉)。

## 合并与去重

- 同一类通知共用一个通知 id, 用 tag 区分来源: 消息按会话, 告警和 GitHub 按 `dedupeKey` (没有就按事件 id)。同一个 tag 再来一条就原地更新, 不堆新通知。
- 带 `dedupeKey` 的告警恢复时, 把同一条通知改成 "已恢复", 不另发一条。
- 每类一组带摘要: 会话, 告警, 事件 (GitHub 与报告), Agent, 插件卡 (`LiveNotifier`, `GROUP_PLUGIN`, #1208)。

## 小而克制 (#1208)

- 同一会话弹过横幅后 60 秒内 (`NOTIFY_REALERT_MS`) 再来不 @ 我的消息只原地静默更新; 栏里没有这个会话 (滑掉或已读), @ 我或 @所有人, 过了窗口才再弹。会话通知展开最多 3 条 (`NOTIFY_MAX_LINES`)。
- 展开后的正文截到约 90 字 (`NotifyText.expanded`): 插件卡, 告警, GitHub, 报告; 全文点开看。Agent 待确认的问题不截。
- 不锁 ongoing: 插件卡进行中 (`live.ongoing`) 也能滑掉, 全部清除能清; 进行中的卡安静, 只提醒一次, 有兜底超时 (`LinkPolicy.liveTimeout`: 带倒计时的到点后 10 分钟, 否则 2 小时); 用户滑掉后安静的进度更新不再拉回来, 响的那次 (落定) 照常出。常驻连接通知也不锁 (安卓 13 起前台服务通知可单条滑掉, "全部清除" 清不掉是系统规定)。按钮 "正在提交" 60 秒超时。
- 断线重连补拉的事件超过上限 (20 条或 6 小时) 时仍交给通知层, 只更新或结束已有那条, 不新弹 (`LinkPolicy.replay`), 免得错过结束态的卡永远挂着。
- 唯一常驻的是响铃中的待办闹钟 (要叫醒人, 点停止才消失)。
- 实测: debug 包的 `NotifyShotReceiver` 发一组固定演示通知, workflow `notify-shot.yml` 在模拟器上对比 base 与分支 (截图, 弹的次数, 全部清除后剩几条, 逐条滑), 脚本 `tools/notify-shot.sh`。

## 消息通知的回复与标为已读 (#322)

- 会话通知带两个按钮: "回复" (RemoteInput) 与 "标为已读", 都由 `:link` 进程的 `MessageActionReceiver` 收, 不打开 App。
- 回复交给 `LinkService` 走已有的长连接发 `send` 帧, 不另开 HTTP; 收到服务端的 `sent` 回执才算发出, 这时把会话标已读并撤掉通知。没连上或 15 秒内等不到回执 (一次性计时, 不轮询), 通知静默重发一次, 末尾以 "我" 的一行写 "没发出去: 原文"。
- 标为已读: 本机群已读位置推到通知里最后一条, 这些消息记为看过 (总未读与之后的通知不再算), `PATCH chats/{key}` 同步 `read` 给其它设备 (备忘只改本机), 撤掉这条通知并刷新组摘要。一次点击至多一个请求。

## Agent 待确认

- 按钮经 `POST /api/v1/tasks/{id}/actions` 提交 (`AgentActionReceiver`), 不用打开 App。
- 危险动作服务端要求二次确认, 通知里不给 "批准", 只有 "拒绝" 和点开进 App 处理。
