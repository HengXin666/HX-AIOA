import { API_V1 } from "./constants";

// 本分支服务端已实现的 HTTP 路径, 带 {x} 的段由调用方替换 (记得 encodeURIComponent)
export const PATH_EVENTS = `${API_V1}/events`;
export const PATH_EVENT_RESOLVE = `${API_V1}/events/{id}/resolve`;
// PATH_EVENT_BY_SEQ 的 DELETE ?mode=recall|delete: 撤回或删除一条消息, 留墓碑同步各端
export const QUERY_MODE = "mode";
// 墓碑保留天数: 比这更久没上线的设备重连时整体重拉
export const TOMBSTONE_KEEP_MS = 30 * 86_400_000;
export const PATH_EVENT_ACTIONS = `${API_V1}/events/{id}/actions`;
export const PATH_REPORTS = `${API_V1}/reports`;
export const PATH_EVENT_GROUPS = `${API_V1}/event-groups`;
export const PATH_MESSAGES = `${API_V1}/messages`;
export const PATH_OVERVIEW = `${API_V1}/overview`;
// 总览只读令牌 (#1115 P2)
export const PATH_OVERVIEW_TOKEN = `${API_V1}/overview/token`;
export const PATH_CTX_OVERVIEW_TOKEN = `${API_V1}/ctx/overview/token`;
export const PATH_METRICS_LATEST = `${API_V1}/metrics/latest`;
export const PATH_RULES = `${API_V1}/rules`;
export const PATH_RULES_ORDER = `${API_V1}/rules/order`;
export const PATH_RULES_TEST = `${API_V1}/rules/test`;
export const PATH_SETTINGS = `${API_V1}/settings`;
// Web 页面启动窗口内的 GET 带启动头, Worker 只对带它的设置, 贡献点, 成员读走边缘缓存 (#2140)
export const EDGE_BOOT_HEADER = "X-Aioa-Boot";
export const EDGE_BOOT_MS = 10_000;
export const PATH_KEYS = `${API_V1}/keys`;
export const PATH_SOURCES = `${API_V1}/sources`;
export const PATH_INTEGRATIONS = `${API_V1}/integrations`;
export const PATH_SOURCE_TYPES = `${API_V1}/source-types`;
export const PATH_HOOKS = `${API_V1}/hooks`;
export const PATH_AGENTS = `${API_V1}/agents`;
export const PATH_AGENT_REGISTER = `${API_V1}/agent/register`;
export const PATH_AGENT_TASKS = `${API_V1}/agent/tasks`;
export const PATH_AGENT_ACTIONS = `${API_V1}/agent/actions`;
export const PATH_TASKS = `${API_V1}/tasks`;
export const PATH_GITHUB_REPOS = `${API_V1}/github/repos`;
export const PATH_GITHUB_REPO = `${API_V1}/github/repos/{owner}/{name}`;
export const PATH_GITHUB_SYNC = `${API_V1}/github/sync`;
export const PATH_GITHUB_AVAILABLE = `${API_V1}/github/available`;
export const PATH_GITHUB_TRACKED = `${API_V1}/github/tracked`;
export const PATH_GITHUB_ACTIVITY = `${API_V1}/github/activity`;
export const PATH_GITHUB_DAILY = `${API_V1}/github/daily`;
export const PATH_GITHUB_HEATMAP = `${API_V1}/github/heatmap`;
export const PATH_GITHUB_TREND = `${API_V1}/github/trend`;
export const PATH_GITHUB_BRANCHES = `${API_V1}/github/branches`;
export const PATH_GITHUB_HISTORY = `${API_V1}/github/repos/{owner}/{name}/history`;
// Actions 额度 (#766): 本月全局与分仓库, 服务端缓存 1 小时, fresh=1 最快 5 分钟刷新一次
export const PATH_GITHUB_QUOTA = `${API_V1}/github/quota`;
// #189: 每个账号自己的 GitHub 令牌 (GET 状态 / PUT 绑定或改展示开关 / DELETE 解绑), 永不回显明文
export const PATH_ME_GITHUB = `${API_V1}/me/github`;
// #189: 个人信息页, 主人和成员都能看任一账号
export const PATH_USER_PROFILE = `${API_V1}/users/{id}/profile`;
// #465: 一批账号的头像 (?ids=a,b), 只回有头像的, 可见范围同个人信息页; 没打开过的群里的人也画得出真头像
export const PATH_USER_FACES = `${API_V1}/users/faces`;
export const QUERY_IDS = "ids";
export const USER_FACES_MAX = 100;
export type UserFaces = { faces: Record<string, string> };
export const PATH_FILES = `${API_V1}/files`;
// 迁移任务 (主人): GET 状态, POST { to } 开始, DELETE 停止
export const PATH_FILES_MIGRATE = `${API_V1}/files/migrate`;
export const PATH_FILE = `${API_V1}/files/{id}`;
export const PATH_FILE_LINK = `${API_V1}/files/{id}/link`;
// 字节上传 / 下载: Worker 凭票据直接读写 R2
export const PATH_FILE_DATA = `${API_V1}/files/{id}/data`;
// 分片上传 (超过 95 MB, 走 Drive): 字节由 Worker 凭票据转给 Drive; 全部传完后提交
export const PATH_FILE_CHUNK = `${API_V1}/files/{id}/chunk`;
export const PATH_FILE_COMMIT = `${API_V1}/files/{id}/commit`;

export const QUERY_KIND = "kind";
export const QUERY_BEFORE = "before";
// unreadAfter=<已读 seq>: 群消息翻页时一并报这一页之前的未读条数 (ChatPage.unreadBefore)
export const QUERY_UNREAD_AFTER = "unreadAfter";
// slim=1: 去掉 data.html (换成 htmlBytes), 给只看文字的 Agent 省流量
export const QUERY_SLIM = "slim";
// stream=1: 群消息翻页只要群流 (议题卡, 结论, 普通消息), 不含发进议题的消息; 未读也只数群流 (#1326)
export const QUERY_STREAM = "stream";
export const QUERY_STATE = "state";
export const QUERY_AGENT = "agent";
export const QUERY_SUBJECTS = "subjects";
export const PATH_SPACES = `${API_V1}/spaces`;
export const PATH_SPACE = `${API_V1}/spaces/{id}`;
export const PATH_SPACE_STATE = `${API_V1}/spaces/{id}/state`;
export const PATH_SPACE_DATA = `${API_V1}/spaces/{id}/data`;
// 工作台按钮动作的 taskId 前缀: button:<spaceId>:<itemId>
export const BUTTON_TASK_PREFIX = "button:";

// 账号 (§1): 初始化, 登录, 我, 邀请, 用户管理, 群组, 审计
export const PATH_SETUP = `${API_V1}/setup`;
export const PATH_AUTH_LOGIN = `${API_V1}/auth/login`;
export const PATH_AUTH_REFRESH = `${API_V1}/auth/refresh`;
export const PATH_AUTH_LOGOUT = `${API_V1}/auth/logout`;
export const PATH_JOIN = `${API_V1}/join`;
export const PATH_ME = `${API_V1}/me`;
export const PATH_ME_PASSWORD = `${API_V1}/me/password`;
// 群或域的提醒 (#259): body 为 NotifyPut
export const PATH_ME_NOTIFY = `${API_V1}/me/notify`;
// 安卓按段拼 listOf(前缀, id); 服务端只有 /me/devices/{id}
export const PATH_ME_DEVICES_ROOT = `${API_V1}/me/devices`;
// ctx.ts 的 PATH_CTX_FILE 去掉 /{id} (ctx.ts 行数棘轮满了放这里)
export const PATH_CTX_FILE_ROOT = `${API_V1}/ctx/file`;
// 项目, 工作区, 收藏 (#1194 H7: 从 server/src/projects/constants.ts 挪来, 安卓同源)
export const PATH_WORKSPACES = `${API_V1}/workspaces`;
export const PATH_PROJECTS = `${API_V1}/projects`;
export const PATH_PROJECT_STARS = `${API_V1}/stars`;
export const PATH_ME_DEVICE = `${PATH_ME_DEVICES_ROOT}/{id}`;
export const PATH_INVITES = `${API_V1}/invites`;
export const PATH_USERS = `${API_V1}/users`;
export const PATH_USER = `${API_V1}/users/{id}`;
export const PATH_USER_APPROVE = `${API_V1}/users/{id}/approve`;
export const PATH_GROUPS = `${API_V1}/groups`;
export const PATH_GROUP = `${API_V1}/groups/{id}`;
export const PATH_AUDIT = `${API_V1}/audit`;
export const PATH_PROBES = `${API_V1}/probes`;
// Agent GUI (#126): 给已装主机的 key 补 scope (目前只认 probe:agent), {id} = 主机 subject 或 key id
export const PATH_PROBE_SCOPE = `${API_V1}/probes/{id}/scope`;
// #184: DELETE 删除主机 (吊销这台主机的 key, 断开探针, 清掉离线卡片); {id} = 主机 subject
export const PATH_PROBE = `${API_V1}/probes/{id}`;
// #184: POST 让在线探针自更新 (重新下载探针文件并重启)
export const PATH_PROBE_UPDATE = `${API_V1}/probes/{id}/update`;
// POST {on}: 探针自动更新开关 (开着的主机版本落后时, 上线就自动远程更新)
export const PATH_PROBE_AUTO = `${API_V1}/probes/{id}/auto`;
export const PATH_SHELL_TICKET = `${API_V1}/shell/ticket`;
export const PATH_CF_USAGE = `${API_V1}/cf/usage`;
export const PATH_CF_ZONES = `${API_V1}/cf/zones`;
export const PATH_CF_STORAGE = `${API_V1}/cf/storage`;
// SQL 计量 (#169): 当天按 "入口 + 语句" 的行读写, ?prev=1 取前一天
export const PATH_CF_SQL = `${API_V1}/cf/sql`;
// 按接口 (#1504): 今天的入口计量 + VPS 归档的小时桶, ?days=1|7
export const PATH_CF_ENDPOINTS = `${API_V1}/cf/endpoints`;
// CF 用量每日记录与预算对照 (#169), ?days= 默认 30
export const PATH_CF_HISTORY = `${API_V1}/cf/history`;
// Web Push (W3): 取 VAPID 公钥; 每个 Web 设备 PUT 订阅 / DELETE 取消
export const PATH_WEBPUSH_KEY = `${API_V1}/webpush/key`;
export const PATH_DEVICE_WEBPUSH = `${API_V1}/devices/{device}/webpush`;
