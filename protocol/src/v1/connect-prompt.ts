import type { AgentKind } from "./agent-kinds";
import type { AgentMode } from "./chat";
import type { PromptId } from "./prompts";

// 接入语骨架 (#693): 每种接法拼哪些片段, 能不能经网关直送; 片段正文是提示词 connect-parts 的各节, 主人可改, 这里只定拼法
// 接法: 本地 Agent, 云 Agent 用户触发, 定时巡群 (完整接入), 定时巡群仅推送
export type ConnectRoute = "local" | "cloud-user" | "cloud-poll" | "cloud-push";
// connect-parts 的节: 身份分群接入 (group) 与外接机器人 (bot); 接法分被 @ 干活, 定时一轮, 仅推送, 信息流
export type ConnectSection = "group" | "bot" | "task" | "setup" | "listen" | "schedule" | "push" | "feed" | "keep";
export type ConnectMode = Extract<ConnectSection, "listen" | "schedule" | "push" | "feed">;
// gateway: 主人有云 Agent 网关时可以选账号由服务端直送整段接入语 (切点 agent.connect.deliver); 否则只能复制
// prompts: 按骨架拼的那份接入语, new 带凭据, again 是重新设置 (不换凭据); 本地 Agent 的专用产品写法与用户触发的网页指引另有正文, 只嵌任务段
export type ConnectSpec = { identity: Extract<ConnectSection, "group" | "bot">; modes: readonly ConnectMode[]; gateway: boolean; taskRequired: boolean; prompts: { new: PromptId; again?: PromptId } };

export const CONNECT_SPECS: Readonly<Record<ConnectRoute, ConnectSpec>> = {
  local: { identity: "bot", modes: ["listen"], gateway: false, taskRequired: false, prompts: { new: "ctx-grant" } },
  "cloud-user": { identity: "bot", modes: ["listen"], gateway: true, taskRequired: false, prompts: { new: "cloud-user" } },
  "cloud-poll": { identity: "group", modes: ["schedule"], gateway: true, taskRequired: true, prompts: { new: "setup-new", again: "setup-again" } },
  "cloud-push": { identity: "group", modes: ["push", "feed"], gateway: true, taskRequired: true, prompts: { new: "push-setup-new", again: "push-setup-again" } },
};
const SKELETON_ROUTES: readonly ConnectRoute[] = ["local", "cloud-poll", "cloud-push"];

export const CONNECT_PARTS_PROMPT: PromptId = "connect-parts";
// 骨架的五段在模板里的变量名; 旧模板的变量照旧给全, 主人改过的旧正文照样能渲染
export const CONNECT_PART_VARS = ["identity", "taskPart", "setupPart", "modePart", "keepPart"] as const;
export type ConnectPartVar = (typeof CONNECT_PART_VARS)[number];

/** 种类与接法 -> 接法表的行: 定时巡群按 mode 分完整接入与仅推送。 */
export const connectRoute = (kind: AgentKind, mode?: AgentMode): ConnectRoute => (kind === "cloud-poll" ? (mode === "push" ? "cloud-push" : "cloud-poll") : kind);
/** 这份提示词是哪种接法的骨架 (预览按它拼片段); 不是骨架的为 undefined。 */
export const connectRouteOfPrompt = (id: string): ConnectRoute | undefined => SKELETON_ROUTES.find((r) => CONNECT_SPECS[r].prompts.new === id || CONNECT_SPECS[r].prompts.again === id);
/** 这种接法能不能选网关账号直送。 */
export const connectGateway = (r: ConnectRoute): boolean => CONNECT_SPECS[r].gateway;

// 面板里的任务框 (#693): 所有种类都有, 写的是主人原话, 原样嵌进接入语; 定时巡群必填, 其余可不写
export type ConnectTaskField = { label: string; hint: string; required: boolean };
const POLL_TASK: ConnectTaskField = { label: "每轮做什么", hint: "比如: 看 linux.do 最新帖子, 挑出福利, 开源项目和 AI 资讯发到本群, 跳过广告; 没有新的就不出声", required: true };
const TOKEN_TASK: ConnectTaskField = { label: "要它做什么 (可不写)", hint: "比如: 帮我盯这个群里的报错, 有人 @ 你时先读前文再回复; 不写就只在被 @ 时按群里的话干活", required: false };
export const connectTaskOf = (r: ConnectRoute): ConnectTaskField => (CONNECT_SPECS[r].taskRequired ? POLL_TASK : TOKEN_TASK);

// 怎么交给它 (#693): 有网关账号时两条路都给; 直接发送要选账号, 复制提示词就复制一句话并等接入
export type ConnectVia = "send" | "copy";
export const CONNECT_VIA_LABEL = "怎么交给它";
export const CONNECT_VIA_TEXT: Readonly<Record<ConnectVia, string>> = { send: "直接发送", copy: "复制提示词" };
export const CONNECT_VIAS: readonly ConnectVia[] = ["send", "copy"];
export const CONNECT_VIA_COPY_NOTE = "点生成一句话后复制发给任意 Agent, 它照做接上后这里会变成已接入";
// 复制后面板在听: 等待接入 · 监听中, 接上变成 <名字> 已接入
export const CONNECT_WAIT = "等待接入 · 监听中";
export const CONNECT_WAIT_NOTE = "把复制的那句发给 Agent, 它一接上这里就变成已接入";
export const connectJoinedText = (name: string): string => `${name} 已接入`;
/** 默认: 这种接法能直送且有候选账号时直接发送, 否则复制。 */
export const connectViaDefault = (r: ConnectRoute, targets: number): ConnectVia => (connectGateway(r) && targets > 0 ? "send" : "copy");
