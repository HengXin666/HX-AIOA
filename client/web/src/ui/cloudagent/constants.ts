// 云 Agent 网关整页 (#187) 的常量; 接口与轮询间隔以 protocol/src/v1/plugin-cloud-agent*.ts 为准
export const STORAGE_CA_GATEWAY = "aioa.cloudAgent.gateway";
export const STORAGE_CA_ACCOUNT = "aioa.cloudAgent.account";
// 页面开着时选中账号的额度刷新间隔 (打云端); 进行中列表只读 AIOA 本地, 可以勤一点
export const CA_QUOTA_POLL_MS = 60_000;
export const CA_RUNS_POLL_MS = 10_000;
export const CA_QUOTA_ALL_MS = 5 * 60_000;
// 额度同时最多取几个账号 (每个都要经该账号的代理打上游)
export const CA_QUOTA_CONCURRENCY = 2;
// 会话里一次取多少条
export const CA_HISTORY = 50;
// 回复轮询不按 Agent 走, 路径里要一个合法占位
export const CA_NO_AGENT = "_";
export const TXT_CA_TITLE = "云 Agent";
export const TXT_CA_EMPTY = "还没有接入, 填服务地址与访问令牌新增一条。";
export const TXT_CA_PICK = "选一个账号开始";
export const TXT_CA_WAITING = "等回复中";
export const TXT_CA_ADD = "新增接入";
export const TXT_CA_MANAGE = "管理接入";
export const TXT_CA_MAIN = "聊天对话";
export const TXT_CA_PROJECTS = "项目对话";
export const TXT_CA_NO_MSG = "这个会话还没有消息";
// 这个账号没启用插件时整组接口 404 (key 403); #200 起按账号独享, 子号启用了也能用
export const CA_HIDDEN_STATUS = [403, 404];
// 额度剩余低于这些百分比时变色
export const CA_QUOTA_WARN = 30;
export const CA_QUOTA_CRIT = 10;
export const PERCENT_MAX = 100;
