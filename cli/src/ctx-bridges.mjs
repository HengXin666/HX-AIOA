// hxaioa ctx bridges (#998 片5): 桥接 Agent 监控, 每个一行: 群 / 议题, 状态, 派活, 最后活动, 网关忙闲与额度; --json 给轮询账本
import { PATH_CTX } from "./ctx-listen.mjs";
import { PATH_AGENTS } from "./ctx-dispatch.mjs";
import { call, quotaOpts } from "./http.mjs";
import { PATH_CTX_BRIDGES as PATH_BRIDGES, PATH_CTX_IDLE } from "./paths.gen.mjs";

// 来源 protocol/src/v1/ctx-bridges.ts PATH_CTX_BRIDGES / CTX_BRIDGE_STATE_LABEL
export { PATH_BRIDGES };
const LABEL = { pending: "待确认", working: "进行中", idle: "空闲", timeout: "超时未回复", error: "异常" };
const QUOTA_OUT = "额度用完";
const UNKNOWN = "忙闲额度未知";
const MIN = 60_000;

const out = (s) => process.stdout.write(`${s}\n`);

/** 多久前: 不到 1 分钟写 刚刚, 不到 1 小时写 N 分钟前, 否则 N 小时前; 没有写 无。 */
export function ago(at, now) {
  if (!at) return "无";
  const m = Math.floor((now - at) / MIN);
  return m < 1 ? "刚刚" : m < 60 ? `${m} 分钟前` : `${Math.floor(m / 60)} 小时前`;
}

/** 合并网关的忙闲与额度: 额度用完 (quotaLeft 为 0) 且本身不是异常的记成异常, 原来不是空闲的把原状态带进原因 (如 额度用完, 超时未回复); quotaFull 是每项都没用 (满额未用), 只透出不改状态。 */
export function merge(b, a) {
  if (!a) return { ...b, label: LABEL[b.state] ?? b.state };
  const empty = a.quotaLeft === 0;
  const state = empty && b.state !== "error" ? "error" : b.state;
  const was = b.state === "idle" ? "" : `, ${LABEL[b.state] ?? b.state}${b.reason ? `: ${b.reason}` : ""}`;
  const reason = empty && b.state !== "error" ? `${QUOTA_OUT}${was}` : b.reason;
  return { ...b, state, label: LABEL[state] ?? state, ...(reason ? { reason } : {}), busy: a.busy, ...(a.quotaLeft !== undefined ? { quotaLeft: a.quotaLeft } : a.quotaError ? { quotaError: a.quotaError } : {}), ...(a.quotaFull === true ? { quotaFull: true } : {}) };
}

export function bridgeLine(b, now) {
  const where = `群 ${b.room}${b.topic ? ` 议题 #${b.topic}` : ""}`;
  const state = b.reason ? `${b.label}: ${b.reason}` : b.label;
  const task = b.task ? `派活 #${b.task.seq}` : "派活 无";
  const gw = b.busy === undefined ? `网关 ${b.gateway} ${UNKNOWN}` : `网关 ${b.busy ? "忙" : "闲"}${b.quotaLeft !== undefined ? ` 额度剩 ${b.quotaLeft}%` : b.quotaError ? " 额度未知" : ""}`;
  return `${b.name} | ${where} | ${state}${b.noWorkspace ? " | 旧接入没带工作区, 连不上 (hxaioa ctx reconnect " + b.id + ")" : ""} | ${task} | 最后活动 ${ago(b.lastActive, now)} | ${gw}`;
}

export const BRIDGES_SUB = {
  async bridges(p, v) {
    // 两个请求一起发 (#1033 片5): 列表本身快, 网关忙闲与额度慢时最多等 AGENTS_TIMEOUT_MS, 取不到照样列, 标 忙闲额度未知
    const [r, ag] = await Promise.all([
      call(p, "GET", PATH_BRIDGES),
      call(p, "GET", `${PATH_AGENTS}?quota=1`, undefined, { ...quotaOpts, retry5xx: false }).then(
        (x) => ({ agents: x.agents ?? [], errors: x.errors ?? [] }),
        (e) => ({ agents: [], errors: [{ error: e.message }] }),
      ),
    ]);
    const byKey = new Map(ag.agents.map((a) => [`${a.gateway}/${a.agentId}`, a]));
    const list = r.bridges.map((b) => merge(b, byKey.get(`${b.gateway}/${b.agentId}`)));
    for (const e of ag.errors) process.stderr.write(`${e.gateway ? `网关 ${e.gateway} ` : ""}${UNKNOWN}: ${e.error}\n`);
    if (v.json) return out(JSON.stringify({ bridges: list, now: r.now, ...(ag.errors.length ? { agentErrors: ag.errors } : {}) }, null, 2));
    out(list.length ? list.map((b) => bridgeLine(b, r.now)).join("\n") : "(没有桥接 Agent; 用 hxaioa ctx dispatch 接入)");
  },
};

// hxaioa ctx idle (#1853 d13): 无人干活对账上一轮的记录; --run 立即跑一轮, --force 忽略 3 小时去重
const KIND = { idle: "无人干活", pending: "待报到超时", board: "看板假进行中", close: "可结单" };
const stamp = (at) => new Date(at).toISOString().replace("T", " ").slice(0, 16) + " UTC";

/** 一轮对账的文字: 首行 时间 判出 N (按类) 去重 M 要送 K, 每条送达一行 群 [第几条] 发给谁 #seq 键, 或 没发出: 原因。 */
export function idleLines(run) {
  if (!run) return ["(还没跑过对账; hxaioa ctx idle --run 立即跑一轮)"];
  const kinds = Object.entries(run.byKind ?? {}).map(([k, n]) => `${KIND[k] ?? k} ${n}`).join(", ");
  const head = `${stamp(run.at)}${run.force ? " (force)" : ""} | 判出 ${run.items}${kinds ? ` (${kinds})` : ""} | 去重 ${run.deduped}${run.force ? " (已忽略)" : ""} | 要送 ${run.due}${run.skippedNoTo ? ` | 没调度方可 @ 丢掉 ${run.skippedNoTo}` : ""}`;
  const rows = (run.rooms ?? []).map((r) => `- 群 ${r.room}${r.part ? ` 第 ${r.part} 条` : ""} | ${r.sent ? `已发给 ${r.to.join(", ")}${r.seq !== undefined ? ` #${r.seq}` : ""}` : `没发出 (要 @ ${r.to.join(", ")}): ${r.error ?? "未知"}`} | ${r.keys.join(" ")}`);
  return [head, ...(run.error ? [`判卡点失败: ${run.error}`] : []), ...rows, ...(!run.rooms?.length && !run.error ? [run.due ? "(没有送出)" : "(本轮没有要送的)"] : [])];
}

export const IDLE_SUB = {
  async idle(p, v) {
    const r = v.run ? await call(p, "POST", PATH_CTX_IDLE, { force: !!v.force }, { retry5xx: false }) : await call(p, "GET", PATH_CTX_IDLE);
    if (v.json) return out(JSON.stringify(r, null, 2));
    out(idleLines(r.run).join("\n"));
  },
};
