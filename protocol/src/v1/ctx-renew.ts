import { PATH_CTX } from "./ctx";

// 自动重接审计 (#2142, #2107 遗留): 调度复用旧接入进新议题或需重接时, 服务端收回旧令牌 oldGid 并新接 newGid, 每次落一行
// GET 列颁发人的记录 (新的在前), ?gid= 按旧或新令牌 id 过滤, ?limit= 默认 50 最多 200; 要 dispatch
export const PATH_CTX_AGENTS_RENEWED = `${PATH_CTX}/agents/renewed`;
// 新接没成时 newGid 为空, ok 为假, error 是原因; room / topic 新范围, fromTopic 旧接入所在议题, why 触发原因, accountId 是 Agent 的网关账号
export type CtxRenewAudit = { at: number; uid: string; oldGid: string; newGid: string; gateway: string; agentId: string; accountId: string; name: string; room: string; topic?: number; fromTopic?: number; why: string; ok: boolean; error?: string };
export type CtxRenewList = { renewed: CtxRenewAudit[] };
