import { API_V1 } from "./constants";
import type { AgentProduct, CtxGrant, CtxGrantTarget } from "./ctx";

// 回合卡 打开对话 (#2153, 切点 ui.chat.turn.open-conv): 链接只由服务端按身份下发 (执行记录接口的 link, 只给接入人), 前端不自己拼
export const POINT_TURN_OPEN_CONV = "ui.chat.turn.open-conv";
export const TURN_OPEN_LABEL = "打开对话";
export const turnOpenDenied = (owner: string): string => `对话在 ${owner || "接入人"} 的网关账号里, 只有接入人能打开`;
export const TURN_CONV_GONE = "这一回合所在的对话已不在, 打开了它现在的对话";
// 执行记录接口带 ?only=link 只取链接, 不拉网关消息
export const TURN_RECORD_ONLY_Q = "only";
export const TURN_RECORD_ONLY_LINK = "link";
// 云 Agent 页地址 <网关>/<账号>/<会话>/m/<消息id>: 第 4 段是 m 时第 5 段是要定位高亮的那条
export const TURN_CONV_MSG_SEG = "m";
export const TURN_CONV_FLASH_MS = 2000;
export type TurnConvLink = { gateway: string; accountId: string; projectId: string; mid?: string };
export const turnConvPath = (l: TurnConvLink): string[] => [l.gateway, l.accountId, l.projectId, ...(l.mid ? [TURN_CONV_MSG_SEG, l.mid] : [])];
export const turnConvFocus = (segs: readonly (string | undefined)[]): string | undefined => (segs[3] === TURN_CONV_MSG_SEG && segs[4] ? segs[4] : undefined);

// 无损替换 (#2153, 切点 agent.replace.apply / ui.chat.agent.replace): 换的是钥匙和后面接的账号, 授权 id 不变, 所以身份与手上的活都不动
export const PATH_CTX_GRANT_REPLACE = `${API_V1}/ctx-grants/{id}/replace`;
export const POINT_AGENT_REPLACE = "ui.chat.agent.replace";
export const REPLACE_MENU_LABEL = "替换为…";
export const REPLACE_GRACE_MS = 10 * 60_000;
export const REPLACE_HANDOFF_TURNS = 5;
export const REPLACE_JOIN_TIMEOUT_MS = 3 * 60_000;
// 续接摘要每回合原话截到这么长
export const REPLACE_TURN_CLIP = 160;
// 弹窗开着且还在等报到 / 等这一回合时多久问一次进度 (只在弹窗开着时)
export const REPLACE_POLL_MS = 3_000;
export const REPLACE_STEPS = ["预检", "影子颁发", "送达接入语与续接摘要", "等新的报到", "切换", "宽限", "收尾"] as const;
export const REPLACE_STEP_COUNT = REPLACE_STEPS.length;
export const replaceStepText = (step: number): string => `替换中 · 第 ${step}/${REPLACE_STEP_COUNT} 步 ${REPLACE_STEPS[step - 1] ?? ""}`.trim();

export type ReplaceWait = "turn" | "now";
export const REPLACE_WAITS: readonly ReplaceWait[] = ["turn", "now"];
export const REPLACE_WAIT_LABEL: Record<ReplaceWait, string> = { turn: "等这一回合结束再换 (默认)", now: "立刻换, 这一回合留在旧对话" };
export type ReplaceAction = "start" | "tick" | "undo" | "finish";
export const REPLACE_ACTIONS: readonly ReplaceAction[] = ["start", "tick", "undo", "finish"];
export type ReplaceReq = { action: ReplaceAction; target?: CtxGrantTarget; product?: AgentProduct; wait?: ReplaceWait };
// joining: 第 2 到 4 步 (影子令牌已发, 等报到); holding: 报到了, 等正在跑的一回合; grace: 第 6 步; done / failed / undone 是收尾
export type ReplacePhase = "joining" | "holding" | "grace" | "done" | "failed" | "undone";
// anchor / inits: 那一侧接入说明送到的对话与收过初始化的对话 (#2061 #2107), 撤回时放回
export type ReplaceSide = { target: CtxGrantTarget; product?: AgentProduct; sessions?: Record<string, { accountId: string; projectId: string }>; anchor?: string; inits?: string[] };
// 记在原授权上; shadow 是影子行 id (切换前拿新令牌, 切换后拿旧令牌); switched 是第 5 步的时刻, 它之前的回合卡打开对话指向 from
export type CtxReplace = { phase: ReplacePhase; step: number; at: number; deadline: number; shadow: string; wait: ReplaceWait; from: ReplaceSide; to: ReplaceSide; switched?: number; error?: string };
export type CtxReplaced = { replace: CtxReplace | null; grant?: CtxGrant };
export const replaceLive = (r: CtxReplace | undefined): boolean => !!r && (r.phase === "joining" || r.phase === "holding" || r.phase === "grace");

// 弹窗写死的两份清单 (图例 2): 让人在点替换前就知道不会丢什么
export const REPLACE_KEEP: readonly string[] = [
  "名字与头像, @ 句柄, 群里历史消息仍算它的",
  "范围与议题成员身份",
  "手上的活: 待办, repo#issue 指派, 排队中的 @",
  "回复归档到群, 回复按信息流展示 两个开关",
  "主人写的任务原话, 过滤规则",
  "工作区授权转到新令牌",
  `续接摘要: 最近 ${REPLACE_HANDOFF_TURNS} 回合要点 + 未完成待办, 随接入语发给新的`,
  "旧对话: 保留只读, 旧回合卡的 打开对话 仍指向它",
];
export const replaceChanges = (from: string, to: string): string[] => [`上游: ${from} → ${to}`, `新开一个上游对话; 外接令牌换新 (旧令牌宽限 ${REPLACE_GRACE_MS / 60_000} 分钟后吊销)`];
export const REPLACE_KEEP_TITLE = "保留 (替换前后不变)";
export const REPLACE_CHANGE_TITLE = "会变";
export const REPLACE_RUNNING_TITLE = "它正在跑一回合时";
export const REPLACE_UNDO = "撤回替换";
export const replaceTitle = (name: string): string => `替换 ${name}`;
export const REPLACE_SUBTITLE = "换成别的产品或账号; 它在群里的身份和手上的活都不动";
export const replaceDoneLine = (name: string, to: string): string => `${name} 已替换为 ${to}`;
export const replaceUndoneLine = (name: string): string => `${name} 的替换已撤回, 换回原来的账号`;
export const replaceGraceLeft = (until: number, now: number): string => `已切换; ${Math.max(0, Math.ceil((until - now) / 60_000))} 分钟内可撤回`;
export const ERR_REPLACE_OWNER = "只有接入它的人能替换";
export const ERR_REPLACE_KIND = "不能跨种类替换: 只能换成同一种 Agent";
export const ERR_REPLACE_BRIDGE = "只有接了云 Agent 网关账号的 Agent 能替换";
export const ERR_REPLACE_SAME = "新账号就是它现在接的";
export const ERR_REPLACE_OFFLINE = "新账号不在线";
export const ERR_REPLACE_BUSY = "已经在替换了, 等它结束或撤回";
export const ERR_REPLACE_TIMEOUT = `新的 ${REPLACE_JOIN_TIMEOUT_MS / 60_000} 分钟内没报到; 已吊销新令牌, 旧的照常`;
export const ERR_REPLACE_NO_UNDO = "不在宽限期, 不能撤回";
export const ERR_REPLACE_ACTION = "action 只能是 start / tick / undo / finish";
export const ERR_REPLACED_OLD = "这把令牌已被替换, 不再收 @; 新的接手了";
export const ERR_REPLACE_SHADOW = "替换还没完成, 这把新令牌只能报到";
