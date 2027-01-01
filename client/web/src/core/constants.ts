// 本地存储键
export const STORAGE_REFRESH = "aioa.refresh";
export const STORAGE_DEVICE = "aioa.device";
export const STORAGE_HINT_APK = "aioa.hint.apk";
export const STORAGE_HINT_FROZEN = "aioa.hint.frozen";
export const STORAGE_PANE = "aioa.pane";
export const STORAGE_CHAT_LIST_W = "aioa.chatListW";
export const STORAGE_APPEARANCE = "aioa.appearance";
// 主题合成结果 (两种模式各一份), index.html 首屏脚本读同名键先写上, 不闪
export const STORAGE_THEME = "aioa.theme";
// 会话列表没拖过时的宽: 1280 宽约 270, 1440 约 300, 1600 以上 320
export const CHAT_LIST_CSS = "clamp(260px, calc(18vw + 40px), 320px)";

// 设备 id 前缀: android 开头的走 ACK 与厂商推送, web- 开头的走 Web Push (页面开着时不发)
export const DEVICE_PREFIX = "web-";
export const PLATFORM_WEB = "web";

export const HEARTBEAT_MS = 25_000;
// 心跳超时由页面主动断开时用的关闭码 (应用自定义段 4000-4999)
export const HALF_DEAD_CLOSE = 4000;
export const RECONNECT_MIN_MS = 1_000;
export const RECONNECT_MAX_MS = 30_000;
// 页面都在后台时断线重连的退避上限 (#1301): 回到前台会立刻连, 后台不必追得那么紧
export const RECONNECT_HIDDEN_MAX_MS = 300_000;
// 回到前台探活: 发 ping 后这么久没任何回音就当连接已死, 重建
export const PROBE_MS = 3_000;
// 访问令牌提前这么久换新, 避免请求途中过期
export const REFRESH_EARLY_MS = 60_000;
// 群历史一页 (#1326): 服务端只回群流 (stream=1), 一页 20 条都是能显示的, 一次上滑一个请求
export const PAGE_SIZE = 20;
export const RECENT_SIZE = 300;

export const MEMO_GROUP = "备忘";
export const APK_URL = "https://github.com/HengXin666/HX-AIOA/releases/latest";
export const VERSION_URL = "/version.json";
// 外链一律新标签页打开, 不带来源也不让新页面拿到 window.opener
export const EXTERNAL = { target: "_blank", rel: "noopener noreferrer" } as const;

// 外壳内容区: 皮肤的画布浮在侧栏底上, 加一圈描边
// 外壳稳定区域 (方案 v5 2.6): data-hx-region 是对插件与主题文档化的稳定接口, HX-UI 材质 (data-material) 也按它挑元素
export const HX_REGIONS = ["window", "sidebar", "topbar", "sheet", "rail", "composer", "dialog", "popover"] as const;
export type HxRegion = (typeof HX_REGIONS)[number];
export const hxRegion = (r: HxRegion) => ({ "data-hx-region": r });
export const SHELL_INSET = "md:peer-data-[variant=inset]:border";

// 断点 (px): 与 docs/design/web-arch.md 第 4 节一致
export const BP_WIDE = 1280;
export const BP_MID = 720;

export const TXT_EMPTY_CHATS = "还没有会话";
export const TXT_PICK_CHAT = "选一个会话开始";
export const TXT_NETWORK = "连不上服务端";

// W2: 连接共享, 缓存, 消息
export const LOCK_LEADER = "aioa.link.leader";
export const LOCK_TAB_PREFIX = "aioa.link.tab.";
export const LOCK_REFRESH = "aioa.refresh";
export const CHANNEL_LINK = "aioa.link";
// 页面等令牌的上限; 超时当作没登录, 按断线处理
export const TOKEN_WAIT_MS = 10_000;
export const CACHE_DB = "aioa";
export const CACHE_KEEP = 100;
export const CACHE_WRITE_DELAY_MS = 800;
export const CACHE_FEED = "feed";
// 外部链接胶囊 (#1852) 的本机标题: 打开过的 GitHub 页里的 PR / issue / 提交 / 运行标题, 按账号存 IndexedDB kv, 不为它发请求
export const CACHE_EXT_TITLES = "extlink";
export { SEND_TIMEOUT_MS } from "@hx-aioa/protocol";
// 只有附件的消息的正文 (与安卓 FILE_TEXT_PREFIX 同)
export const FILE_TEXT_PREFIX = "[文件] ";
export const READ_DELAY_MS = 1_500;

// W4: 图表与资源
export const LIVE_DRAW_GAP_MS = 1_000;
export const METRIC_KEEP = 1_440;
export const LIVE_WINDOW_MS = 5 * 60_000;

export const TXT_NOT_FOUND = "没有找到";
export const TXT_RETRY = "重试";
export const TXT_LOAD_MORE = "加载更多";

// 日期时间显示的区域设置
export const LOCALE = "zh-CN";

// 任务与 Agent 栏 (对照安卓 FeedState / AgentPage)
export const LAYER_MAX = 20;
export const AID_LENGTH = 16;
export const ACT_QUEUED = "queued";
export const HARNESS = "agent harness";
export const TXT_ACT_OFFLINE = "未连接服务端, 操作没有发出";
export const TXT_ACT_QUEUED = `${HARNESS} 离线, 已排队, 上线后送达`;
export const TXT_ACT_FAILED = "操作失败";
// 群主用群密钥接入的 Agent (Agent 助理模式) 在界面上的统称 (#399 主人定名 "云 Agent"; 安卓 Constants.CLOUD_AGENT 跟进); 另一种是成员的本地 Agent (ui/chat/agent-kinds.ts)
export const CLOUD_AGENT_LABEL = "云 Agent";
// 计数, 用量, 占比的走势从 0 起 (HX-UI 2.27.0 起 AreaTrend / Sparkline 默认按数据范围取下限)
export const CHART_FROM_ZERO = [0, "auto"] as const;
