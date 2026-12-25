// hxaioa ctx swap (#998 换人闭环): 用 ctx bridges 的判定找出超时未回复或额度 / 投递异常的桥接 Agent, 经切点 agent.dispatch.fail 选接手的人,
// 给出换人动作 (收回原令牌 + 改派命令); 默认只列不动, --apply 才收回原令牌, 改派仍由调度方跑给出的命令 (要它报到后在群里 @)
import { PATH_CTX } from "./ctx-listen.mjs";
import { PATH_AGENTS } from "./ctx-dispatch.mjs";
import { PATH_BRIDGES, merge } from "./ctx-bridges.mjs";
import { CAUSES, runFailPoint } from "./ctx-failover.mjs";
import { call, enc, quotaOpts } from "./http.mjs";
import { PICK_LEFT_MIN, quotaAmple } from "./proto.mjs";

// 来源 protocol/src/v1/agent-quota.ts QUOTA_ERROR_RE
const QUOTA_RE = /额度|配额|余额不足|quota|insufficient|credit|usage limit|limit reached|exhausted/i;
// 走到换人这步不再原样重试 (failCore 网络 / 502 只在第 1 次重试)
const SWAP_ATTEMPT = 2;
// 候选加分 (折进 left): 额度充足的 (#1589) 压过同平台, 同平台再压过剩余百分比
const AMPLE_BONUS = 2000;
const SAME_PLATFORM_BONUS = 1000;
const idOf = (a) => `${a.gateway}/${a.agentId}`;
const out = (s) => process.stdout.write(`${s}\n`);

/** 该不该换: 超时未回复算 未确认; 异常里额度用完 (quotaLeft 为 0) 或原因像额度的算 无额度, 其余 (投递 / 回复失败) 算 502; 进行中 / 空闲 / 待确认不换。quotaFull 是满额未用, 不算。 */
export function swapCause(b) {
  if (b.state === "timeout") return "unconfirmed";
  if (b.state !== "error") return undefined;
  return b.quotaLeft === 0 || QUOTA_RE.test(b.reason ?? "") ? "quota" : "502";
}

/** 候选: 不是它, 不在别的桥接里, 不忙, 额度读得出且已用不超过 85% (#1495, 满额未用的 quotaFull 也算); 额度充足的排前 (#1589), 同平台次之。 */
export function swapCandidates(agents, origin, bridged) {
  const o = agents.find((a) => idOf(a) === idOf(origin));
  return agents
    .filter((a) => idOf(a) !== idOf(origin) && !bridged.has(idOf(a)) && !a.busy && typeof a.quotaLeft === "number" && a.quotaLeft >= PICK_LEFT_MIN)
    .map((a) => ({ id: idOf(a), name: a.name, left: a.quotaLeft + (quotaAmple(a) ? AMPLE_BONUS : 0) + (o?.platform && a.platform === o.platform ? SAME_PLATFORM_BONUS : 0) }));
}

const redispatch = (b, to) => `hxaioa ctx dispatch ${to} --room ${b.room}${b.topic ? ` --topic ${b.topic}` : ""} --name ${b.name}`;

/** 换人计划: 每个该换的一项 {bridge, cause, release, to?, command?}; 切点说放弃或没候选时只收回不改派。 */
export async function swapPlan(bridges, agents) {
  const bridged = new Set(bridges.map(idOf));
  const plan = [];
  for (const b of bridges) {
    const cause = swapCause(b);
    if (!cause) continue;
    const decided = await runFailPoint({ agent: { gateway: b.gateway, agentId: b.agentId, name: b.name }, cause, attempt: SWAP_ATTEMPT, candidates: swapCandidates(agents, b, bridged) });
    const to = decided.skip ? undefined : decided.to;
    if (to) bridged.add(to);
    plan.push({ id: b.id, name: b.name, room: b.room, ...(b.topic ? { topic: b.topic } : {}), cause, causeText: CAUSES[cause], ...(b.reason ? { reason: b.reason } : {}), ...(b.task ? { task: b.task.seq } : {}), release: `hxaioa ctx release ${b.id} revoke`, ...(to ? { to, command: redispatch(b, to) } : {}) });
  }
  return plan;
}

function planLine(s, applied) {
  const head = `${s.name} (ctx:${s.id}) ${s.causeText}${s.reason ? ` (${s.reason})` : ""}${s.task ? `, 派活 #${s.task}` : ""}`;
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
    if (v.apply) for (const s of plan) await call(p, "POST", `${PATH_CTX}/grants/${enc(s.id)}/release`, { action: "revoke" });
    if (v.json) return out(JSON.stringify({ swaps: plan, applied: !!v.apply }, null, 2));
    if (!plan.length) return out("没有要换的: 没有超时未回复或额度 / 投递异常的桥接 Agent");
    out(plan.map((s) => planLine(s, !!v.apply)).join("\n"));
    if (!v.apply) out("加 --apply 收回上面的原令牌 (它移回 未使用), 再跑改派命令");
  },
};
