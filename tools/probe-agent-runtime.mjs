// 会话运行时语义 (对齐 t3code AcpSessionRuntime): 停止超时, 提示词串行, 探针重启时收尾没结束的一轮, 无界面登录限制
import os from "node:os";
import { queuePush } from "./probe-agent-queue.mjs";
import { AcpProc, RPC_ERR } from "./probe-agent-acp.mjs";
import {
  M, DIR_IN, DIR_OUT, JSONRPC, CLIENT_INFO, INIT_TIMEOUT_MS, AUTH_TIMEOUT_MS, CANCEL_TIMEOUT_MS, STOP_CANCELLED, QUEUED_KEY, TXT_CANCEL_KILLED, INTERRUPTED, REASON_PROBE_RESTART,
  USAGE_LIMIT, USAGE_LIMIT_RE,
} from "./probe-agent-const.mjs";
import { ELICIT_METHODS, cancelElicits } from "./probe-agent-acp2.mjs";
export { webAsk, webReply, agentTermV2, ACP2_CAPS } from "./probe-agent-acp2.mjs";

// 网页自己会答的 Agent -> 客户端请求 (提问表单): 其余探针直接回 -32601, 免得 Agent 一直等
const WEB_AGENT_METHODS = new Set(ELICIT_METHODS);
export const webAnswers = (method) => WEB_AGENT_METHODS.has(method);

// 登录方式要在终端里跑命令或设环境变量的, 不能无界面调 authenticate
export function headlessAuthErr(m) {
  if (m?.type === "terminal") return new Error(`${m.name ?? m.id}: 要在主机终端里运行 Agent 完成登录`);
  if (m?.type === "env_var") {
    const vars = (Array.isArray(m.vars) ? m.vars.map((v) => v?.name) : [m.varName]).filter(Boolean).join(", ");
    return new Error(`${m.name ?? m.id}: 要在实例环境变量里设 ${vars || "登录用的变量"} 后重新新建会话`);
  }
  return null;
}

// 没有等登录的会话时: 起临时进程 initialize + authenticate 后退出 (凭据由 Agent 自己落盘)
export async function authOnce(inst, methodId) {
  const proc = new AcpProc({ cmd: inst.cmd, args: inst.args, env: inst.env, cwd: os.homedir(), onRecord: () => {} });
  try {
    const init = await proc.request(M.init, { protocolVersion: 1, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false }, clientInfo: CLIENT_INFO }, INIT_TIMEOUT_MS);
    const method = (init?.authMethods ?? []).find((m) => m?.id === methodId);
    if (!method) throw new Error(`没有这个登录方式: ${methodId}`);
    const bad = headlessAuthErr(method);
    if (bad) throw bad;
    await proc.request(M.auth, { methodId }, AUTH_TIMEOUT_MS);
    return { authenticated: true };
  } finally {
    proc.kill();
  }
}

// 停止: 等 prompt 回包最多 CANCEL_TIMEOUT_MS, 期间 info.stopping=true; 超时合成 cancelled 回包并结束进程
export function startCancel(s) {
  cancelElicits(s);
  const turn = s.turn;
  if (!turn || turn.cancelling) return;
  turn.cancelling = true;
  s.set({ stopping: true });
  turn.cancelTimer = setTimeout(() => cancelTimedOut(s, turn), s.core.cancelMs ?? CANCEL_TIMEOUT_MS);
  turn.cancelTimer.unref?.();
}

function cancelTimedOut(s, turn) {
  if (s.turn !== turn) return;
  const c = s.fromClients.get(turn.pid);
  s.fromClients.delete(turn.pid);
  s.record(DIR_IN, { jsonrpc: JSONRPC, id: turn.pid, result: { stopReason: STOP_CANCELLED } }, c);
  s.killReason = TXT_CANCEL_KILLED;
  s.proc?.kill();
}

// 这一轮还在跑时客户端又发 session/prompt: 进探针队列, 回包 result.hxQueued = 排队 id (不记日志, 不结束任何一轮)
export function queueBusy(s, conn, cid, blocks) {
  const reply = (x) => conn.push({ t: "acp", sid: s.id, m: { jsonrpc: JSONRPC, id: cid, ...x } });
  try {
    reply({ result: { [QUEUED_KEY]: queuePush(s, blocks).id } });
  } catch (e) {
    reply({ error: { code: RPC_ERR.invalid, message: e.message } });
  }
}

const TXT_NOT_READY = "Agent 还在启动或正在换 Agent, 等它就绪再试";
// 会话没就绪 (notReady) 时客户端发来的消息: prompt 进探针队列 (回 hxQueued), 就绪后 readyDrain 按顺序发出; 其余请求回错, 通知丢掉
export function holdUntilReady(s, conn, m) {
  if (m.id === undefined) return;
  if (m.method === M.prompt) {
    s.startQ = true;
    return queueBusy(s, conn, m.id, m.params?.prompt);
  }
  conn.push({ t: "acp", sid: s.id, m: { jsonrpc: JSONRPC, id: m.id, error: { code: RPC_ERR.invalid, message: TXT_NOT_READY } } });
}

// 探针启动时: 最后一轮的 session/prompt 没有回包 (探针被杀或重启), 补 _hx/interrupted 与合成的 cancelled 回包, 网页显示为已中断
export function recoverInterrupted(s) {
  const log = s.log;
  const last = log.turns.at(-1);
  if (!log.size || !last || last.off >= log.size) return 0;
  const open = new Set();
  for (const { e } of log.read(last.off, log.size)) {
    const m = e?.m ?? {};
    if (e.dir === DIR_OUT && m.method === M.prompt && m.id !== undefined) open.add(m.id);
    else if (e.dir === DIR_IN && m.method === undefined && m.id !== undefined) open.delete(m.id);
  }
  // 探针启动时还没有客户端, 也还没建好广播: 只写日志 (经 s.record 会在初始化前调到广播而抛错, 只补半截)
  for (const id of open) {
    log.append(DIR_OUT, { jsonrpc: JSONRPC, method: INTERRUPTED, params: { reason: REASON_PROBE_RESTART } });
    log.append(DIR_IN, { jsonrpc: JSONRPC, id, result: { stopReason: STOP_CANCELLED } });
  }
  return open.size;
}

// 额度用完的恢复时间 (对齐 t3code 的 rate limit 提示): 各家错误文本不同, 认得出的几种
//   "...|1733068800" (Claude Code, 秒级时间戳); "resets at 2026-12-01T10:00:00Z" / "reset at ..." (ISO);
//   "try again in 4 days 2 hours" / "try again in 1h 30m" / "retry after 20s" (相对); "resets 3pm" / "try again at 15:45" (本机时区的下一个这个钟点)
const SEC = 1000;
const UNIT_MS = { d: 86400 * SEC, h: 3600 * SEC, m: 60 * SEC, s: SEC };
const EPOCH_RE = /\|(\d{10})(?:\D|$)/;
const ISO_RE = /(?:reset|again|until|after)\D{0,12}?(\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2})?(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?)/i;
const REL_RE = /(?:try again|retry|resets?|available again|wait)\s+(?:in|after)\s+((?:\d+(?:\.\d+)?\s*[a-z]+[\s,]*(?:and\s+)?)+)/i;
const PART_RE = /(\d+(?:\.\d+)?)\s*(d|day|h|hr|hour|m|min|minute|s|sec|second)s?\b/gi;
const CLOCK_RE = /(?:resets?|try again)\s+(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)?(?![\d:-])/i;
const HALF_DAY = 12;

export function usageReset(text, now = Date.now()) {
  const t = String(text ?? "");
  const ep = EPOCH_RE.exec(t);
  if (ep) return Number(ep[1]) * SEC;
  const iso = ISO_RE.exec(t);
  if (iso) {
    const v = Date.parse(iso[1].replace(" ", "T"));
    if (Number.isFinite(v)) return v;
  }
  const rel = REL_RE.exec(t);
  if (rel) {
    let ms = 0;
    for (const [, n, u] of rel[1].matchAll(PART_RE)) ms += Number(n) * UNIT_MS[u[0].toLowerCase()];
    if (ms > 0) return now + Math.round(ms);
  }
  const ck = CLOCK_RE.exec(t);
  if (ck && (ck[2] !== undefined || ck[3])) {
    let h = Number(ck[1]) % HALF_DAY;
    if (!ck[3]) h = Number(ck[1]);
    else if (ck[3].toLowerCase() === "pm") h += HALF_DAY;
    const d = new Date(now);
    d.setHours(h, Number(ck[2] ?? 0), 0, 0);
    if (d.getTime() <= now) d.setDate(d.getDate() + 1);
    return d.getTime();
  }
  return undefined;
}

// info.err 的结构化部分: 额度用完时带恢复时间; 其余错误没有
export function errInfo(err) {
  if (typeof err !== "string" || !err || !(err.startsWith(USAGE_LIMIT) || USAGE_LIMIT_RE.test(err))) return undefined;
  const resetAt = usageReset(err);
  return resetAt ? { kind: USAGE_LIMIT, resetAt } : { kind: USAGE_LIMIT };
}

// 用量存进 info.usage (只存不广播, 见 publicInfo): 上下文 ctx, 累计费用 cost, 累计 token tot { in, out, cr, cw }, 上下文窗口 win [模型, 窗口]。
// 探针重启, 恢复, 换 Agent 都是新进程, 新进程的费用从 0 计, 以进程起来时的累计为底数接着加, 底栏不清零;
// token 按每轮回包的 usage 累加 (网页只加载最近几轮, 累计以这里为准)。claude-acp 每次开始思考发一次 used:0, 已有读数时不当真
const COST_DIGITS = 1e6;
const TOT_KEYS = { in: "inputTokens", out: "outputTokens", cr: "cachedReadTokens", cw: "cachedWriteTokens" };
const count = (v) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0);
export function seedUsage(s) {
  const u = s.info.usage;
  if (Array.isArray(u?.ctx) && u.ctx.length === 2) s.stats.ctx = u.ctx;
  if (typeof u?.cost === "number") s.stats.cost = u.cost;
  if (u?.tot && typeof u.tot === "object") s.stats.tot = Object.fromEntries(Object.keys(TOT_KEYS).map((k) => [k, count(u.tot[k])]));
  usageNewProc(s);
}

function saveUsage(s) {
  const st = s.stats;
  const win = s.info.usage?.win;
  s.info.usage = { ...(st.ctx ? { ctx: st.ctx } : {}), ...(st.cost !== undefined ? { cost: st.cost } : {}), ...(st.tot ? { tot: st.tot } : {}), ...(win ? { win } : {}) };
}

// 轮末: 这一轮回包带的 token 数加进累计 (停止时 Agent 回 usage:null, 不加); 原样返回 usage
export function addTurnUsage(s, usage) {
  if (!usage || typeof usage.outputTokens !== "number") return usage;
  const t = s.stats.tot ?? { in: 0, out: 0, cr: 0, cw: 0 };
  for (const [k, f] of Object.entries(TOT_KEYS)) t[k] += count(usage[f]);
  s.stats.tot = t;
  saveUsage(s);
  return usage;
}

// 上下文窗口跟着持久化: 同一模型下不缩小 (Claude [1m] 会话重启恢复后 claude-acp 回报 140K, 实际仍是 1M); 换了模型 (或换了 Agent) 照新报的
function windowOf(s, size) {
  const model = s.info.model ?? "";
  const win = s.info.usage?.win;
  const keep = Array.isArray(win) && win[0] === model && win[1] > size ? win[1] : size;
  s.info.usage = { ...s.info.usage, win: [model, keep] };
  return keep;
}

export function usageNewProc(s) {
  s.costBase = s.stats.cost ?? 0;
}

export function trackUsage(s, u) {
  const st = s.stats;
  const used = Number(u.used);
  const size = Number(u.size);
  if (Number.isFinite(used) && size > 0 && !(used === 0 && st.ctx?.[0] > 0)) st.ctx = [used, windowOf(s, size)];
  if (typeof u.cost?.amount === "number") st.cost = Math.round(((s.costBase ?? 0) + u.cost.amount) * COST_DIGITS) / COST_DIGITS;
  saveUsage(s);
}

// 客户端设的配置 / 模式和当前一样: 不转给 Agent, 不记日志 (时间线不出 "已切换"), 直接回当前值 (t3code setConfigOption 同样跳过已是当前值的写)
export function sameAsCurrent(s, method, p) {
  if (method === M.setConfig) return s.info.caps?.configOptions?.some((o) => o.id === p.configId && o.currentValue === p.value) === true;
  if (method === M.setMode) return typeof p.modeId === "string" && s.info.modes?.currentModeId === p.modeId;
  return false;
}

export function replyCurrent(s, conn, cid, method) {
  const result = method === M.setConfig ? { configOptions: s.info.caps?.configOptions ?? [] } : {};
  conn.push({ t: "acp", sid: s.id, m: { jsonrpc: JSONRPC, id: cid, result } });
}
