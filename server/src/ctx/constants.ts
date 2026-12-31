import { CTX_CID_MAX } from "@hx-aioa/protocol";
// 外接令牌 (#266) 服务端常量
export const CTX_RATE_PER_MIN = 120;
export const CTX_USED_GAP_MS = 10 * 60_000;
// 最近使用只在内存按 10 分钟走, 令牌行里的旧于 6 小时才重写 (#1400), 其间靠每小时的快照带
export const CTX_USED_PERSIST_MS = 6 * 3_600_000;
export const CTX_PREFIX_SHOWN = 8;
export const CTX_TEXT_MAX = 8000;
export const CTX_MAX_CHARS_CAP = 8000;
export const CTX_CHAIN_DEPTH = 10;
// 机器人之间的接力深度上限 (#321); 上一跳按送达记录与 cause 接上 (#330)
export const CTX_HOP_MAX = 4;
export const CTX_AROUND_DEFAULT = 5;
export const CTX_AROUND_MAX = 30;
export const CTX_REPLY_SCAN = 2000;
export const CTX_BUNDLE_MAX = 100;
export const CTX_SEARCH_DAYS = 30;
// search 单独限流, 每次最多读这么多行, 各群分页从小到大
export const CTX_SEARCH_SCAN = 2000;
export const CTX_SEARCH_PER_MIN = 10;
export const CTX_SEARCH_PAGE_MIN = 10;
export const CTX_SEARCH_PAGE_MAX = 200;
export const CTX_LISTEN_SCAN = 2000;
export const CTX_WS_BACKLOG = 20;
export const CTX_WS_TAG_PREFIX = "ctx:";
export const CTX_WS_DEVICE = "ctx";
export const CTX_REVOKED_CODE = 4401;
export const DAY_MS = 86_400_000;
export const HOUR_MS = 3_600_000;
export const SECOND_MS = 1000;
// Worker 代等连不上 DO 的 WS 时最多睡多久再问 (#2003): 不随 wait 拉到 55 秒, 降级时消息最多晚 25 秒同改前
export const HELD_NO_WS_MS = 25 * SECOND_MS;
export const NEG = "-";
export const LIST_SEP = ",";
export const HEADER_UPGRADE = "Upgrade";
export const UPGRADE_WS = "websocket";
export const TEXT_PLAIN = "text/plain; charset=utf-8";
export const NEWEST = "newest";

export const ERR_CTX_TOKEN = "外接令牌无效或已过期";
/** 403 说清缺哪项权限与怎么拿 (#998)。 */
export const errCtxPermMissing = (perm: string) => `外接令牌缺少 ${perm} 权限: 请颁发人给这把令牌加上 ${perm}, 或换一把有 ${perm} 的令牌 (hxaioa ctx me 看本令牌权限)`;
export const ERR_CTX_ROOM = "群不在外接令牌的范围内, 或已关闭外接";
// 跨群读防泄漏 (#723)
export const ERR_CTX_TASK_ROOM = "--task 的群不在这把令牌的范围内";
export const ERR_SCOPE_READ_OFF = "群主关掉了范围 Agent 读本群, 其他群里的任务读不到这个群";
export const scopeLeak = (task: string, room: string): string => `群「${task}」里有人看不到群「${room}」, 不能把它的内容带进去`;
export const ERR_CTX_GONE = "消息不存在";
export const ERR_CTX_NAME_TAKEN = "已有同名的外接令牌";
export const ERR_CTX_SCOPE = "范围不合法或看不到";
// #1212: 只有接入它的人本人能改它的范围与权限
// #1212: 开通工作区要接入人单独打开
export const ERR_WS_GRANT_NO_HXOA = "接入人没启用 hxoa 插件, 没有工作区可转授";
export const ERR_PROVISION_PERM = "接入人没给你开通工作区的权限 (provision), 请他在群资料 → 管理 → 权限里勾上";
export const ERR_RECONFIGURE_ISSUER = "只有接入它的人能改它的范围与权限";
export const ERR_CTX_PERMS = "权限需为 read / listen / send / dispatch / register 的非空组合";
// #882: 改权限时切点 agent.grant.scope 收掉了要的那几项 (如 Hark 只留读与发)
export const ERR_CTX_PERMS_NARROWED = "这个 Agent 不能有这些权限";
export const ERR_CTX_KIND = "种类需为 local / cloud-user 之一";
export const ERR_CTX_PRODUCT = "产品不认识, 可选值见协议 CTX_PRODUCTS (本地 Agent) 与 CLOUD_PRODUCTS (云 Agent)";
export const ERR_CTX_FILTER = "过滤器不存在";
export const ERR_CTX_FILTER_BAD = "过滤器格式不合法";
export const ERR_CTX_FILTER_USED = "过滤器还被外接令牌引用";
export const ERR_CTX_TEXT = `正文需为 1 到 ${CTX_TEXT_MAX} 字`;
export const ERR_CTX_REPLY = "被引用的消息不存在";
export const ERR_CTX_CAUSE = "cause 需为触发这条回帖的消息 seq";
export const ERR_CTX_CID = `cid 需为 1 到 ${CTX_CID_MAX} 字的字符串`;
export const ERR_CTX_ANCHOR = "anchor 需为 newest, 消息 seq 或时间";
export const ERR_CTX_MENTION = "mention 需为 {mode: self | all} 或 {mode: list, users: 账号 id 列表}";
export const ERR_AVATAR_MISSING = "头像不存在, 先上传";
export const ERR_CTX_WORKSPACE = "workspace 只能是 true / false";
export const ERR_CTX_NO_WORKSPACE = "这里接不了工作区: 没有可用的工作区映射, 先在项目, 域或群的设置里建一条";
export const ERR_CTX_NO_SESSION = "这个 Agent 没有可派活的会话: 只有经工作区映射接入的云 Agent 有";
// 自动接入 (#645): 网关送不到时的报错前缀与发过去的对话标题
export const ERR_CTX_DELIVER = "网关没送到";
export const ERR_CTX_RESET_OWNER = "只有接入它的人能重置";
export const ERR_CTX_RESET_BRIDGE = "只有接了网关账号的桥接 Agent 能重置";
// 结议题时议题里的 Agent (#881)
export const ERR_CTX_RELEASE_ACTION = "action 只能是 revoke (一起删除) 或 room (回到群里)";
export const ERR_CTX_RELEASE_SCOPE = "它不是接在议题里的 Agent";
export const ERR_CTX_RELEASE_WHO = "只有接入它的人或群主能处理";
export const ERR_CTX_TASK = "任务要是一段文字";
export const ERR_TARGET_SHAPE = "接入目标要给网关与 Agent";
export const ERR_TARGET_KIND = "这种 Agent 不能经网关直送, 只能复制一句话";
export const connectDeliverTitle = (name: string) => `接入 ${name}`;
export const ERR_CTX_NO_GATEWAY = "没有可用的云 Agent 网关: 先在云 Agent 页接入它所在的网关";
export const ERR_CTX_NO_OWNER = "还没有主人账号, 发出的外接令牌用不了。先注册主人账号再颁发";
// #1636 调度接人默认带工作区: 只读要明说, 带不上当场拦
export const ERR_BRIDGE_READONLY = "不带工作区接进来的人连不上工作区, 开不了单也推不了分支; 只想让它只读看看, 请求体写 readonly: true (命令行 --readonly) 明确确认";
export const ERR_BRIDGE_NO_WS = "工作区没接上, 没接人: 接进来的人连不上工作区, 开不了单也推不了分支";
// 无人干活对账的送达簿 (#1918) 在 DO KV 的键; 本地影子换人 (#2492) 冷启动从这里回填, 放这里免得人员池 (Worker 也打包) 引入对账模块
export const IDLE_LOG_KEY = "idle_watch_log";
