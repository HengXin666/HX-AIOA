// 监听与巡检读的 VPS 读副本 (#1409, #1405 P1): Hub 经一条 relay 模式的全局流 WS 把按令牌过滤后的帧推给 hxoad,
// hxoad 存副本, 给 CLI 同形的只读接口; CLI 启动问一次 "直连谁" (本文件 PATH_CTX_RELAY), 缓存到过期, 不通回落 CF
// 契约全文 docs/api/ctx-relay.md; 改动两边 (这里与 hxoa 仓库) 一起改
import type { AgentsMirror, AgentsRead, AgentsWhole } from "./agents-mirror";
import { API_V1 } from "./constants";
import type { CtxMsg } from "./ctx";
import type { CtxOpState } from "./ctx-stream";

export const PATH_CTX_RELAY = `${API_V1}/ctx/relay`;
// 直连谁的缓存期: 过期或所有主机都不通才再问
export const CTX_RELAY_TTL_S = 86_400;

export type CtxRelayHost = { name: string; base: string };
export type CtxRelayReply = { hosts: CtxRelayHost[]; ttlS: number };

// hxoad 上的同形路径: Hub 的 /api/v1/ctx/<x> 换成 /v1/aioa/ctx/<x>, 查询参数与回应同 Hub
export const CTX_RELAY_PREFIX = "/v1/aioa";
export const ctxRelayPath = (hubPath: string): string => CTX_RELAY_PREFIX + hubPath.slice(API_V1.length);
// 副本能答的只读接口 (GET); 其余 (写, 文件) 一律走 CF。搜索与单个议题 (#21337) 存 CF 的回应, 新消息不会改结果就一直命中
// ctx/me (群议题 #22727): 存 CF 的回应, 命中时 head 补成副本见过的最新游标; 令牌, 直授工作区, 映射, 连接令牌被写时 CF 推 dirty me
// 回合结果, 引用链, 合并转发 (#1744): 存 CF 的回应, 回应头 X-Ctx-Room 给所在的群 (有任务群时不给, 副本不存); 回合结果按 dirty turn 与 ctx_op 作废
export const CTX_RELAY_READS = ["/ctx/listen", "/ctx/stream", "/ctx/board", "/ctx/topics", "/ctx/topics/{n}", "/ctx/bridges", "/ctx/messages", "/ctx/search", "/ctx/me", "/ctx/turn/{n}", "/ctx/thread/{n}", "/ctx/bundle/{n}"] as const;
// 副本回应带这个头: hit 从副本答, miss 副本去 Hub 取了一次 (之后再读命中)
export const CTX_RELAY_HEADER = "X-Aioa-Relay";
// 副本答不了: 404 这台没有副本接口 (CLI 6 小时不再试), 409 游标早于副本起点或要截断的文本, 503 上游没连上; 都让 CLI 当次回落 CF
export const CTX_RELAY_MISS_MS = 6 * 3_600_000;
// 回落原因 (#21337): CLI 读副本答不了改走 CF, 或副本自己去 Hub 取数时带上, CF 记进入口计量 (hxaioa ctx cf 里是 "· 回落 <原因>")
// CLI: 副本回的 code (relay_stale relay_down relay_unauthorized relay_not_found relay_cut), timeout, unreachable, backoff; 副本取数: miss_new miss_dirty miss_expired miss_scoped
export const CTX_RELAY_FALLBACK_HEADER = "X-Aioa-Relay-Fallback";
export const CTX_RELAY_FALLBACK_RE = /^[a-z_]{1,32}$/;
// 搜索回应带这次扫了什么 (#21337), 副本据此判一条新消息会不会改结果: end=limit|floor|budget (凑满 limit 条 / 到 30 天或群读完 / 读满 2000 行), read=读的行数,
// oldest=最早一条命中的毫秒 (过了 30 天就不再命中), scoped=1 只读议题或请求指定了 task (副本不存),
// until=有任务群时最早一个任务群到期的毫秒 (读防护随任务群变; 0 = 没有任务群, #1529), 任务群新增 CF 推 ctx_relay_dirty tasks
export const CTX_SEARCH_SCAN_HEADER = "X-Ctx-Search-Scan";
export type CtxSearchEnd = "limit" | "floor" | "budget";
export type CtxSearchScan = { end: CtxSearchEnd; read: number; oldest: number; scoped: boolean; until: number };
// 每个群的扫描 (#1529): 群:取出条数:读的行数:标记 (x 群读完, f 读到 30 天外停, l 最后一条命中所在), 逗号分隔, 群号 encodeURIComponent;
// 副本据此精确算新消息让每群多读几行, 合计不超过 2000 行才算结果不变。群太多 (超过 CTX_SEARCH_LANES_MAX) 不给, 副本不存
export const CTX_SEARCH_LANES_HEADER = "X-Ctx-Search-Lanes";
export const CTX_SEARCH_LANES_MAX = 400;
export type CtxSearchLane = { room: string; popped: number; read: number; exhausted: boolean; floor: boolean; last: boolean };
export const ctxSearchLanesText = (ls: CtxSearchLane[]): string =>
  ls.map((l) => `${encodeURIComponent(l.room)}:${l.popped}:${l.read}:${(l.exhausted ? "x" : "") + (l.floor ? "f" : "") + (l.last ? "l" : "") || "-"}`).join(",");
// 命中所在而不是任务群的群 (#1529): 有任务群时 CF 每次搜索给每个任务群记一行跨群读; 副本命中时经 relay WS 发 ctx_relay_read 让 CF 照记, 不另发请求
export const CTX_SEARCH_NOTES_HEADER = "X-Ctx-Search-Notes";
// 外接令牌读单个议题的回应带议题所在的群 (#21337), 副本按群与议题作废; 没带 (有任务群) 副本不存
export const CTX_TOPIC_ROOM_HEADER = "X-Ctx-Room";
export const ctxSearchScanText = (s: CtxSearchScan): string => `end=${s.end}; read=${s.read}; oldest=${s.oldest}; scoped=${s.scoped ? 1 : 0}; until=${s.until}`;
// 副本命中带任务群的搜索时发给 CF 的帧 (#1529, relay 连接里唯一的上行业务帧): q 原文, rooms 取自 CTX_SEARCH_NOTES_HEADER
// what (#1557): search 搜索, topic 读单个议题, messages 读群尾巴; 后两者 q 为空
export type CtxRelayReadWhat = "search" | "topic" | "messages";
export type CtxRelayRead = { t: "ctx_relay_read"; what: CtxRelayReadWhat; q: string; rooms: string[] };
// 单个议题与群尾巴 (#1557): 有任务群时给最早一个任务群到期的毫秒, 与要记跨群读的群 (议题所在或读的群不是任务群时); 副本到期作废, 命中经 ctx_relay_read 照记
export const CTX_READ_UNTIL_HEADER = "X-Ctx-Read-Until";
export const CTX_READ_NOTES_HEADER = "X-Ctx-Read-Notes";
export const CTX_RELAY_READ_ROOMS_MAX = 50;
export const CTX_RELAY_READ_Q_MAX = 500;

// 每次请求副本最多等多久建连 (超了 503)
export const CTX_RELAY_CONNECT_MS = 4000;

// relay 模式的流连接多推的帧: 插件数据 (看板在待办插件里), 议题, 已有消息的正文 (改消息, 议题卡) 变了, 副本作废对应缓存 (不带内容, 下一次读再取); 表情, 投票, 钉, 回合临时帧不推 (#1680)
// 桥接状态按 ctx_op 帧作废, 不另发
// tasks (#1529): 这把令牌的任务群可能多了 (转发或触发落库), 副本作废有任务群的搜索; scope: 令牌读得到的群变了, 副本全部作废
// row (#1529): 读得到的群里多了一条令牌看不到的群消息 (不进流), 副本搜索按群计多读的行
// me (群议题 #22727): ctx/me 取自的表 (令牌行的名字, 范围, 权限, 触发, 到期; 直授工作区, 映射, 连接令牌) 写了, 副本作废存的 ctx/me
// turn (#1744): 读得到的群里多了一条回复, seq 是它回复的那条 (回合结果的起点); 进不进流都推, 副本作废那一回合的结果与那条的引用链
export type CtxRelayDirtyWhat = "pdata" | "topics" | "room" | "tasks" | "scope" | "row" | "me" | "turn";
// 精确失效 (#1680, 可选, 旧副本不认照整群作废): room 带 seq (正文改了的那条) 与 topic (它所在的议题); topics 带 topic 表示只改了这个议题
// 新字段不能和 hxoad 帧结构里已有的键 (text cursor what room ...) 同名换类型, 否则旧版整帧解析失败
export type CtxRelayDirty = { t: "ctx_relay_dirty"; what: CtxRelayDirtyWhat; room?: string; seq?: number; topic?: number; ts: number };

// 读副本按页增量 (#1794): 议题详情与群尾巴的最新一页, 副本带 relay_model=1 且 format=json 时回应多带 relay;
// 副本存窗口 (每条 envelope 的 seq, 看得到的带原始消息), 新消息按流里的 msg 补进页尾, 超出 limit 去掉最早的一条, 照 renderCtx 渲染, 与 text 逐字节核对过才用
export const CTX_RELAY_MODEL_Q = "relay_model";
// relay_model=2 (#1794 第四片): 副本也认议题范围令牌的群尾巴页 (relay 带 topics, 只按这些议题里的消息补页); 1 只给群流与议题详情的页
export const CTX_RELAY_MODEL_TOPICS = "2";
export type CtxRelayWin = { seq: number; m?: CtxMsg };
// tz: 渲染用的时区偏移 (分钟), 不给是 renderCtx 默认的 CTX_TZ_OFFSET_MIN
// topics: 议题范围令牌读群尾巴 (#1794 第四片): 窗口是这些议题里最近 limit 条 (topicsBefore), 副本只按这些议题的流事件与 row 帧补页
// snap: 引用与合并转发摘要是消息里的快照 (令牌没有过滤规则, 读时不按原消息重算), 原消息改了不改这一页; 副本据此只在窗口里有那条时才作废 (#1794)
export type CtxRelayModel = { window: CtxRelayWin[]; limit: number; maxChars: number; budget: number; tz?: number; prefix: string; text: string; cursor?: number; topics?: number[]; snap?: true };

// 人员池镜像 (#1803): 连上与之后每次颁发人调度状态变了推一帧; mirror 为 null 是这把令牌此刻不能调度 (没 dispatch, 没开云 Agent 插件), 副本丢掉镜像;
// gw 是每个网关的直连地址 (含 /v1 前缀) 与令牌, 只留在 hxoad 取网关用, 不给 CLI
export type CtxRelayAgentsGw = { id: string; base: string; token: string };
export type CtxRelayAgents = { t: "ctx_relay_agents"; mirror: AgentsMirror | null; gw?: CtxRelayAgentsGw[]; ts: number };
// hxoad 给 CLI 的人员池副本包 (镜像 + 这次取的网关工作区 + 还没交回的补读, 见 agents-mirror.ts AgentsSrc)
export const CTX_RELAY_AGENTS_SRC = `${CTX_RELAY_PREFIX}/ctx/agents/src`;
// CLI 让 hxoad 补读单账号额度: ?wait=<毫秒>&id=<网关>:<账号> (可多个); 回 { reads: AgentsRead[] } (等到的), 晚到的 hxoad 记着
export const CTX_RELAY_AGENTS_FILL = `${CTX_RELAY_PREFIX}/ctx/agents/fill`;
// 读副本攒一批补读结果经 relay 连接交回主 DO (上行帧); 一帧最多这么多条
// notes (#2109): 新副本把命中有任务群的读攒进这一帧 (每条带读的毫秒时刻), 不再每次一帧 ctx_relay_read; 旧副本不带
export type CtxRelayNote = { what: CtxRelayReadWhat; q: string; rooms: string[]; at: number };
export type CtxRelayQuota = { t: "ctx_relay_quota"; reads: AgentsRead[]; whole?: AgentsWhole[]; notes?: CtxRelayNote[] };
export const CTX_RELAY_QUOTA_MAX = 200;

// 等待挂在副本上 (#1837): CLI 的 ctx sub / dispatch --confirm 等操作状态, ask --wait 等回复到, 先长轮询 hxoad, 不再每次开 CF 的流 WS
// hxoad 只用 relay 连接已收的帧 (连上时的 ctx_op_snap, 之后的 ctx_op 与 ctx_ask) 维护在跑回合表, 短环与回复到计数, 只在内存, 不存消息
// ops: ?cursor=<代号>.<序号>&wait&agent&room; 不带 cursor 回此刻在跑的回合 (snap) 与 cursor, 马上回; 带了等 cursor 之后的帧 (过滤后) 到 wait 秒;
// relay 连接重连过 (代号变了) 时回重连时的快照与重连前还没交出的帧, CLI 照 SubBook 对账 (同 WS 断线语义, 断线期间的帧不补)
export const CTX_RELAY_OPS = `${CTX_RELAY_PREFIX}/ctx/ops`;
export type CtxRelayOpsReply = { snap?: CtxOpState[]; ops: CtxOpState[]; cursor: string };
// dispatch/<messageId>?wait&n&gen: 这条 ask 的回复到帧数 (按 bareId 认) 大于 n 时回 asked: true, 到点回 asked: false; gen 和此刻的连接代号不同 (重连过) 也回 asked: true 让 CLI 去 CF 对账一次
// 回复正文仍由 CLI 去 CF 取 (GET /api/v1/ctx/dispatch/<id>), Hub 是真源
export const CTX_RELAY_DISPATCH = `${CTX_RELAY_PREFIX}/ctx/dispatch`;
export type CtxRelayAskReply = { asked: boolean; n: number; gen: number };
// 副本答不了等待时的回落码 (409): relay_filter (带过滤而 ctx.stream.op / ctx.stream.ask 有非 core 切面), relay_stale (cursor 早于短环)
// 等待的调用方 (#1837 第 0 步): CLI 开 CF 流 WS 或取回复时带, CF 计量入口名多一段 " · <调用方>", 认不出的不记
export const CTX_WAIT_CALLER_HEADER = "X-Aioa-Caller";
export const CTX_WAIT_CALLERS = ["sub", "confirm", "ask", "await", "watch"] as const;
export type CtxWaitCaller = (typeof CTX_WAIT_CALLERS)[number];
