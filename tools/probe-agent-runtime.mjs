// 会话运行时语义 (对齐 t3code AcpSessionRuntime): 停止超时, 提示词串行, 探针重启时收尾没结束的一轮, 无界面登录限制
import os from "node:os";
import { queuePush } from "./probe-agent-queue.mjs";
import { AcpProc, RPC_ERR } from "./probe-agent-acp.mjs";
import {
  M, DIR_IN, DIR_OUT, JSONRPC, CLIENT_INFO, INIT_TIMEOUT_MS, AUTH_TIMEOUT_MS, CANCEL_TIMEOUT_MS, STOP_CANCELLED, QUEUED_KEY, TXT_CANCEL_KILLED, INTERRUPTED, REASON_PROBE_RESTART,
} from "./probe-agent-const.mjs";

// 网页自己会答的 Agent -> 客户端请求 (现在没有): 其余探针直接回 -32601, 免得 Agent 一直等
const WEB_AGENT_METHODS = new Set();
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

// "拒绝并说明" 的说明还没发出去进程就没了: 放进探针队列, 不丢
export function saveQueued(s) {
  const text = s.queued;
  s.queued = null;
  if (!text) return;
  try {
    queuePush(s, [{ type: "text", text }]);
  } catch (e) {
    console.error(`会话 ${s.id} 说明排队失败: ${e.message}`);
  }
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
  for (const id of open) {
    s.record(DIR_OUT, { jsonrpc: JSONRPC, method: INTERRUPTED, params: { reason: REASON_PROBE_RESTART } });
    s.record(DIR_IN, { jsonrpc: JSONRPC, id, result: { stopReason: STOP_CANCELLED } });
  }
  return open.size;
}
