// hxaioa ctx pool (#1251): 人员池一处看清 谁在干活 (哪个议题, 在做什么), 谁空闲可直接复用, 还有多少未接入的, 额度剩多少; 取 /ctx/agents?pick=1 一次
import { PATH_AGENTS, quotaText, sizeTag } from "./ctx-dispatch.mjs";
import { quotaAmple } from "./proto.mjs";
import { call, quotaOpts } from "./http.mjs";
import { ago, settledBusy } from "./ctx-bridges.mjs";
export { LOCAL_SUB, LOCAL_USAGE } from "./ctx-local.mjs"; // 本地 Agent 进人员池 (#2419): 上报与 ctl 子命令经这里挂进 hxaioa ctx

// 来源 protocol/src/v1/ctx-bridges.ts CTX_BRIDGE_STATE_LABEL 与 agent-pool.ts POOL_WORKING
const LABEL = { pending: "待报到", working: "进行中", idle: "空闲", timeout: "超时未回复", error: "异常" };
const WORKING = ["working"];
// 在干活 (#2024, 同协议 bridgeWorking): 回合在跑且工作区通; 工作区不通的 (wsBlock) 不算
const working = (a) => WORKING.includes(a.bridge?.state) && !a.bridge?.wsBlock;
const STUCK = ["timeout", "error"];
const FRESH_MAX = 5;
// 来源 protocol/src/v1/dispatch-fail.ts (#1294, #2234): 派活没接成各类, 拒接类冷却 30 分钟并已自动规范初始化重接
const FAIL_LABEL = { policy_refused: "策略拒接", no_workspace: "工作区没开", no_quota: "没额度", no_auth: "没登录", timeout: "超时没回应" };
const REFUSED_MARK = "拒接 · 正在重接, 30 分钟内不另派";
const SAID_CLIP = 40;
const out = (s) => process.stdout.write(`${s}\n`);
const idOf = (a) => `${a.gateway}/${a.agentId}`;
const where = (b) => (b.topic ? `议题 #${b.topic}` : `群 ${b.room} 待命`);

/** 一行: 名字 | 议题 | 状态与在做什么 | 额度。 */
export function poolLine(a) {
  const b = a.bridge;
  if (a.refused) return `${b?.name ?? a.name} (${idOf(a)}) | ${FAIL_LABEL[a.refused.kind] ?? a.refused.kind} | ${REFUSED_MARK}: "${a.refused.said.slice(0, SAID_CLIP)}" |${quotaText(a) || " 额度未知"}`;
  // 网关快照报忙但本服务的回合已落定 (#2254): 写明不是在干活, 带快照动态与时间
  const gwNote = b && settledBusy({ ...b, busy: a.busy }) ? ` (网关报忙, 回合已落定${a.activity ? `, 快照动态 ${a.activity}` : ""}${a.activityAt ? `, ${ago(a.activityAt, Date.now())}` : ""})` : "";
  const doing = b ? `${LABEL[b.state] ?? b.state}${b.reason ? `: ${b.reason}` : gwNote ? "" : a.activity ? `: ${a.activity}` : ""}${gwNote}` : a.busy ? `忙${a.activity ? `: ${a.activity}` : ""}` : "空闲";
  // 工作区不通 (#2024, 协议 wsBlockOf: 自检没过或接入没带工作区): 标原因与一键修复, 不可派
  const stale = b?.wsBlock ? ` | ${b.wsBlock} (hxaioa ctx reconnect ${b.id})` : "";
  return `${b?.name ?? a.name} (${idOf(a)}) | ${b ? where(b) : "未接入"} | ${doing}${stale} |${quotaText(a) || " 额度未知"}`;
}

/** 分段: 在干活, 待报到, 可复用 (已接入空闲, 派活直接改议题), 未接入有额度 (前 5 个), 别处忙的, 额度用完与卡住的, 拒接过的 (#1294); 首行总数, 次行近 3 天派活没接成四类次数。
 * 口径 (#1736): 在干活, 待报到, 可复用的首行数取服务端 stats (协议 agent-pick.ts dispatchStats, 同一份判据), 分段按同样判据筛: 在干活只算本群桥接在跑的, 可复用只算桥接空闲且可派的 (同服务端 reuseBridge); 没经桥接却忙的单列 "别处忙" */
export function poolLines(r) {
  const s = r.stats ?? {};
  const pickable = new Set((r.pick ?? []).map(idOf));
  const rows = r.agents ?? [];
  const busyRows = rows.filter(working);
  const elsewhere = rows.filter((a) => a.busy && !a.bridge);
  // 待报到: 接入说明送到了还没报到, 忙但没开工, 不算在干活 (#1795)
  const pending = rows.filter((a) => a.bridge?.state === "pending");
  // 忙但回合已落定 (#2254, 同协议 dispatchStats.busySettled): 多为网关快照报忙, 不算在干活, 也不可派
  const settled = rows.filter((a) => a.bridge && settledBusy({ ...a.bridge, busy: a.busy }));
  const reusable = (r.pick ?? []).filter((a) => a.bridge?.state === "idle");
  const fresh = (r.pick ?? []).filter((a) => !a.attached && !a.bridge);
  const refused = rows.filter((a) => a.refused && !busyRows.includes(a));
  const blocked = rows.filter((a) => !pickable.has(idOf(a)) && !busyRows.includes(a) && !elsewhere.includes(a) && !settled.includes(a) && !a.refused && (a.quotaOut || a.quotaLeft === 0 || STUCK.includes(a.bridge?.state)));
  const sec = (title, list, max = list.length) => [`${title} ${list.length}:`, ...list.slice(0, max).map((a) => `  ${poolLine(a)}`), ...(list.length > max ? [`  ... 另 ${list.length - max} 个 (hxaioa ctx agents --pick)`] : [])];
  const stale = rows.filter((a) => a.bridge?.wsBlock).length;
  const head = `共 ${s.total ?? rows.length} 个: 在干活 ${s.working ?? busyRows.length}, 待报到 ${s.pending ?? pending.length}${(s.busySettled ?? settled.length) ? `, 网关报忙但回合已落定 ${s.busySettled ?? settled.length}` : ""}, 可复用 ${s.reusable ?? reusable.length}${stale ? `, 工作区不通 ${stale} (hxaioa ctx reconnect --stale 一次重开)` : ""}, 未接入有额度 ${fresh.filter((a) => (a.quotaLeft ?? 0) > 0).length}, 额度用完 ${s.quotaOut ?? 0}, 可派里额度充足 ${(r.pick ?? []).filter(quotaAmple).length}`;
  const first = (r.pick ?? [])[0];
  const next = !first ? "没有可派的人" : reusable.includes(first) ? `下一个派活会复用 ${first.bridge?.name ?? first.name}${sizeTag(first)} (hxaioa ctx dispatch auto)` : `${reusable.length ? "可复用的额度小, 排在后面" : "没有可复用的"}, 下一个派活接新的 ${first.name}${sizeTag(first)}`;
  const fails = r.fails ? [`近 3 天派活没接成: ${Object.entries(FAIL_LABEL).map(([k, v]) => `${v} ${r.fails[k] ?? 0}`).join(", ")}`] : [];
  return [head, ...fails, ...sec("在干活", busyRows), ...(pending.length ? sec("待报到 (没开工)", pending) : []), ...(settled.length ? sec("网关报忙但回合已落定 (不算在干活, 不可派)", settled) : []), ...sec("可复用", reusable), ...sec("未接入可派", fresh, FRESH_MAX), ...(elsewhere.length ? sec("别处忙 (不经本群派活)", elsewhere) : []), ...(blocked.length ? sec("额度用完或卡住", blocked) : []), ...(refused.length ? sec("拒接冷却中 (正在重接, 30 分钟后可派)", refused) : []), next].join("\n");
}

export const POOL_SUB = {
  async pool(p, v) {
    const r = await call(p, "GET", `${PATH_AGENTS}?pick=1`, undefined, quotaOpts);
    if (v.json) return out(JSON.stringify(r, null, 2));
    out(poolLines(r));
    for (const e of r.errors ?? []) process.stderr.write(`网关 ${e.gateway} 取不到: ${e.error}\n`);
  },
};
