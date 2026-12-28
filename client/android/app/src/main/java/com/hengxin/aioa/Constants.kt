package com.hengxin.aioa

import com.hengxin.aioa.proto.ApiPaths

object Constants {
    const val WS_PATH = "ws"
    const val STREAM_PATH = ApiPaths.STREAM_PATH
    const val QUERY_ROLE = "role"
    const val ROLE_CLIENT = "client"
    const val QUERY_TOKEN = "token"
    const val QUERY_DEVICE = "device"
    const val QUERY_SINCE = "since"
    // 后台安静 (#2224, 同协议 QUERY_QUIET)
    const val QUERY_QUIET = "quiet"
    const val QUIET_ON = "1"
    // 握手: 带上 App 按哪个协议大版本写的, 服务端在 welcome 里给出兼容档位
    const val QUERY_PROTOCOL = "pv"
    const val PROTOCOL_VERSION = 2
    // 握手: 哪个端与构建号 (versionCode), 服务端按它给插件界面 (与 protocol QUERY_CLIENT / QUERY_CLIENT_BUILD 一致)
    const val QUERY_CLIENT = "client"
    const val QUERY_CLIENT_BUILD = "cb"
    const val CLIENT_ANDROID = "android"

    const val DEVICE_PREFIX = "android"
    // 点通知打开对应的群
    const val EXTRA_OPEN_GROUP = "open_group"
    // 点通知跳到目标 (link/NavTarget 的 JSON); 小米推送的透传里叫 open
    const val EXTRA_NAV = "nav"
    const val EXTRA_OPEN = "open"
    // 人发的消息的来源类型 (与 protocol SOURCE_TYPE_USER 一致)
    const val SOURCE_TYPE_USER = "user"
    // 按 @ 判定的来源类型 (#259, 同 server/src/projects/push.ts), 其余 (告警, 数据, 邮件) 按推送源规则
    val CHAT_SOURCE_TYPES = setOf(SOURCE_TYPE_USER, "agent", "ctx")
    const val DEVICE_LINK = "link"
    const val DEVICE_UI = "ui"

    // :link 不开 OkHttp 协议 ping, 只发文本 ping (服务端自动回 pong, 不唤醒 DO), 一条连接只有一个心跳来源
    const val LINK_PING_INTERVAL_SEC = 0L
    // CF 边缘约 100 秒双向无数据就回收 WebSocket (#149); 空闲超过这个值的连接一定已被关掉
    const val EDGE_IDLE_MS = 100_000L
    // :link 在 CPU 醒着时空闲这么久就发一次文本 ping, 留 20 秒余量给调度抖动; 深睡时计时停走, 不新增唤醒
    const val LINK_KEEPALIVE_MS = 80_000L
    // 界面进程只在前台连接, 短心跳便于尽快发现断线, 不影响后台耗电
    const val UI_PING_INTERVAL_SEC = 30L
    // 界面连接连续这么多个心跳间隔收不到任何数据才重连
    const val UI_DEAD_INTERVALS = 3
    // 界面切到后台后, 界面连接再保留多久才断开
    const val UI_LINGER_MS = 90_000L
    // 界面绑上 :link 时, 这么久内有过流量就不用探活 (#1301)
    const val UI_FRESH_MS = 10_000L
    // 打开 / 回到前台后这么久内不显示离线条: 共用连接通常几十毫秒就报在线, 不闪 (#1301)
    const val OFFLINE_GRACE_MS = 2_000L
    const val RECONNECT_MIN_MS = 500L
    const val RECONNECT_MAX_MS = 30_000L
    // App 不在前台时退避上限放宽, 网络或代理长时间不通时少空转; 网络恢复由网络回调立即重连
    const val RECONNECT_BG_MAX_MS = 120_000L
    // 省电档 IDLE / SAVER 的后台退避上限: 深睡或省电时服务端不通就少空转, 网络恢复仍由网络回调立即重连
    const val RECONNECT_SAVE_MAX_MS = 300_000L
    const val NORMAL_CLOSE = 1000
    const val CONNECT_STALL_MS = 20_000L
    const val PROBE_TIMEOUT_MS = 5000L
    // 看门狗闹钟固定间隔: 边缘 100 秒就回收, 再长的心跳都保不住连接, 间隔只决定深睡时补拉的最大延迟与建连次数
    const val WATCHDOG_INTERVAL_MS = 5 * 60_000L
    // 省电档的看门狗间隔 (link.power.policy): 间隔就是推送最大延迟, 只在有兜底推送通道时才拉长
    const val WATCHDOG_IDLE_FALLBACK_MS = 10 * 60_000L
    const val WATCHDOG_SAVER_MS = 10 * 60_000L
    const val WATCHDOG_SAVER_FALLBACK_MS = 15 * 60_000L
    // 唤醒锁上限: 覆盖一次探测超时加一次重连; 收到 pong 或有流量免探测时立即释放
    const val WATCHDOG_WAKE_MS = PROBE_TIMEOUT_MS + CONNECT_STALL_MS / 2
    // 重连成功后唤醒锁再留一会, 让 welcome 之后的补拉帧处理完再睡
    const val ONLINE_GRACE_MS = 3000L
    // 重连补拉的事件里, 多久以内的仍然提醒, 每次重连最多提醒几条
    const val REPLAY_NOTIFY_MAX_AGE_MS = 6 * 3_600_000L
    const val REPLAY_NOTIFY_MAX = 20
    const val MAINTENANCE_WAKE_MS = 60_000L

    // 渠道 id 一旦创建, 重要性等设置就由用户掌控, 改设置只能换新 id
    const val CHANNEL_LINK = "link_v2"
    const val CHANNEL_LINK_LEGACY = "link"
    const val CHANNEL_MESSAGE = "message_v2"
    const val CHANNEL_MESSAGE_LEGACY = "message"
    const val CHANNEL_UPDATE = "update"
    const val CHANNEL_ALERT = "alert"
    const val CHANNEL_AGENT = "agent"
    const val CHANNEL_GITHUB = "github"
    const val CHANNEL_REPORT = "report"
    // 待办到点提醒 (#105): 普通提醒与闹钟响铃分两个渠道, 用户可在系统里分别调
    const val CHANNEL_TODO = "todo_remind"
    const val CHANNEL_TODO_ALARM = "todo_alarm"
    // 插件实时通知 (#223): 行程进度这类原地更新的常驻通知
    const val CHANNEL_LIVE = "live"
    // 每个插件一个通知渠道 (#223): plugin.<插件槽名>, 归在 plugins 组
    const val CHANNEL_PLUGIN_PREFIX = "plugin."
    const val CHANNEL_GROUP_PLUGINS = "plugins"
    // 通知按钮里输入的一句以这个名字进 form, 与 protocol NOTICE_INPUT_FIELD 一致
    const val NOTICE_INPUT_FIELD = "text"
    // 同一类通知共用一个 id, 用 tag 区分来源或去重键, 不会撞号
    const val NOTIFY_ID_LINK = 1
    const val NOTIFY_ID_MESSAGE = 2
    const val NOTIFY_ID_UPDATE = 3
    const val NOTIFY_ID_ALERT = 4
    const val NOTIFY_ID_AGENT = 5
    const val NOTIFY_ID_EVENT = 6
    const val NOTIFY_ID_TRANSFER = 8
    const val NOTIFY_ID_TODO = 7
    const val NOTIFY_ID_LIVE = 9
    const val NOTIFY_ID_SENSE = 10
    // 服务端待办提醒消息的来源 id, 与 server/src/plugins/todo-notice.ts 一致
    const val SOURCE_TODO_REMIND = "system:todo"
    const val GROUP_MESSAGE = "com.hengxin.aioa.group.MESSAGE"
    const val GROUP_ALERT = "com.hengxin.aioa.group.ALERT"
    const val GROUP_AGENT = "com.hengxin.aioa.group.AGENT"
    const val GROUP_EVENT = "com.hengxin.aioa.group.EVENT"
    const val GROUP_PLUGIN = "com.hengxin.aioa.group.PLUGIN"
    val VIBRATE_PATTERN = longArrayOf(0, 250, 150, 250)

    const val HISTORY_PAGE = 300
    // 群聊上滑一页 (#1326, 同 Web PAGE_SIZE): 只取群流, 一次出 20 条
    const val OLDER_PAGE = 20
    // 与 protocol TYPING_THROTTLE_MS 一致: 输入期间最多每 4 秒报一次 "正在输入"
    const val TYPING_THROTTLE_MS = 4000L
    // 会话通知展开后最多列几条 (#1208)
    const val NOTIFY_MAX_LINES = 3
    // 同一会话弹过横幅后, 这么久内再来不 @ 我的消息只静默更新 (#1208)
    const val NOTIFY_REALERT_MS = 60_000L
    // 进行中的插件卡兜底超时 (#1208): 结束态没收到也不会永远挂着; 带倒计时的到点后再留一会
    const val LIVE_TIMEOUT_MS = 2 * 3_600_000L
    const val LIVE_AFTER_UNTIL_MS = 10 * 60_000L
    // 通知按钮 "正在提交" 的兜底超时 (#1208): 进程被杀或请求挂住时自己消失
    const val NOTIFY_SENDING_TIMEOUT_MS = 60_000L
    // 通知里回复后等服务端回执的时长, 过了就在通知里写明没发出去 (#322)
    const val NOTIFY_REPLY_WAIT_MS = 15_000L
    const val TIME_GAP_MS = 5 * 60_000L

    const val PROXY_PORT = 17890
    const val PROXY_CONTROLLER_PORT = 17891
    const val PROXY_GROUP = "PROXY"
    const val PROXY_TEST_URL = "https://www.gstatic.com/generate_204"
    const val PROXY_TEST_TIMEOUT_MS = 3000
    // 内核按需启动: 最后一次使用后空闲这么久就停掉 (长连接走代理时常驻)
    const val PROXY_IDLE_STOP_MS = 5 * 60_000L
    // 内核仍在跑时, 距上次测速超过这么久才在下一次按需使用时重测
    const val PROXY_OPTIMIZE_MAX_AGE_MS = 6 * 60 * 60_000L
    const val PROXY_OPTIMIZE_DEBOUNCE_MS = 10_000L
    const val PROXY_READY_TIMEOUT_MS = 5000L
    const val PROXY_PROBE_TIMEOUT_MS = 100
    const val LOOPBACK = "127.0.0.1"

    const val UPDATE_MANIFEST_URL = "https://github.com/HengXin666/HX-AIOA/releases/latest/download/update.json"
    // 更新检查与订阅刷新合并为一次维护, 搭看门狗或亮屏的唤醒执行, 不单独设闹钟
    const val UPDATE_INTERVAL_MS = 6 * 60 * 60_000L
    const val MAINTENANCE_FIRST_DELAY_MS = 60_000L
    // 打开 App 后过这么久才做自动更新检查, 先让冷启动建连与首屏 (#1848)
    const val UPDATE_START_DELAY_MS = 8_000L
    // 打开后这么久还没绑上 :link (冷启动时它的进程要先起来) 就先用界面自己的连接, 绑上后再收掉 (#1848)
    const val LINK_BIND_WAIT_MS = 1_500L
    const val UPDATE_DIR = "update"

    // 协议 v1 词汇, 与 protocol/src/v1/constants.ts 一致
    const val PRIORITY_NEED_ME = "need_me"
    const val PRIORITY_HAPPENING = "happening"
    const val PRIORITY_WORTH_READING = "worth_reading"
    const val KIND_EVENT = "event"
    const val KIND_METRIC = "metric"
    const val KIND_TASK = "task"
    const val KIND_REPORT = "report"
    const val TASK_RUNNING = "running"
    const val TASK_WAITING = "waiting"
    const val TASK_DONE = "done"
    const val TASK_FAILED = "failed"
    const val TASK_CANCELLED = "cancelled"
    const val SEVERITY_CRITICAL = "critical"
    const val SEVERITY_WARNING = "warning"
    const val ACT_APPROVE = "approve"
    const val ACT_REJECT = "reject"
    const val ACT_REPLY = "reply"
    const val ACT_ASK = "ask"
    const val SPACES_PATH = ApiPaths.PATH_SPACES
    const val TASKS_PATH = ApiPaths.PATH_TASKS
    const val FEED_SIGNALS_PATH = ApiPaths.PATH_FEED_SIGNALS
    const val FEED_REFILL_PATH = ApiPaths.PATH_FEED_REFILL
    const val SOURCES_PATH = ApiPaths.PATH_SOURCES
    const val PROJECTS_PATH = ApiPaths.PATH_PROJECTS
    const val CLIENT_PROMPTS_PATH = ApiPaths.PATH_CLIENT_PROMPTS
    const val PROMPTS_PATH = ApiPaths.PATH_PROMPTS
    const val PROMPT_MODELS_PATH = ApiPaths.PATH_PROMPT_MODELS
    const val PROMPT_MODEL_ACTIVE_PATH = ApiPaths.PATH_PROMPT_MODEL_ACTIVE
    const val WORKSPACES_PATH = ApiPaths.PATH_WORKSPACES
    const val STARS_PATH = ApiPaths.PATH_PROJECT_STARS
    const val ME_NOTIFY_PATH = ApiPaths.PATH_ME_NOTIFY
    const val SOURCE_TYPES_PATH = ApiPaths.PATH_SOURCE_TYPES
    const val EVENTS_PATH = ApiPaths.CLOUD_AGENT_EVENTS
    const val KEYS_PATH = ApiPaths.PATH_KEYS
    const val CHATS_API = ApiPaths.PATH_CHATS
    // 插件数据 pdata 与待办插件 (#101): 待办存在待办插件的 items 集合, 与 protocol/src/v1/plugin-todo.ts 一致
    const val PDATA_API = ApiPaths.PATH_PDATA_ROOT
    // 插件界面 (#209): GET 取界面, POST { call, args, form } 执行动作
    const val PLUGIN_VIEW_API = ApiPaths.PATH_PLUGIN_VIEW_ROOT
    // 插件界面插槽 (#214): GET plugin-slot/{slot} 一次取这个插槽本账号全部挂载 (带 ETag), 与 protocol/src/v1/ui-slots.ts 一致
    const val PLUGIN_SLOT_API = ApiPaths.PATH_PLUGIN_SLOT_ROOT
    const val QUERY_SLOT = "slot"
    const val QUERY_SLOT_CTX = "ctx"
    // 动作请求带 patch=1 (#2283, 协议 plugin-view-ext.ts QUERY_VIEW_PATCH): 本端认得回包的局部替换, 不带的旧端服务端回整份界面
    const val QUERY_VIEW_PATCH = "patch"
    const val VIEW_PATCH_ON = "1"
    // 插件界面诊断 (#214, 只给主账号): GET plugin-view-diag/{插件} 回最近的校验错误与写法告警
    const val PLUGIN_VIEW_DIAG_API = ApiPaths.PATH_PLUGIN_VIEW_DIAG_ROOT
    // 共享与邀请 (#204); 待办按分区共享
    const val SHARES_PATH = ApiPaths.PATH_SHARES
    const val TODO_SHARE_AREA = "area"
    const val QUERY_OWNER = "owner"
    // 待办插件的 id 与看板 (#1309, 群里的看板经 app.page 的 ctx.path = chat/<群>) 从协议生成 (proto/ProtoIds.kt, #1311), 不手写
    const val TODO_PLUGIN = com.hengxin.aioa.proto.ProtoIds.TODO_PLUGIN
    const val TODO_BOARD_VIEW = com.hengxin.aioa.proto.ProtoIds.TODO_BOARD_VIEW
    // 看板挂在 app.page 的那一项: 待办详情的站内地址 #/plugins/<插件>/<挂载>/todo/<群>/<id> (协议 todoItemHref)
    const val TODO_BOARD_PAGE = com.hengxin.aioa.proto.ProtoIds.TODO_BOARD_PAGE
    const val TODO_BOARD_CHAT = "chat/"
    // 待办详情与编辑 (#1310): 同一项挂载的 ctx.path = todo/<群>/<id>, 与 protocol TODO_ITEM_PREFIX 一致
    const val TODO_ITEM_PATH = "todo/"
    // 两种 Agent (#399 主人定名): 群主用群密钥接入的叫 "云 Agent"; 成员颁发外接令牌的 Codex, Claude Code 叫 "本地 Agent" (ui/ctx/CtxModel.kt 的 CTX_TAG)
    const val CLOUD_AGENT = com.hengxin.aioa.proto.AgentKinds.CLOUD
    /** 会话输入卡 + 菜单与群成员 + 里的同一项 (#534 #565)。 */
    const val CONNECT_AGENT = com.hengxin.aioa.proto.AgentKinds.CONNECT
    const val HARNESS = "agent harness"
    const val TODO_COLL = "items"
    // 插件扩展点 (#176): 生效贡献与插件设置; 与 protocol plugin.ts / plugin-todo.ts 一致
    const val PLUGIN_CONTRIB_PATH = ApiPaths.PATH_PLUGIN_CONTRIB_ROOT
    const val PLUGIN_SETTINGS_PATH = ApiPaths.PATH_PLUGIN_SETTINGS_ROOT
    const val PLUGIN_COMMAND_PATH = ApiPaths.PATH_PLUGIN_COMMAND_ROOT
    // 插件群 = 前缀 + 槽位 (改过 id 的插件沿用旧 id 的群, 见 protocol pluginChannel)
    const val PLUGIN_CHANNEL_PREFIX = "plugin-"
    val PLUGIN_SLOTS = mapOf(TODO_PLUGIN to com.hengxin.aioa.proto.ProtoIds.TODO_LEGACY_ID)
    // 群邀请链接: hxaioa://join?server=..&code=.., 与服务端 APP_SCHEME 一致
    const val APP_SCHEME = "hxaioa"
    const val JOIN_HOST = "join"
    // bgm 授权回调 (#931): Web 回调页把 code 与 state 经 hxaioa://bgm/callback 交给 App, App 用自己的登录态完成连接
    const val BGM_HOST = "bgm"
    const val BGM_PLUGIN = "hengxin666.bgm"
    const val BGM_OAUTH_CALLBACK_PATH = ApiPaths.PATH_BGM_OAUTH_CALLBACK
    const val QUERY_CODE = "code"
    const val QUERY_SERVER = "server"
    const val QUERY_KEY = "key"
    const val SOURCE_GITHUB = "github"
    const val SOURCE_AGENT = "agent"
    // GitHub 接入是插件: 主人停用后 github 接口 404, 入口隐藏
    const val GITHUB_PLUGIN = "hengxin666.github"
    const val GITHUB_REPOS_PATH = ApiPaths.PATH_GITHUB_REPOS
    const val GITHUB_SYNC_PATH = ApiPaths.PATH_GITHUB_SYNC
    const val GITHUB_AVAILABLE_PATH = ApiPaths.PATH_GITHUB_AVAILABLE
    const val GITHUB_TRACKED_PATH = ApiPaths.PATH_GITHUB_TRACKED
    const val GITHUB_ACTIVITY_PATH = ApiPaths.PATH_GITHUB_ACTIVITY
    const val GITHUB_DAILY_PATH = ApiPaths.PATH_GITHUB_DAILY
    const val GITHUB_HEATMAP_PATH = ApiPaths.PATH_GITHUB_HEATMAP
    const val GITHUB_TREND_PATH = ApiPaths.PATH_GITHUB_TREND
    const val GITHUB_BRANCHES_PATH = ApiPaths.PATH_GITHUB_BRANCHES
    // GitHub 直连 hxoad (#1354 #2074, 照协议 protocol/src/v1/github-direct.ts; 不以 /api/ 开头, gen:paths 不生成): 路径前缀, 单次超时, 404 后多久不再试
    const val GITHUB_DIRECT_PREFIX = "/v1/github"
    const val GITHUB_DIRECT_TIMEOUT_MS = 4_000L
    const val GITHUB_DIRECT_MISS_MS = 6 * 3_600_000L
    const val AUTH_LOGIN_PATH = ApiPaths.PATH_AUTH_LOGIN
    const val AUTH_REFRESH_PATH = ApiPaths.PATH_AUTH_REFRESH
    const val AUTH_LOGOUT_PATH = ApiPaths.PATH_AUTH_LOGOUT
    const val ME_PATH = ApiPaths.PATH_ME
    const val ME_DEVICES_PATH = ApiPaths.PATH_ME_DEVICES_ROOT
    const val ME_PASSWORD_PATH = ApiPaths.PATH_ME_PASSWORD
    const val JOIN_PATH = ApiPaths.PATH_JOIN
    const val USERS_PATH = ApiPaths.PATH_USERS
    const val INVITES_PATH = ApiPaths.PATH_INVITES
    const val SETTINGS_PATH = ApiPaths.PATH_SETTINGS
    // 标签 (#135): { 标签: [channel] }, 存账号设置, 多端同步
    const val SETTING_CHAT_TAGS = "chatTags"
    // 首页一级页面的顺序与内置页面置顶 (#139): { order: [id], pins: { id: bool } }, 同样存账号设置
    const val SETTING_HOME_TABS = "homeTabs"
    // 单聊 (#133) 与合并转发详情批量取 (#132)
    const val DMS_PATH = ApiPaths.PATH_DMS
    const val EVENTS_SEQ_PATH = ApiPaths.PATH_EVENTS_BY_SEQS
    const val BUNDLE_MAX = 100
    // 自己的消息 2 分钟内可撤回, 管理员随时 (对齐 QQ)
    const val RECALL_WINDOW_MS = 2 * 60_000L
    // 工作台按钮动作的 taskId 前缀, 与 protocol 的 BUTTON_TASK_PREFIX 一致
    const val BUTTON_TASK_PREFIX = "button:"
    const val STYLE_DANGER = "danger"
    const val STYLE_PRIMARY = "primary"
    const val ICON_ACTIVITY = "activity"
    // 这些路由动作只更新界面, 不弹通知
    val QUIET_ROUTES = setOf("silent", "digest", "aggregate", "drop")

    const val ACTION_RELOAD = "com.hengxin.aioa.RELOAD"
    // ACTION_RELOAD 的附加参数: 订阅地址变了才重新下载并重启内核
    const val EXTRA_FRESH = "fresh"
    const val ACTION_OPTIMIZE = "com.hengxin.aioa.OPTIMIZE"
    const val ACTION_WATCHDOG = "com.hengxin.aioa.WATCHDOG"
    // 设置里改了省电模式: :link 重算档位并按新间隔重排看门狗, 不重连
    const val ACTION_POWER_MODE = "com.hengxin.aioa.POWER_MODE"
    const val ACTION_PROXY_DEMAND = "com.hengxin.aioa.PROXY_DEMAND"
    const val ACTION_INSTALL_RESULT = "com.hengxin.aioa.INSTALL_RESULT"
    const val ACTION_AGENT_ACT = "com.hengxin.aioa.AGENT_ACT"
    const val ACTION_NOTICE_ACT = "com.hengxin.aioa.NOTICE_ACT"
    const val ACTION_NOTICE_DISMISS = "com.hengxin.aioa.NOTICE_DISMISS"
    const val ACTION_NOTICE_ALARM = "com.hengxin.aioa.NOTICE_ALARM"
    // 消息通知上的回复与标为已读 (#322); 回复输入框的字段名
    const val ACTION_MSG_REPLY = "com.hengxin.aioa.MSG_REPLY"
    const val ACTION_MSG_READ = "com.hengxin.aioa.MSG_READ"
    const val MSG_REPLY_FIELD = "reply"
    // 手机感知 (#223): 进出围栏, 通知里不允许, 允许后重新注册; GET sense 取要求; 通知 "允许" 带插件 id 打开 App
    const val ACTION_SENSE_FENCE = "com.hengxin.aioa.SENSE_FENCE"
    const val ACTION_SENSE_DENY = "com.hengxin.aioa.SENSE_DENY"
    const val ACTION_SENSE_SYNC = "com.hengxin.aioa.SENSE_SYNC"
    const val SENSE_API = ApiPaths.PATH_SENSE
    const val EXTRA_SENSE_ALLOW = "senseAllow"
}
