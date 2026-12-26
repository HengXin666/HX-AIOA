import { PATH_CTX, PATH_CTX_GRANT, type CtxGrant, type CtxWsItem } from "./ctx";

// 取消重开 (#1821): 连不上工作区的桥接 Agent 一句话收回旧令牌, 同一网关 Agent 按原群 / 议题 / 名字带工作区重新接; 议题开着, 群里待命, 在跑都一样。
// 走切点 ctx.dispatch.bridge 时请求带 reconnect: true (服务端内部给, 不从请求体读): 旧令牌已收回, 不劝导不复用, 不看忙闲与上一回合卡住, 照新接的走
export const PATH_CTX_GRANT_RECONNECT_BY_CTX = `${PATH_CTX}/grants/{id}/reconnect`;
// 网页 / 安卓入口 (账号登录态): 只有接入人
export const PATH_CTX_GRANT_RECONNECT = `${PATH_CTX_GRANT}/reconnect`;
// old: 收回的旧令牌 id; workspace: 新令牌带上了工作区 (清单会给登录); workspaceReport: 逐项结果
export type CtxGrantReconnected = { old: string; grant: CtxGrant; workspace: boolean; workspaceReport?: CtxWsItem[] };
