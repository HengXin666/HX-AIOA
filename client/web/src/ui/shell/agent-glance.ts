import { agentWorkOf, PROGRESS_STATE_LABEL, type AgentWork, type ProgressCard, type ViewTone } from "@hx-aioa/protocol";

// 切点 ui.chat.topic.agents 与 ui.chat.topic.rail 的 Web 画法 (#1282): 一个在干活的 Agent 一眼看得懂的样子, 状态词 + 语义色 + 当前进度一行 + 进度条
// 来源只用已有的实时上报: 进度卡 (群里的消息), hxoa 心跳进度 (随 ctx 下发, #807), presence 的此刻动态 (work.live, #712); 不加请求
export type AgentGlance = { label: string; tone: ViewTone; line: string; ratio?: number; live: boolean };

/** 一张进度卡画成 AgentWork (协议 agentWorkOf 的 core, 只喂这一张)。 */
export const cardWork = (id: string, card: ProgressCard, live?: string): AgentWork | null => agentWorkOf({ bot: { id }, cards: [{ from: id, card }], ...(live ? { live } : {}) });

/** 合成: 有进度时 "第 n/m 步 · 步骤名 · 此刻动态或最近检查点", 卡住时写卡点; 没进度时是此刻动态; 都没有退回原行。 */
export function agentGlance(base: { line: string; tone: ViewTone }, w: AgentWork | null, live?: string): AgentGlance {
  const now = live?.trim() || undefined;
  if (w) {
    const blocked = w.state.key === "blocked";
    const detail = blocked ? w.note : (now ?? w.note);
    const line = [w.step, detail].filter(Boolean).join(" · ") || (w.issue === undefined ? w.title : "");
    return { label: w.state.label, tone: w.state.tone, line, ...(w.ratio !== undefined ? { ratio: w.ratio } : {}), live: w.state.key === "working" };
  }
  const blocked = base.tone === "warning";
  return { label: blocked ? PROGRESS_STATE_LABEL.blocked : PROGRESS_STATE_LABEL.working, tone: base.tone, line: now ?? base.line, live: !blocked };
}
