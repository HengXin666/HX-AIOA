// ACP v2 的两项客户端能力 (#126): Agent 自己的终端事件 (terminal_update / terminal_output_chunk) 与提问表单 (elicitation)
// 对齐 t3code packages/provider-acp runtimeModel.applyAcpAgentTerminalUpdate 与 adapter handleElicitation
import { DIR_OUT, JSONRPC, ST } from "./probe-agent-const.mjs";

export const TERM_CHUNK = "terminal_output_chunk";
export const TERM_UPDATE = "terminal_update";
// v2 是 elicitation/create; v1 (unstable) 是 session/elicitation, 回包把结果包在 action 里
export const ELICIT_CREATE = "elicitation/create";
const ELICIT_V1 = ["session/elicitation", "_session/elicitation"];
export const ELICIT_METHODS = new Set([ELICIT_CREATE, ...ELICIT_V1]);
const V1_WRAP = new Set(ELICIT_V1);
const ACTION_CANCEL = "cancel";
const ACTION_DECLINE = "decline";
const MODE_URL = "url";

// 声明给 Agent: 收表单提问 (url 模式不做); _meta 说明收 Agent 终端的 v2 事件 (规范里这两种更新没有对应的能力位)
export const ACP2_CAPS = { elicitation: { form: {} }, _meta: { terminal_update: true, terminal_output_chunk: true } };

// 与 probe-agent-media.mjs 的 _meta 终端输出同一份存储 (s.agentTerms, 按 terminalId), tool/output 补全量时用
const TERM_MAX = 256 * 1024;
const TERM_KEEP = 64;

// 末尾不完整的 UTF-8 多字节字符从哪开始 (留到下一块再解)
function utf8End(b) {
  for (let i = b.length - 1, k = 0; i >= 0 && k < 4; i--, k++) {
    const c = b[i];
    if ((c & 0xc0) === 0x80) continue;
    const need = c >= 0xf0 ? 4 : c >= 0xe0 ? 3 : c >= 0xc0 ? 2 : 1;
    return b.length - i < need ? i : b.length;
  }
  return b.length;
}

// data 是 base64 字节; 跨块截断的多字节字符留在 pend 里
function decode(pend, b64) {
  const buf = Buffer.concat([pend ?? Buffer.alloc(0), Buffer.from(String(b64 ?? ""), "base64")]);
  const end = utf8End(buf);
  return { text: buf.subarray(0, end).toString("utf8"), pend: end < buf.length ? buf.subarray(end) : null };
}

/** v2 终端事件并进 s.agentTerms; 不是这两种更新返回 false */
export function agentTermV2(s, u) {
  if (u?.sessionUpdate !== TERM_CHUNK && u?.sessionUpdate !== TERM_UPDATE) return false;
  const tid = u.terminalId;
  if (!tid) return true;
  s.agentTerms = s.agentTerms ?? new Map();
  s.agentPend = s.agentPend ?? new Map();
  const t = s.agentTerms.get(tid) ?? { output: "", truncated: false, exitStatus: null };
  let pend = s.agentPend.get(tid) ?? null;
  if (u.sessionUpdate === TERM_CHUNK) {
    const d = decode(pend, u.data);
    t.output += d.text;
    pend = d.pend;
  } else {
    // output 是整份替换 (null = 清空)
    if (u.output !== undefined) {
      const d = u.output === null ? { text: "", pend: null } : decode(null, u.output.data);
      t.output = d.text;
      t.truncated = false;
      pend = d.pend;
    }
    if (u.exitStatus) {
      if (pend) t.output += pend.toString("utf8");
      pend = null;
      t.exitStatus = { exitCode: u.exitStatus.exitCode ?? null, signal: u.exitStatus.signal ?? null };
    } else if (u.exitStatus === null) t.exitStatus = null;
  }
  if (t.output.length > TERM_MAX) {
    t.output = t.output.slice(-TERM_MAX);
    t.truncated = true;
  }
  if (pend) s.agentPend.set(tid, pend);
  else s.agentPend.delete(tid);
  s.agentTerms.delete(tid);
  s.agentTerms.set(tid, t);
  if (s.agentTerms.size > TERM_KEEP) s.agentTerms.delete(s.agentTerms.keys().next().value);
  return true;
}

// 进程退出时 agentReqs 已清空, 留下的旧提问不算
const pendingCount = (s) => (s.perms?.size ?? 0) + [...(s.elicits?.keys() ?? [])].filter((id) => s.agentReqs.has(id)).length;

// 网页回的结果按请求的方法包: v1 是 {action: {action, content}}; 日志记 v2 形状 (各端时间线据此收起提问卡, 记一行)
function send(s, id, method, result) {
  s.proc?.write({ jsonrpc: JSONRPC, id, result: V1_WRAP.has(method) ? { action: result } : result });
  s.record?.(DIR_OUT, { jsonrpc: JSONRPC, id, result });
}

function settle(s) {
  if (s.info.state === ST.waiting && !pendingCount(s)) s.set({ state: s.turn ? ST.running : ST.idle, pending: 0 });
  else s.set({ pending: pendingCount(s) });
}

/** Agent 发来的、交给网页回答的请求 (现在只有提问表单): 记下等网页回包 */
export function webAsk(s, m) {
  if (!ELICIT_METHODS.has(m.method)) return s.agentReqs.add(m.id);
  // 只声明了表单模式: url 模式直接回 decline
  if (m.params?.mode === MODE_URL) return send(s, m.id, m.method, { action: ACTION_DECLINE });
  s.elicits = s.elicits ?? new Map();
  for (const id of s.elicits.keys()) if (!s.agentReqs.has(id)) s.elicits.delete(id);
  s.agentReqs.add(m.id);
  s.elicits.set(m.id, m.method);
  s.set({ state: ST.waiting, pending: pendingCount(s) });
}

/** 网页对 Agent 请求的回包 (acp_out 里不带 method 的): 转给 Agent, 日志照记 (时间线据此收起提问卡) */
export function webReply(s, m) {
  if (!s.agentReqs.has(m.id) || !s.live()) return;
  s.agentReqs.delete(m.id);
  const method = s.elicits?.get(m.id);
  if (!method) return s.proc?.write({ jsonrpc: JSONRPC, id: m.id, ...(m.error ? { error: m.error } : { result: m.result ?? null }) });
  s.elicits.delete(m.id);
  if (m.error) {
    s.proc?.write({ jsonrpc: JSONRPC, id: m.id, error: m.error });
    s.record?.(DIR_OUT, { jsonrpc: JSONRPC, id: m.id, error: m.error });
  } else send(s, m.id, method, m.result ?? { action: ACTION_CANCEL });
  settle(s);
}

/** 停止 (session/cancel) 时: 没答的提问一律回 cancel (ACP 要求客户端收尾未决请求) */
export function cancelElicits(s) {
  if (!s.elicits?.size) return;
  for (const [id, method] of [...s.elicits]) {
    s.agentReqs.delete(id);
    s.elicits.delete(id);
    if (s.live()) send(s, id, method, { action: ACTION_CANCEL });
  }
  settle(s);
}
