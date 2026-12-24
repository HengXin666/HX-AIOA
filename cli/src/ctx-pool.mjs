// hxaioa ctx pool (#1251): 人员池一处看清 谁在干活 (哪个议题, 在做什么), 谁空闲可直接复用, 还有多少未接入的, 额度剩多少; 取 /ctx/agents?pick=1 一次
import { PATH_AGENTS, quotaText } from "./ctx-dispatch.mjs";
import { call, quotaOpts } from "./http.mjs";

// 来源 protocol/src/v1/ctx-bridges.ts CTX_BRIDGE_STATE_LABEL 与 agent-pool.ts POOL_WORKING
const LABEL = { pending: "待报到", working: "进行中", idle: "空闲", timeout: "超时未回复", error: "异常" };
const WORKING = ["working", "pending"];
const STUCK = ["timeout", "error"];
const FRESH_MAX = 5;
const out = (s) => process.stdout.write(`${s}\n`);
const idOf = (a) => `${a.gateway}/${a.agentId}`;
const where = (b) => (b.topic ? `议题 #${b.topic}` : `群 ${b.room} 待命`);

/** 一行: 名字 | 议题 | 状态与在做什么 | 额度。 */
export function poolLine(a) {
  const b = a.bridge;
  const doing = b ? `${LABEL[b.state] ?? b.state}${b.reason ? `: ${b.reason}` : a.activity ? `: ${a.activity}` : ""}` : a.busy ? `忙${a.activity ? `: ${a.activity}` : ""}` : "空闲";
  return `${b?.name ?? a.name} (${idOf(a)}) | ${b ? where(b) : "未接入"} | ${doing} |${quotaText(a) || " 额度未知"}`;
}

/** 分四段: 在干活, 可复用 (已接入空闲, 派活直接改议题), 未接入有额度 (前 5 个), 额度用完与卡住的; 首行总数。 */
export function poolLines(r) {
  const s = r.stats ?? {};
  const pickable = new Set((r.pick ?? []).map(idOf));
  const rows = r.agents ?? [];
  const working = rows.filter((a) => WORKING.includes(a.bridge?.state) || (a.busy && !a.bridge));
  const reusable = (r.pick ?? []).filter((a) => a.bridge?.state === "idle" || (a.attached && !a.bridge));
  const fresh = (r.pick ?? []).filter((a) => !a.attached && !a.bridge);
  const blocked = rows.filter((a) => !pickable.has(idOf(a)) && !working.includes(a) && (a.quotaOut || a.quotaLeft === 0 || STUCK.includes(a.bridge?.state)));
  const sec = (title, list, max = list.length) => [`${title} ${list.length}:`, ...list.slice(0, max).map((a) => `  ${poolLine(a)}`), ...(list.length > max ? [`  ... 另 ${list.length - max} 个 (hxaioa ctx agents --pick)`] : [])];
  const head = `共 ${s.total ?? rows.length} 个: 在干活 ${working.length}, 可复用 ${reusable.length}, 未接入有额度 ${fresh.filter((a) => (a.quotaLeft ?? 0) > 0).length}, 额度用完 ${s.quotaOut ?? 0}`;
  const next = reusable[0] ? `下一个派活会复用 ${reusable[0].bridge?.name ?? reusable[0].name} (hxaioa ctx dispatch auto)` : fresh[0] ? `没有可复用的, 下一个派活接新的 ${fresh[0].name}` : "没有可派的人";
  return [head, ...sec("在干活", working), ...sec("可复用", reusable), ...sec("未接入可派", fresh, FRESH_MAX), ...(blocked.length ? sec("额度用完或卡住", blocked) : []), next].join("\n");
}

export const POOL_SUB = {
  async pool(p, v) {
    const r = await call(p, "GET", `${PATH_AGENTS}?pick=1`, undefined, quotaOpts);
    if (v.json) return out(JSON.stringify(r, null, 2));
    out(poolLines(r));
    for (const e of r.errors ?? []) process.stderr.write(`网关 ${e.gateway} 取不到: ${e.error}\n`);
  },
};
