// hxaioa ctx bridges (#998 片5): 桥接 Agent 监控, 每个一行: 群 / 议题, 状态, 派活, 最后活动, 网关忙闲与额度; --json 给轮询账本
import { PATH_CTX } from "./ctx-listen.mjs";
import { PATH_AGENTS } from "./ctx-dispatch.mjs";
import { call } from "./http.mjs";

// 来源 protocol/src/v1/ctx-bridges.ts PATH_CTX_BRIDGES / CTX_BRIDGE_STATE_LABEL
export const PATH_BRIDGES = `${PATH_CTX}/bridges`;
const LABEL = { pending: "待确认", working: "进行中", idle: "空闲", timeout: "超时未回复", error: "异常" };
const QUOTA_OUT = "额度用完";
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
  return { ...b, state, label: LABEL[state] ?? state, ...(reason ? { reason } : {}), busy: a.busy, ...(a.quotaLeft !== undefined ? { quotaLeft: a.quotaLeft } : {}), ...(a.quotaFull === true ? { quotaFull: true } : {}) };
}

export function bridgeLine(b, now) {
  const where = `群 ${b.room}${b.topic ? ` 议题 #${b.topic}` : ""}`;
  const state = b.reason ? `${b.label}: ${b.reason}` : b.label;
  const task = b.task ? `派活 #${b.task.seq}` : "派活 无";
  const gw = b.busy === undefined ? `网关 ${b.gateway}` : `网关 ${b.busy ? "忙" : "闲"}${b.quotaLeft !== undefined ? ` 额度剩 ${b.quotaLeft}%` : ""}`;
  return `${b.name} | ${where} | ${state} | ${task} | 最后活动 ${ago(b.lastActive, now)} | ${gw}`;
}

export const BRIDGES_SUB = {
  async bridges(p, v) {
    const r = await call(p, "GET", PATH_BRIDGES);
    // 网关忙闲与额度取不到不影响列表
    const agents = await call(p, "GET", `${PATH_AGENTS}?quota=1`, undefined, { retry5xx: false }).then((x) => x.agents ?? [], () => []);
    const byKey = new Map(agents.map((a) => [`${a.gateway}/${a.agentId}`, a]));
    const list = r.bridges.map((b) => merge(b, byKey.get(`${b.gateway}/${b.agentId}`)));
    if (v.json) return out(JSON.stringify({ bridges: list, now: r.now }, null, 2));
    out(list.length ? list.map((b) => bridgeLine(b, r.now)).join("\n") : "(没有桥接 Agent; 用 hxaioa ctx dispatch 接入)");
  },
};
