// hxaioa ctx swap (#998 换人闭环): 用 ctx bridges 的判定找出超时未回复或额度 / 投递异常的桥接 Agent, 经切点 agent.dispatch.fail 选接手的人,
// 给出换人动作 (收回原令牌 + 改派命令); 默认只列不动, --apply 才收回原令牌, 改派仍由调度方跑给出的命令 (要它报到后在群里 @)
import { PATH_CTX } from "./ctx-listen.mjs";
import { PATH_AGENTS } from "./ctx-dispatch.mjs";
import { PATH_BRIDGES, merge } from "./ctx-bridges.mjs";
import { CAUSES, runFailPoint } from "./ctx-failover.mjs";
import { call, enc, quotaOpts } from "./http.mjs";
import { swapCandidates, swapCause, swapReinitFirst } from "./agents-compose.gen.mjs";

// 该不该换与候选和服务端自动换人 (#1853) 同一份协议代码 (protocol/src/v1/agent-swap.ts, 打进生成物)
export { swapCandidates, swapCause, swapReinitFirst };
// 走到换人这步不再原样重试 (来源 protocol/src/v1/agent-swap.ts SWAP_ATTEMPT)
const SWAP_ATTEMPT = 2;
const idOf = (a) => `${a.gateway}/${a.agentId}`;
const out = (s) => process.stdout.write(`${s}\n`);

const redispatch = (b, to) => `hxaioa ctx dispatch ${to} --room ${b.room}${b.topic ? ` --topic ${b.topic}` : ""} --name ${b.name}`;

/** 换人计划: 每个该换的一项 {bridge, cause, release, to?, command?}; 切点说放弃或没候选时只收回不改派; 拒接 / 工作区不通的给 {reconnect} 先重接 (#2352)。 */
export async function swapPlan(bridges, agents) {
  const bridged = new Set(bridges.map(idOf));
  const plan = [];
  for (const b of bridges) {
    const cause = swapCause(b);
    if (!cause) continue;
    // #2352: 拒接 / 工作区不通先规范初始化重接同一 Agent (服务端自动换同一判据), 不直接换人, 也不在 --apply 里收回
    if (swapReinitFirst(b)) {
      plan.push({ id: b.id, name: b.name, room: b.room, ...(b.topic ? { topic: b.topic } : {}), cause, causeText: CAUSES[cause], ...(b.reason ? { reason: b.reason } : {}), ...(b.task ? { task: b.task.seq } : {}), reconnect: `hxaioa ctx reconnect ${b.id}` });
      continue;
    }
    const decided = await runFailPoint({ agent: { gateway: b.gateway, agentId: b.agentId, name: b.name }, cause, attempt: SWAP_ATTEMPT, candidates: swapCandidates(agents, b, bridged) });
    const to = decided.skip ? undefined : decided.to;
    if (to) bridged.add(to);
    plan.push({ id: b.id, name: b.name, room: b.room, ...(b.topic ? { topic: b.topic } : {}), cause, causeText: CAUSES[cause], ...(b.reason ? { reason: b.reason } : {}), ...(b.task ? { task: b.task.seq } : {}), release: `hxaioa ctx release ${b.id} revoke`, ...(to ? { to, command: redispatch(b, to) } : {}) });
  }
  return plan;
}

function planLine(s, applied) {
  const head = `${s.name} (ctx:${s.id}) ${s.causeText}${s.reason ? ` (${s.reason})` : ""}${s.task ? `, 派活 #${s.task}` : ""}`;
  if (s.reconnect) return `${head}\n  先规范初始化重接同一个 Agent: ${s.reconnect} (服务端对账也会自动重接; 重接过还不行再换人)`;
  const rel = applied ? `已收回原令牌` : `收回: ${s.release}`;
  const next = s.command ? `改派给 ${s.to}: ${s.command}, 它报到后在${s.topic ? `议题 #${s.topic}` : `群 ${s.room}`} 里 @ 它${s.task ? ` 并引用 #${s.task}` : ""}` : "没有空闲且有额度的可换, 先手动找人";
  return `${head}\n  ${rel}\n  ${next}`;
}

export const SWAP_SUB = {
  async swap(p, v) {
    const r = await call(p, "GET", PATH_BRIDGES);
    const agents = await call(p, "GET", `${PATH_AGENTS}?quota=1`, undefined, { ...quotaOpts, retry5xx: false }).then((x) => x.agents ?? [], () => []);
    const byKey = new Map(agents.map((a) => [idOf(a), a]));
    const plan = await swapPlan(r.bridges.map((b) => merge(b, byKey.get(idOf(b)))), agents);
    if (v.apply) for (const s of plan.filter((x) => !x.reconnect)) await call(p, "POST", `${PATH_CTX}/grants/${enc(s.id)}/release`, { action: "revoke" });
    if (v.json) return out(JSON.stringify({ swaps: plan, applied: !!v.apply }, null, 2));
    if (!plan.length) return out("没有要换的: 没有超时未回复或额度 / 投递异常的桥接 Agent");
    out(plan.map((s) => planLine(s, !!v.apply)).join("\n"));
    if (!v.apply) out("加 --apply 收回上面的原令牌 (它移回 未使用), 再跑改派命令");
  },
};
