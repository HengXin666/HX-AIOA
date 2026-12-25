import { API_V1 } from "./constants";
import type { CtxWork } from "./ctx";

// 群里的实时状态: 谁 (Agent) 在监听, 谁在输入。只在服务端内存里, 不落库, 也不进消息
// until: 到这个时间 (ms) 还没续上就当已离开, 客户端自己按它过期; 没有 until 表示长连接在线
// work: 桥接 Agent 的工作状态 (#681), 服务端替它算; 只出现在 typing 里; topic (#1490): 这一回合在哪个议题
export type PresenceEntry = { id: string; name: string; until?: number; work?: CtxWork; topic?: number };
export type PresenceFrame = { t: "presence"; channel: string; listening: PresenceEntry[]; typing: PresenceEntry[] };
// 真人在线 (#139): 只发给同群的人。full 为连上时的全量 (客户端整表替换), 否则是增量:
// online 里的人现在在线, seen 里的人已离线, 值为最近在线时间 (ms)
export type OnlineFrame = { t: "online"; full?: boolean; online: string[]; seen: Record<string, number> };
// 客户端 / CLI -> 服务端: 我正在这个群输入; 输入期间最多每 TYPING_THROTTLE_MS 发一次
export type TypingFrame = { t: "typing"; channel: string };
// CLI 长连 (role=chat) 连上时的身份, 跟在 welcome 里
export type ChatAgentMe = { keyId: string; name: string; channel?: string; sourceId?: string; reads: string[] };

export const TYPING_TTL_MS = 6000;
export const TYPING_THROTTLE_MS = 4000;
// 按 HTTP 拉取判断监听: 这么久内拉过就算在听, 拉取间隔应短于它
export const LISTEN_TTL_MS = 45_000;
export const PATH_CHAT_TYPING = `${API_V1}/chats/{channel}/typing`;
export const PATH_AGENT_ME = `${API_V1}/chat-agent/me`;
// 主人改了云 Agent 相关设置, 指令版本变了: 立刻推给这把 key 的长连, hxaioa watch 收到即退出码 3
export type GuideFrame = { t: "guide"; channel: string; version: string };
// Agent 的长期记忆: 存服务端, 换机器 / 云端每次新开也不丢; 只有这把 key 自己能读写
export const PATH_AGENT_MEMORY = `${API_V1}/chat-agent/memory`;
export const AGENT_MEMORY_MAX = 4000;
// 旧收消息入口的线上调用证据 (#1195): 按群密钥记 next / done / trigger 与 role=chat 长连, 只给主人读
export const PATH_LEGACY_USE = `${API_V1}/chat-agent/legacy-use`;
export const LEGACY_USE_DAYS = 14;
export const LEGACY_ENTRIES = ["next", "done", "trigger", "ws"] as const;
export type LegacyEntry = (typeof LEGACY_ENTRIES)[number];
export type LegacyHit = { n: number; first: number; last: number };
// days: UTC 日期 -> 各入口当天次数, 只留最近 LEGACY_USE_DAYS 天; ua / skill / pv / device 是最近一次看到的
export type LegacyUse = {
  keyId: string;
  channel?: string;
  name?: string;
  first: number;
  last: number;
  hits: Partial<Record<LegacyEntry, LegacyHit>>;
  days: Record<string, Partial<Record<LegacyEntry, number>>>;
  ua?: string;
  skill?: string;
  pv?: number;
  device?: string;
};
// title 为群现在的名字; gone 为这把 key 已不在任何群里 (删了或轮换了)
export type LegacyUseRow = LegacyUse & { title?: string; gone?: true };
export type LegacyUseList = { days: number; uses: LegacyUseRow[] };
// 外接令牌 (要 read) 读的汇总 (#1195): 不带 key, 群与 Agent 名字, 只给下线要看的数
export const PATH_CTX_LEGACY_USE = `${API_V1}/ctx/legacy-use`;
// n: 近 LEGACY_USE_DAYS 天次数; keys: 其间调过的 key 数; last: 最近一次 (窗口内的行里有才给);
// zero: 最近一次之后 (没有就从计量起点 since 之后) 已过完几个整 UTC 日, 今天不算; ready: zero >= LEGACY_USE_DAYS
export type LegacyEntryStat = { n: number; keys: number; last?: number; zero: number; ready: boolean };
// clients: 窗口内各客户端版本 (skill 与 User-Agent 最近一次看到的) 有几把 key 在用哪些入口
export type LegacyClient = { skill?: string; ua?: string; keys: number; entries: LegacyEntry[] };
export type LegacyUseSummary = { days: number; since: number; at: number; entries: Record<LegacyEntry, LegacyEntryStat>; daily: { day: string; hits: Partial<Record<LegacyEntry, number>> }[]; clients: LegacyClient[] };
export type AgentMemory = { text: string; updated: number };

export function parseTyping(f: Record<string, unknown>): TypingFrame | null {
  return typeof f.channel === "string" && f.channel ? { t: "typing", channel: f.channel } : null;
}
