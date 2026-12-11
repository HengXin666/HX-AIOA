import type { ChatAgent } from "./chat";

/**
 * 定时巡群云 Agent 的生命周期 (issue #585): 只回答 "这把密钥现在走到哪一步, 哪种方式算报到, 要不要再写一次"。
 * 接入面板的步骤与中间态 (agent-access.ts) 和两端界面都只读这里, 不各自再推一遍状态。
 */
export type CheckInVia = "ack" | "push" | "skill";

const DAY_MS = 86_400_000;
// 超过这么久没动静算掉线 (云 Agent 定时从几分钟到几小时)
export const ACCESS_IDLE_MS = 2 * DAY_MS;

/** 当前这把 key 的签发时间: 重新接入过就是那一刻, 否则是接入时间。 */
export const keyIssued = (a: ChatAgent) => Math.max(a.created, a.rotated ?? 0);

/** 报到过, 且报到在新密钥之后才算已接入。重新接入保留 joined 只为不再重复发 "已接入", 新密钥必须重新报到。 */
export const joinedNow = (a: ChatAgent) => !!a.joined && a.joined >= keyIssued(a);

/** 哪种请求能让这个 Agent 算报到: 旧的 guide --ack 一律算; 仅推送只认推送; 完整接入只认带 skill 的请求。 */
export function checksIn(a: ChatAgent, via: CheckInVia): boolean {
  if (via === "ack") return true;
  if (via === "push") return a.mode === "push";
  return a.mode !== "push";
}

/** 还没接入, 或者指令变了等它下次请求时确认, 都要再写一次。 */
export const needsCheckIn = (a: ChatAgent) => !joinedNow(a) || !!a.pending;

/** 完整接入但没上报过 skill 的旧 Agent, 仍靠专属指令与 guide --ack。 */
export const isLegacy = (a: ChatAgent) => a.mode !== "push" && !a.skills;

export type PatrolPhase = "issued" | "connected" | "joined" | "running";

export type PatrolState = {
  issued: number;
  seen: number;
  used: boolean;
  reported: boolean;
  ran: boolean;
  idle: boolean;
  phase: PatrolPhase;
};

/** 状态只算一次: 密钥已发 -> 连上 -> 已接入 -> 运行中。 */
export function patrolState(a: ChatAgent, now: number, listening = false): PatrolState {
  const issued = keyIssued(a);
  const seen = Math.max(a.active ?? 0, a.joined ?? 0);
  const used = listening || seen >= issued;
  const reported = joinedNow(a);
  const push = a.mode === "push";
  const ran = push ? used && (a.active ?? 0) >= issued : !!a.lastRun && a.lastRun >= issued;
  const idle = used && !listening && seen > 0 && now - seen > ACCESS_IDLE_MS;
  const phase: PatrolPhase = !used ? "issued" : !reported ? "connected" : !ran ? "joined" : "running";
  return { issued, seen, used, reported, ran, idle, phase };
}
