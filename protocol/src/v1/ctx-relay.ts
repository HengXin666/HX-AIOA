// 监听与巡检读的 VPS 读副本 (#1409, #1405 P1): Hub 经一条 relay 模式的全局流 WS 把按令牌过滤后的帧推给 hxoad,
// hxoad 存副本, 给 CLI 同形的只读接口; CLI 启动问一次 "直连谁" (本文件 PATH_CTX_RELAY), 缓存到过期, 不通回落 CF
// 契约全文 docs/api/ctx-relay.md; 改动两边 (这里与 hxoa 仓库) 一起改
import { API_V1 } from "./constants";

export const PATH_CTX_RELAY = `${API_V1}/ctx/relay`;
// 直连谁的缓存期: 过期或所有主机都不通才再问
export const CTX_RELAY_TTL_S = 86_400;

export type CtxRelayHost = { name: string; base: string };
export type CtxRelayReply = { hosts: CtxRelayHost[]; ttlS: number };

// hxoad 上的同形路径: Hub 的 /api/v1/ctx/<x> 换成 /v1/aioa/ctx/<x>, 查询参数与回应同 Hub
export const CTX_RELAY_PREFIX = "/v1/aioa";
export const ctxRelayPath = (hubPath: string): string => CTX_RELAY_PREFIX + hubPath.slice(API_V1.length);
// 副本能答的只读接口 (GET); 其余 (写, 搜索, 文件) 一律走 CF
export const CTX_RELAY_READS = ["/ctx/listen", "/ctx/stream", "/ctx/board", "/ctx/topics", "/ctx/bridges", "/ctx/messages"] as const;
// 副本回应带这个头: hit 从副本答, miss 副本去 Hub 取了一次 (之后再读命中)
export const CTX_RELAY_HEADER = "X-Aioa-Relay";
// 副本答不了: 404 这台没有副本接口 (CLI 6 小时不再试), 409 游标早于副本起点或要截断的文本, 503 上游没连上; 都让 CLI 当次回落 CF
export const CTX_RELAY_MISS_MS = 6 * 3_600_000;
// 每次请求副本最多等多久建连 (超了 503)
export const CTX_RELAY_CONNECT_MS = 4000;

// relay 模式的流连接多推的帧: 插件数据 (看板在待办插件里), 议题, 已有消息 (改, 表情, 投票, 钉) 变了, 副本作废对应缓存 (不带内容, 下一次读再取)
// 桥接状态按 ctx_op 帧作废, 不另发
export type CtxRelayDirtyWhat = "pdata" | "topics" | "room";
export type CtxRelayDirty = { t: "ctx_relay_dirty"; what: CtxRelayDirtyWhat; room?: string; ts: number };
