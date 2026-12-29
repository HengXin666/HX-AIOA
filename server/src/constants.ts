export const HUB_NAME = "main";
export const OWNER_ID = "owner";
export const DEFAULT_TZ = "Asia/Shanghai";

export const FALLBACK_DELAY_MS = 1500;
export const HISTORY_DEFAULT_LIMIT = 100;
export const HISTORY_MAX_LIMIT = 500;
export const MAX_TEXT_LENGTH = 8000;
export const RECENT_SCAN = 300;
// 发送超时重发沿用原 cid, 这个窗口内同来源同群同 cid 只存一条
export const CID_DEDUPE_MS = 10 * 60_000;
// ev 表补 cid 列时回填的最近条数 (#330)
export const CID_BACKFILL = 1000;
export const OVERVIEW_SCAN = 1000;
// 指标最新值每个主体最多每 30 分钟落一次库, 读时内存优先 (#1400)
export const METRIC_PERSIST_MS = 30 * 60_000;
// 探针自动更新: 同一台主机两次自动更新至少隔这么久 (新版自检不过时不反复重发)
export const PROBE_AUTO_RETRY_MS = 6 * 3600_000;
// 安卓后台常驻连接的设备 id 前缀: 只收消息与通知, 不收 "谁在监听 / 输入" 这类界面帧, 免得空推唤醒手机
export const BG_DEVICE_PREFIX = "android-link-";

export const KEY_PUSH_TOKEN = "pushToken";
export const KV_RULES = "rules";
export const KV_SETTINGS = "settings";
export const KV_SPACES = "spaces";
export const KV_TIMERS = "timers";
export const KV_AGG_PREFIX = "agg:";
export const TIMER_FALLBACK = "fallback";
export const TIMER_AGG_PREFIX = "agg:";
// 旧的进度卡补落闹钟 (#1043 #1166): #1350 起不再排, 只为到点丢掉部署前排下的
export const TIMER_CARD_PREFIX = "card:";
export const TIMER_PROMPT_PREFIX = "prompt:";

export const DEFAULT_RATE_PER_MIN = 120;
export const KEY_PREFIX_SHOWN = 8;
export const WEBHOOK_SECRET_PREFIX = "whs_";
export const MAX_SETTING_BYTES = 16_000;
export const MAX_SETTING_KEYS = 64;
export const MAX_USER_RULES = 100;

export const AGENT_ONLINE_MS = 120_000;
// 派生的最近出现/活跃时间只留内存, 库里的旧于 6 小时才落一次 (#1400), 读时合进内存值
export const AGENT_SEEN_PERSIST_MS = 6 * 3600_000;
export const AGENT_ACTIVE_PERSIST_MS = AGENT_SEEN_PERSIST_MS;
export const ACTION_QUEUE_MS = 24 * 3600_000;
export const PROGRESS_PERSIST_MS = 30_000;
export const TASK_LOG_LIMIT = 500;
export const TASK_ENVELOPE_PREFIX = "t_";

export const SRC_API_DEFAULT = "api";
export const SRC_SYSTEM = "system";
export const UNKNOWN_DEVICE = "unknown";
export const PROTO_LEGACY = "legacy";
export const PROTO_V1 = "v1";

export const HEADER_AUTH = "Authorization";
export const BEARER_PREFIX = "Bearer ";
export const CONTENT_TYPE_JSON = "application/json; charset=utf-8";
export const HEADER_CONTENT_TYPE = "Content-Type";

export const CODE_BAD_REQUEST = "bad_request";
export const CODE_UNAUTHORIZED = "unauthorized";
export const CODE_FORBIDDEN = "forbidden";
export const CODE_NOT_FOUND = "not_found";
export const CODE_CONFLICT = "conflict";
export const CODE_PLUGIN_CONFLICT = "plugin_conflict";
export const CODE_NEED_CONFIRM = "need_confirm";
export const CODE_EXPIRED = "expired";
export const CODE_RATE_LIMITED = "rate_limited";
export const CODE_NOT_CONFIGURED = "not_configured";

export const ERR_UNAUTHORIZED = "未授权";
export const ERR_FORBIDDEN = "没有权限";
export const ERR_NOT_FOUND = "路径不存在";
export const ERR_NO_RESOURCE = "资源不存在";
export const ERR_BAD_CHANNEL = "群名不合法";
// 单聊 (#133) 的限制: 后面接 "接入 Agent" / "邀请" / "加人" 等
export const ERR_DM = "单聊不能";
// 账号自己的通知群 (#200) 同样不能加人, 邀请, 接入 Agent
export const ERR_SELF_ROOM = "个人通知群不能";
export const ERR_BAD_FRAME = "无法解析的帧";
export const ERR_BAD_BODY = "消息体格式错误";
export const ERR_BAD_JSON = "请求体必须是 JSON";
export const ERR_TOO_LONG = "消息过长";
export const ERR_NEED_WS = "需要 WebSocket 升级请求";
export const ERR_RATE = "超过每分钟限速";
export const ERR_NEED_SECRET = "服务端未设置 TOKEN_SECRET";
export const ERR_BAD_SIGNATURE = "签名校验失败";

export const PUSH_TITLE = "HX-AIOA";
export const MIPUSH_ENDPOINT = "https://api.xmpush.xiaomi.com/v3/message/regid";
export const WXPUSHER_ENDPOINT = "https://wxpusher.zjiecode.com/api/send/message";

export const NORMAL_CLOSE = 1000;
export const NO_STATUS_CLOSE = 1005;
export const ABNORMAL_CLOSE = 1006;

export const GET = "GET";
export const POST = "POST";
export const PUT = "PUT";
export const PATCH = "PATCH";
export const DELETE = "DELETE";

export const GITHUB_KEEP = 30;
export const GITHUB_SYNC_RUNS = 10;
export const GITHUB_SYNC_MAX_REPOS = 10;
export const GITHUB_PAGE_SIZE = 100;
export const GITHUB_API = "https://api.github.com";
export const GITHUB_USER_AGENT = "HX-AIOA";
export const GITHUB_SUBJECT_PREFIX = "github:";
export const GITHUB_WEB = "https://github.com";
export const KV_GITHUB_SYNCED = "githubSyncedAt";
// 各仓库最近一次 webhook 与定时全量同步的时间 (#1190, webhook 健康时跳过定时同步)
export const KV_GITHUB_HOOK_SEEN = "github_hook_seen";
export const KV_GH_HOOK_SEEN = "gh_hook_seen";
// 关联了 issue 的待办快照与当时的待办 rev (#1405 P3)
export const KV_GH_TODO_LINKED = "gh_todo_linked";
export const KV_GITHUB_PICKS = "githubPicks";
export const KV_GITHUB_LOGIN = "githubLogin";
// 解析规则变化时换键名, 让下一次同步重新拉全量并改写旧行
export const KV_GITHUB_ACTIVITY_ETAG = "githubActivityEtag:2";
export const KV_GITHUB_ACTIVITY_SYNCED = "githubActivitySyncedAt";
// 提交热力图 (#134): 每天 cron 累计的 { days: 日期 -> 提交数, updated }, 一行
export const KV_GITHUB_HEATMAP = "githubHeatmap";
// 走势快照的分块目录 (不再写 gh_trend 表), 关注仓库目录 (定时同步不整表读 gh_repo)
export const KV_GITHUB_TREND_IDX = "githubTrendIdx";
export const KV_GITHUB_REPO_IDX = "githubRepoIdx";
export const ERR_NO_GITHUB_TOKEN = "服务端没有配置 GITHUB_TOKEN";
export const GITHUB_ADAPTER = "github";

// 群键规则与安卓端 groupKey() 一致: 有 channel 用 channel, 本机发的归备忘, 否则按来源名
export const MEMO_GROUP = "备忘";
export const DEVICE_PREFIX = "android";
export { USER_SOURCE_PREFIX } from "@hx-aioa/protocol";
// 没有账号 (旧的 AUTH_TOKEN 连接) 时人发消息的显示名
export const OWNER_NAME = "主人";

// 免费计划每日 Worker 请求额度 (CF 额度卡与站点占比共用)
export const WORKER_DAY_LIMIT = 100_000;
// 免费计划每日 SQLite 行写入 / 行读取额度, DO 与 D1 各一份
export const ROWS_WRITE_DAY_LIMIT = 100_000;
export const ROWS_READ_DAY_LIMIT = 5_000_000;
// 定时清理每轮每张表最多删这么多行 (#1470), 剩下的下一轮接着删, 单轮写量不再随积压变大
export const PRUNE_BATCH = 100;
// 仓库详情里最多留几个活跃分支
export const GITHUB_BRANCHES = 8;

// 云 Agent skill 化 (protocol agent-skill.ts)
export const CODE_SKILL_EXPIRED = "skill_major_expired";
export const QUERY_BRIEF = "brief";
export const QUERY_START = "start";
export const QUERY_MEMORY = "memory";
// GET next?update=1: hxaioa update 用, 大版本过了兼容期也给简报 (#166)
export const QUERY_UPDATE = "update";
export const FLAG_ON = "1";
export const DAY_MS = 86_400_000;
// 主机磁盘提醒 (铃铛): 到 90% 开一条, 回落到 85% 以下才闭环, 中间来回不重复发
export const HOST_DISK_HOT = 90;
export const HOST_DISK_OK = 85;
