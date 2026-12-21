// 云 Agent 网关整页 (#187) 的常量; 接口与轮询间隔以 protocol/src/v1/plugin-cloud-agent*.ts 为准
import { CLOUD_QUOTA_STALE_MS, CLOUD_QUOTA_WATCH_MS } from "@hx-aioa/protocol";
export const STORAGE_CA_GATEWAY = "aioa.cloudAgent.gateway";
export const STORAGE_CA_ACCOUNT = "aioa.cloudAgent.account";
// 接哪个账号里收起的分组 (#741), 后接 ":<用户 id>"
export const STORAGE_CA_TARGET_SHUT = "aioa.cloudAgent.targetShut";
// 页面开着时在看的账号 (选中的, 右栏我接入的) 的额度刷新间隔 (打云端); 其它账号按 CA_QUOTA_ALL_MS 补; 两端同协议 (#861)
export const CA_QUOTA_POLL_MS = CLOUD_QUOTA_WATCH_MS;
// 进行中另由事件流的落定与发送触发重取, 定时只是兜底
export const CA_RUNS_POLL_MS = 30_000;
export const CA_QUOTA_ALL_MS = CLOUD_QUOTA_STALE_MS;
// 额度同时最多取几个账号 (每个都要经该账号的代理打上游)
export const CA_QUOTA_CONCURRENCY = 2;
// 会话里一次取多少条
export const CA_HISTORY = 50;
// 回复轮询不按 Agent 走, 路径里要一个合法占位
export const CA_NO_AGENT = "_";
export const TXT_CA_TITLE = "云 Agent";
export const TXT_CA_EMPTY = "还没有接入, 填服务地址与访问令牌新增一条。";
export const TXT_CA_PICK = "选一个账号开始";
// 运行中输入框为空时的占位: 停止键在右侧, 打字后变回发送键 (插话)
export const TXT_CA_WAITING = "运行中, 回车会插话给 Agent";
export const TXT_CA_STOPPING = "正在停止…";
// 云端在工作但没给动态时的兜底 (与安卓 CaMessages 同文案)
export const TXT_CA_WORKING = "正在工作中…";
// 上游 REST 不收附件: 上传键置灰, 点了这样提示 (与安卓同文案)
export const TXT_CA_NO_UPLOAD = "云端暂不支持上传";
export const TXT_CA_ADD = "新增接入";
export const TXT_CA_MANAGE = "管理接入";
export const TXT_CA_MAIN = "聊天对话";
export const TXT_CA_PROJECTS = "项目对话";
export const TXT_CA_NO_MSG = "这个会话还没有消息";
// 这个账号没启用插件时整组接口 404 (key 403); #200 起按账号独享, 子号启用了也能用
export const CA_HIDDEN_STATUS = [403, 404];
export const PERCENT_MAX = 100;
// 往上翻到头 (上游说没有更早的了)
export const TXT_CA_NO_OLDER = "没有更早的消息";
// 账号, 分组, 项目对话名字的上限
export const CA_LABEL_MAX = 80;
// 账号的编辑项 (#741): 云 Agent 页与接入窗口账号行同一份
export const TXT_CA_NEW_GROUP = "新建分组";
export const TXT_CA_RENAME = "重命名账号";
export const TXT_CA_MOVE = "移动到分组";
// 账号设置里存云 Agent 自选头像的键 (#745): { 账号 id: 头像 id }, 服务端原样保存并经 settings 帧同步各端
export const SETTING_CA_FACES = "caFaces";
