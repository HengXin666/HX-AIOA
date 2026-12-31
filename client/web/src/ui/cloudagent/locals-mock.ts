import { AGENT_LOCAL_GUARD, localLine, localPickBlock, type AgentLocalState, type CtxLocalAgent, type LocalAgents } from "@hx-aioa/protocol";

// 人员池本地 Agent 一组 (#2496) 的假数据: ?camock 用; 状态句与可派照协议 localLine / localPickBlock 现算, 与服务端同一口径
const NOW = Date.now();
const HOUR = 3_600_000;
const row = (id: string, name: string, product: string, online: boolean, s: AgentLocalState): CtxLocalAgent => {
  const why = localPickBlock({ online, ...(s.blocked ? { blocked: s.blocked } : {}) }, {}, NOW);
  return { id, name, kind: "local", product, online, seen: NOW, ...s, guard: AGENT_LOCAL_GUARD, inbox: 0, line: localLine(s, online), can: !why, ...(why ? { why } : {}) };
};
export const LOCALS_MOCK: LocalAgents = {
  now: NOW,
  locals: [
    row("ctx_l1", "反重力", "claude", true, { working: { phase: "写测试", task: "#2496", progress: { done: 3, total: 5 }, ts: NOW } }),
    row("ctx_l2", "克劳德", "claude", true, { blocked: { reason: "quota", until: NOW + 2 * HOUR } }),
    row("ctx_l3", "本机 Codex", "codex", true, { blocked: { reason: "need_human", detail: "要不要删旧迁移" } }),
    row("ctx_l4", "小夜", "codex", true, {}),
    row("ctx_l5", "旧笔记本", "other", false, {}),
  ],
};
