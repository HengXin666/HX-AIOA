import { REPLACE_TURN_CLIP, type CtxGrant, type CtxReplace } from "@hx-aioa/protocol";
import type { Core } from "../core";
import { eventText } from "../event-text";

type Session = { accountId: string; projectId: string };

/** 替换 (#2153) 第 5 步之前开始的回合在旧账号的旧对话里: 给那一侧的 target 与本群对话; 之后的 (与撤回过的) 照现在的。 */
export function turnSide(g: CtxGrant, at: number, room: string): { grant: CtxGrant; session?: Session } {
  const r: CtxReplace | undefined = g.replace;
  if (!r?.switched || at >= r.switched || r.phase === "undone") return { grant: g };
  const s = r.from.sessions?.[room];
  return { grant: { ...g, target: r.from.target, ...(r.from.product ? { product: r.from.product } : {}) }, ...(s ? { session: s } : {}) };
}

/** 这把令牌在各群记下的上游对话 (切换时清掉, 撤回时放回, 旧回合卡的 打开对话 也读它)。 */
export function sessionsOf(core: Core, gid: string): Record<string, Session> {
  const rows = core.ctx.store.sql.exec<{ room: string; account: string; project: string }>("SELECT room, account, project FROM ctx_session WHERE gid = ?", gid).toArray();
  return Object.fromEntries(rows.map((r) => [r.room, { accountId: r.account, projectId: r.project }]));
}

/** 续接摘要 (#2153): 最近 n 回合 每回合 "谁 @ 它说了什么 → 状态", 原话截短; 交给切点 agent.handoff.inject 拼进接入语。 */
export async function recentTurns(core: Core, gid: string, n: number): Promise<string[]> {
  const seqs = core.ctx.store.sql.exec<{ seq: number }>("SELECT seq FROM ctx_bridge WHERE gid = ? ORDER BY seq DESC LIMIT ?", gid, n).toArray();
  const out: string[] = [];
  for (const { seq } of seqs.reverse()) {
    const b = core.ctx.store.bridgeOf(gid, seq);
    const ev = await core.store.bySeq(seq);
    if (!b || !ev || ev.deleted) continue;
    const text = eventText(ev).replace(/\s+/g, " ").trim().slice(0, REPLACE_TURN_CLIP);
    out.push(`- ${new Date(b.at).toISOString().slice(0, 16).replace("T", " ")} UTC: ${text} → ${b.state}${b.reason ? ` (${b.reason.slice(0, REPLACE_TURN_CLIP)})` : ""}`);
  }
  return out;
}
