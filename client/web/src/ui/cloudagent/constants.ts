// 云 Agent 网关整页 (#187) 的常量; 接口与轮询间隔以 protocol/src/v1/plugin-cloud-agent.ts 为准
export const STORAGE_CA_GATEWAY = "aioa.cloudAgent.gateway";
// 后台提醒开关 (开了发送时让服务端盯回复, 回完推到插件群)
export const STORAGE_CA_WATCH = "aioa.cloudAgent.watch";
// 页面开着时额度与在盯列表的刷新间隔
export const CA_QUOTA_POLL_MS = 60_000;
export const CA_WATCH_POLL_MS = 10_000;
// 会话里一次取多少条
export const CA_HISTORY = 50;
// "当前会话" 在会话下拉里的值 (不指定 projectId)
export const CA_CURRENT = "__current__";
export const TXT_CA_TITLE = "云 Agent";
export const TXT_CA_EMPTY = "还没有接入, 填服务地址与访问令牌新增一条。";
export const TXT_CA_PICK = "选一个 Agent 开始";
export const TXT_CA_WAITING = "等回复中";
export const TXT_CA_ADD = "新增接入";
export const TXT_CA_MANAGE = "管理接入";
export const TXT_CA_WATCHED = "已登记盯回复, 回完会推到插件群";
export const TXT_CA_TIMEOUT = "等了太久, 回复好了会推到插件群";
// 插件没启用或不是主人时整组接口 403 / 404
export const CA_HIDDEN_STATUS = [403, 404];
