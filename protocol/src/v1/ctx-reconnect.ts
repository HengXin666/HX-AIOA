import { PATH_CTX, PATH_CTX_GRANT, type CtxGrant, type CtxWsItem } from "./ctx";

// 取消重开 (#1821): 连不上工作区的桥接 Agent 一句话收回旧令牌, 同一网关 Agent 按原群 / 议题 / 名字带工作区重新接; 议题开着, 群里待命, 在跑都一样。
// 走切点 ctx.dispatch.bridge 时请求带 reconnect: true (服务端内部给, 不从请求体读): 旧令牌已收回, 不劝导不复用, 不看忙闲与上一回合卡住, 照新接的走
export const PATH_CTX_GRANT_RECONNECT_BY_CTX = `${PATH_CTX}/grants/{id}/reconnect`;
// 网页 / 安卓入口 (账号登录态): 只有接入人
export const PATH_CTX_GRANT_RECONNECT = `${PATH_CTX_GRANT}/reconnect`;
// old: 收回的旧令牌 id; workspace: 新令牌带上了工作区 (清单会给登录); workspaceReport: 逐项结果
export type CtxGrantReconnected = { old: string; grant: CtxGrant; workspace: boolean; workspaceReport?: CtxWsItem[] };

// 人 @ 到接入失效的桥接 Agent (#2415): 服务端照重置接入的路 (收回旧令牌, 同一账号新开对话直送接入说明) 自动重接, 再把这条转过去, 人不用管;
// 只有重接本身没成才给人看一句人话, 两端在这条 @ 的投递状态上给 "重接" 按钮 (POST 这个路径, 带群与消息 seq, 重接成了自动重投这条)
export const PATH_CTX_GRANT_RELINK = `${PATH_CTX_GRANT}/relink`;
export type CtxGrantRelinkReq = { channel: string; seq: number };
export type CtxGrantRelinked = { ok: boolean; reason?: string };
export const RELINK_ACTION = "重接";
// 右栏与成员页次行: 接入说明的对话丢了或标过需重接, 下一次有人 @ 它服务端自动重接
export const RELINK_PENDING = "接入失效, 下次 @ 它时自动重接";
export const relinkFailText = (name: string, cause: string): string => `${name} 的接入失效了, 自动重接没成: ${cause}`;
// 重接接不了的原因 (人话): 没记网关账号, 服务刚重启还不知道对外地址
export const RELINK_WHY = { account: "它没记网关账号, 请接入它的人在管理里重新接入", base: "服务刚重启, 稍后再点重接" } as const;
