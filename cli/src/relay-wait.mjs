// 等待挂在 VPS 读副本上 (#1837): ctx sub / dispatch --confirm 的操作状态, ask --wait 的回复到, 先长轮询 hxoad, 不再每次到主 DO 开一条流 WS 再断开
// 契约 docs/api/ctx-relay.md "等待挂在副本上"; 副本答不了返回原因, 调用方当次改开 CF 的 WS 并带上它 (同 ctx await)
import { headers, longPollTimeout } from "./http.mjs";
import { STOPPED } from "./relay.mjs";
import { PATH_CTX } from "./paths.gen.mjs";

// 协议 CTX_STREAM_MAX_WAIT_S; 副本一次最多挂这么久
const MAX_WAIT_S = 55;
const OPS_PATH = `${PATH_CTX}/ops`;
const DISPATCH_PATH = `${PATH_CTX}/dispatch`;
const NO_PATH = "relay_not_found";
// 等待的调用方 (协议 CTX_WAIT_CALLER_HEADER): CF 计量入口名多一段 " · <调用方>"
export const CALLER_HEADER = "X-Aioa-Caller";

const qsOf = (q) => new URLSearchParams(Object.entries(q).filter(([, x]) => x !== undefined && x !== ""));

async function relayJson(p, path, waitS, signal) {
  const r = await p.relay.get(path, headers(p.key), longPollTimeout(waitS), fetch, signal);
  if (!r.res) return { why: r.why ?? NO_PATH };
  if (!r.res.ok) return { why: "relay_down" };
  const body = await r.res.json().catch(() => null);
  return body ? { body } : { why: "relay_down" };
}

/**
 * 操作状态的同形长轮询: 第一问不带 cursor 拿此刻的在跑回合 (同 WS 连上的快照), 之后带 cursor 等新帧;
 * relay 连接重连过时副本回重连前没交出的帧与重连时的快照: 先交帧再交快照 (同 WS 断线重连的先后)。
 * q 是过滤 (agent / room); 返回 "stop" (中止) 或副本答不了的原因。
 */
export async function viaRelayOps(p, q, { onSnap, onOp }, signal, left = () => MAX_WAIT_S) {
  let cursor;
  while (!signal.aborted) {
    const wait = cursor === undefined ? 0 : Math.min(MAX_WAIT_S, left());
    const r = await relayJson(p, `${OPS_PATH}?${qsOf({ ...q, cursor, wait })}`, wait, signal);
    if (signal.aborted || r.why === STOPPED) return STOPPED;
    if (r.why) return r.why;
    for (const o of r.body.ops ?? []) await onOp(o);
    if (Array.isArray(r.body.snap)) await onSnap({ ops: r.body.snap, ts: Date.now() });
    if (typeof r.body.cursor !== "string") return "relay_down";
    cursor = r.body.cursor;
  }
  return STOPPED;
}

/**
 * ask 回复到的同形长轮询: 帧数大于 n (或 relay 重连过) 时调 check (调用方去 CF 取一次), check 返回 true 就结束; 到 until 为止。
 * 返回 "stop" (等完, 中止或到点) 或副本答不了的原因。
 */
export async function viaRelayAsk(p, messageId, until, check, signal) {
  let n = 0;
  let gen;
  for (;;) {
    const left = Math.ceil((until - Date.now()) / 1000);
    if (signal?.aborted || left <= 0) return STOPPED;
    const wait = Math.min(MAX_WAIT_S, left);
    const r = await relayJson(p, `${DISPATCH_PATH}/${encodeURIComponent(messageId)}?${qsOf({ wait, n, gen })}`, wait, signal);
    if (signal?.aborted || r.why === STOPPED) return STOPPED;
    if (r.why) return r.why;
    if (Number.isInteger(r.body.n)) n = r.body.n;
    if (Number.isInteger(r.body.gen)) gen = r.body.gen;
    if (r.body.asked && (await check())) return STOPPED;
  }
}
