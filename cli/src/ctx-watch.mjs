// hxaioa ctx watch (#1033 切片2): 外接令牌的全局消息流, 常驻一条连接收令牌可读的所有群, 一行一条 NDJSON
// 协议契约 (#1033 片1, protocol/src/v1/ctx-stream.ts): 批 { events, cursor, head, gap?: { from, to }, more? }, 事件
// { cursor, room, roomTitle, topicId?, seq, from, fromName, text, mentionsMe, kind, ts, bot? }, 游标是全局消息 seq;
// WS 先给 ctx_stream_hello { cursor, heartbeatS }, 之后都是 ctx_stream 批; 过滤原样交给服务端, 本地只按游标去重
// 操作状态 (#1053) 是另一种帧 ctx_op { event }: 桥接派活的 forwarded / switching / delivered / done / failed, 没有游标, 只走 WS, text 是服务端写好的一行
// 回合段 (#2350) 是帧 ctx_turn { event }: 桥接回合卡每接上一段推一帧 (turn 回合, n 段号), 长轮询带 turn=<上批 turnAt> 时批里带 turns; 按 (turn, n) 去重, 不推游标
import { spawn } from "node:child_process";
import { ApiError, call, headers, longPollTimeout } from "./http.mjs";
import { backoffMs } from "./retry.mjs";
import { FALLBACK_HEADER } from "./relay.mjs";
import { CALLER_HEADER, viaRelayOps } from "./relay-wait.mjs";
import { link, pollLoop } from "./stream-link.mjs";
import { PATH_CTX_STREAM as PATH_STREAM } from "./paths.gen.mjs";

export const FRAME_HELLO = "ctx_stream_hello";
export const FRAME_BATCH = "ctx_stream";
const FRAME_OP = "ctx_op";
// 在跑回合快照 (#1117): 收操作状态的连接每次连上先来一帧 { ops, ts }, 只有给了 onSnap 的才用
const FRAME_SNAP = "ctx_op_snap";
// 直连 ask 回复到 (#1169): { event: { messageId, gateway, status } }, 只有给了 onAsk 的才用
const FRAME_ASK = "ctx_ask";
const FRAME_TURN = "ctx_turn";
// 去重记最近这么多段
const TURN_KEEP = 2000;
const TURN_KIND = "turn_seg";
// 协议 CTX_STREAM_MAX_WAIT_S; --poll 不给 --wait 时也挂满它 (#2003, 协议默认同值)
const MAX_WAIT_S = 55;
// ctx watch 回落到 CF WS 后隔多久看一次副本能不能用 (#1922), 能用就按游标换回
const RELAY_BACK_MS = 10 * 60_000;
// WS 连不上改长轮询后隔多久回去再试 WS (#2130): 部署 / Hub 重启时握手失败一次, 常驻的 watch 原来就一直长轮询, 每轮进主 DO 2~3 次
export const WS_RETRY_MS = Number(process.env.HXAIOA_WS_RETRY_MS) > 0 ? Number(process.env.HXAIOA_WS_RETRY_MS) : 5 * 60_000;
const WS_AGAIN = Symbol("ws again");
// 长轮询带上回落原因 (#2130, 协议 CTX_RELAY_FALLBACK_RE): WS 连不上回落的记 ws_down, 显式 --poll 记 poll; 计量入口按原因与调用方分开
const WHY_WS_DOWN = "ws_down";
const WHY_POLL = "poll";
// 心跳周期以 hello 的 heartbeatS 为准, 没给时用契约默认 30 秒; 2 个周期一帧都没收到 (含 pong) 就当断线
export const HEARTBEAT_S = 30;
export const DEAD_BEATS = 2;
export const CLOSE_REVOKED = 4401;
// 退出码: 0 收到 SIGINT / SIGTERM 正常停, 1 令牌失效 / 服务端没有全局流 / 参数错, 2 --timeout 到了, 其它为 --exec 的退出码
const EXIT_STOP = 0;
const EXIT_TIMEOUT = 2;
const FATAL = new Set([401, 403, 404]);
const LOG = "ctx watch: ";
// 图片与文件行多带取回命令 (#1047), 正文里只有文件名
const FILE_KINDS = new Set(["image", "file"]);
const FETCH_CMD = "hxaioa ctx file";
const NO_STREAM = "服务端还没有全局消息流 (GET /api/v1/ctx/stream, #1033 切片1), 先升级服务端; 只等 @ 用 hxaioa ctx listen";

const note = (s) => process.stderr.write(`${LOG}${s}\n`);

export class Stop extends Error {
  constructor(code) {
    super(`exit ${code}`);
    this.code = code;
  }
}

const csv = (x) =>
  String(x ?? "")
    .split(/[,\s]+/)
    .filter(Boolean)
    .join(",");

/** 过滤参数, 只交给服务端: --room / --topic / --from / --kind 都可逗号分隔多个, --mention-only 只要 @ 我。 */
export function filterParams(v) {
  const q = Object.fromEntries(["room", "topic", "from", "kind"].map((k) => [k, csv(v[k])]).filter(([, x]) => x));
  return { ...q, ...(v["mention-only"] ? { mention: "1" } : {}) };
}

function startCursor(v, saved) {
  if (v.cursor === undefined) return Number.isInteger(saved) ? saved : undefined;
  const c = Number.parseInt(String(v.cursor).replace(/^#/, ""), 10);
  if (!Number.isInteger(c) || c < 0) throw new ApiError(0, "--cursor 要是非负整数 (从这个游标之后开始收)");
  return c;
}

function wsUrl(p, st, filters) {
  const u = new URL(PATH_STREAM, p.server.replace(/^http/, "ws"));
  if (st.cursor !== undefined) u.searchParams.set("cursor", String(st.cursor));
  for (const [k, x] of Object.entries(filters)) u.searchParams.set(k, x);
  return u;
}

/** WS 收流 (连接, 心跳, 退避重连在共用连接层): 返回 "stop" 或 "fallback" (连不上); 令牌吊销抛错; on 的回调抛错原样抛出。why: 读副本答不了改开 WS 的原因 (#21337), caller: 谁在等 (#1837), 都带给 CF 计量。 */
export async function viaWs(p, st, filters, { onHello, onBatch, onOp, onSnap, onAsk, onTurn, why, caller }, signal) {
  const onFrame = (f, ctl) => {
    if (f?.t === FRAME_HELLO) {
      ctl.beat(f.heartbeatS);
      return onHello(f);
    }
    if (f?.t === FRAME_BATCH) return onBatch(f);
    if (f?.t === FRAME_OP) return onOp?.(f.event);
    if (f?.t === FRAME_SNAP) return onSnap?.(f);
    if (f?.t === FRAME_ASK) return onAsk?.(f.event);
    if (f?.t === FRAME_TURN) return onTurn?.(f.event);
  };
  const r = await link({
    url: () => wsUrl(p, st, filters),
    headers: headers(p.key, { ...(why ? { [FALLBACK_HEADER]: why } : {}), ...(caller ? { [CALLER_HEADER]: caller } : {}) }),
    onFrame,
    pingMs: HEARTBEAT_S * 1000,
    deadBeats: DEAD_BEATS,
    onDead: () => note("心跳超时, 重连"),
    revoked: [CLOSE_REVOKED],
    onRetry: ({ delay, code }) => note(`连接断开 (关闭码 ${code || "无"}), ${Math.round(delay / 1000)} 秒后从游标 ${st.cursor ?? "head"} 重连`),
    signal,
  });
  if (r.how === "revoked") throw new ApiError(401, "外接令牌无效或已过期, 服务端关闭了监听连接");
  return r.how;
}

/**
 * WS 连不上时同一接口长轮询; 401 / 403 / 404 停下, 别的错退避再试。
 * until (#2130): 到这个时刻返回 WS_AGAIN, 调用方回去再试 WS; why / caller 作请求头带给 CF 计量。
 */
function pollStream(p, v, st, filters, onBatch, signal, io, { until = Infinity, why = WHY_WS_DOWN, caller } = {}) {
  const wait = Number.parseInt(v.wait ?? MAX_WAIT_S, 10);
  const more = { [FALLBACK_HEADER]: why, ...(caller ? { [CALLER_HEADER]: caller } : {}) };
  return pollLoop({
    signal,
    step: async () => {
      if (Date.now() >= until) return { done: WS_AGAIN };
      const r = await io.get(p, { ...v, json: true }, "/stream", { ...filters, cursor: st.cursor, wait, ...(st.turnAt !== undefined ? { turn: st.turnAt } : {}) }, more);
      if (!signal.aborted) await onBatch(r.body ?? {});
    },
    onError: (e, fails) => {
      if (e instanceof ApiError && FATAL.has(e.status)) throw e.status === 404 ? new ApiError(404, NO_STREAM) : e;
      const delay = backoffMs(fails);
      note(`拉取失败 (${e.message}), ${Math.round(delay / 1000)} 秒后重试`);
      return delay;
    },
  });
}

/** 读副本的同形长轮询 (#21337): 返回 "stop" (等完或中止), 或副本答不了的原因 (调用方改开 WS)。 */
async function viaRelay(p, st, filters, onBatch, signal, left) {
  while (!signal.aborted) {
    const q = { ...filters, cursor: st.cursor, wait: Math.min(MAX_WAIT_S, left()) };
    const qs = new URLSearchParams(Object.entries(q).filter(([, x]) => x !== undefined));
    const r = await p.relay.get(`${PATH_STREAM}?${qs}`, headers(p.key), longPollTimeout(q.wait), fetch, signal);
    if (signal.aborted || r.why === "stop") return "stop";
    if (!r.res) return r.why ?? "relay_not_found";
    if (!r.res.ok) return "relay_down";
    if (!signal.aborted) await onBatch(await r.res.json());
  }
  return "stop";
}

/** 读副本等: 消息走同形流长轮询; 要操作状态时 (#1837) 同时挂 ctx/ops (只带 room, topic 只收窄消息), 任一答不了就都停, 回它的原因。 */
async function relayWait(p, st, filters, onBatch, onOp, signal, left) {
  if (!onOp) return viaRelay(p, st, filters, onBatch, signal, left);
  const both = new AbortController();
  const end = () => both.abort();
  signal.addEventListener("abort", end, { once: true });
  const out = (w) => (w !== "stop" && both.abort(), w);
  const fail = (e) => (both.abort(), Promise.reject(e));
  try {
    const q = filters.room ? { room: filters.room } : {};
    const ws = await Promise.all([viaRelay(p, st, filters, onBatch, both.signal, left).then(out, fail), viaRelayOps(p, q, { onOp, onSnap: () => {} }, both.signal, left).then(out, fail)]);
    return signal.aborted ? "stop" : (ws.find((w) => w !== "stop") ?? "stop");
  } finally {
    signal.removeEventListener("abort", end);
  }
}

/**
 * 等第一批命中 (#1044): 从 cursor 之后按服务端过滤 (filters) 收流, 一批里 pick 为真的事件一起返回, 到 deadline 或 signal 中止时为空。
 * 走 ctx watch 同一套 WS (心跳, 退避重连), 连不上退回同一接口的长轮询; 返回 { events, cursor }, cursor 是收到的最后位置。
 * onOp(op, { stop, extend }) 收操作状态帧 (#1053): stop() 马上结束, extend(时间戳) 把 deadline 顺延到那时 (不提前)。caller: 谁在等 (#1837, 带给 CF 计量)。
 * 有读副本时消息与操作状态都先长轮询副本 (#21337, #1837), 副本答不了才开 CF 的 WS, 不变成 CF 长轮询。
 */
export async function streamWait(p, { cursor, filters = {}, pick, deadline = Infinity, signal, onOp, caller }) {
  const st = { cursor };
  const ctl = new AbortController();
  const stop = () => ctl.abort();
  signal?.addEventListener("abort", stop, { once: true });
  let timer = null;
  const arm = () => {
    clearTimeout(timer);
    timer = deadline < Infinity ? setTimeout(stop, Math.max(0, deadline - Date.now())) : null;
  };
  arm();
  const extend = (at) => at > deadline && ((deadline = at), arm());
  let events = [];
  const onBatch = async ({ events: list = [], cursor: c }) => {
    if (events.length) return;
    events = list.filter((e) => e.cursor > (st.cursor ?? -1) && pick(e));
    st.cursor = Math.max(st.cursor ?? -1, ...list.map((e) => e.cursor), Number.isInteger(c) ? c : -1);
    if (events.length) stop();
  };
  const onHello = (h) => st.cursor === undefined && (st.cursor = h.cursor);
  const left = () => Math.max(1, Math.ceil((deadline - Date.now()) / 1000));
  const get = async (pp, _v, _path, q, more) => {
    const qs = new URLSearchParams(Object.entries({ ...q, wait: Math.min(q.wait, left()) }).filter(([, x]) => x !== undefined));
    return { body: await call(pp, "GET", `${PATH_STREAM}?${qs}`, undefined, { timeoutMs: longPollTimeout(q.wait), headers: more }) };
  };
  try {
    const ops = onOp ? { onOp: (o) => onOp(o, { stop, extend }) } : {};
    const why = (await p.relay?.usable()) ? await relayWait(p, st, filters, onBatch, ops.onOp, ctl.signal, left) : undefined;
    // 回落长轮询每 WS_RETRY_MS 回去试一次 WS (#2130), 连上就留在 WS
    while (why !== "stop" && !ctl.signal.aborted && (await viaWs(p, st, filters, { onHello, onBatch, ...ops, why, caller }, ctl.signal)) === "fallback") {
      if ((await pollStream(p, { wait: MAX_WAIT_S }, st, filters, onBatch, ctl.signal, { get }, { until: Date.now() + WS_RETRY_MS, caller })) !== WS_AGAIN) break;
    }
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", stop);
  }
  return { events, cursor: st.cursor };
}

/** 第一次从现在开始 (没游标) 且有副本: 先问一次不等的拿起点存下 (同 WS hello), 答不了不管, 后面照常。 */
async function relayStart(p, st, filters, onBatch, signal) {
  if (st.cursor !== undefined || !(await p.relay?.usable())) return;
  const r = await p.relay.get(`${PATH_STREAM}?${new URLSearchParams({ ...filters, wait: "0" })}`, headers(p.key), longPollTimeout(0), fetch, signal);
  if (r.res?.ok) await onBatch(await r.res.json());
}

/** 副本答不了时开 CF WS; 有副本主机时每 RELAY_BACK_MS 看一次, 副本能用了就关 WS 回 undefined (调用方换回副本), 否则同 viaWs。 */
async function wsUntilRelay(p, st, filters, opts, signal) {
  const ws = new AbortController();
  const end = () => ws.abort();
  signal.addEventListener("abort", end, { once: true });
  let back = false;
  const timer = p.relay
    ? setInterval(async () => {
        if (await p.relay.usable().catch(() => false)) (back = true), ws.abort();
      }, RELAY_BACK_MS)
    : null;
  try {
    const how = await viaWs(p, st, filters, opts, ws.signal);
    return back && !signal.aborted ? undefined : how;
  } finally {
    clearInterval(timer);
    signal.removeEventListener("abort", end);
  }
}

function runExec(cmd, ev, line) {
  const env = {
    ...process.env,
    AIOA_CTX_SEQ: String(ev.seq ?? ""),
    AIOA_CTX_ROOM: ev.room ?? "",
    AIOA_CTX_TOPIC: ev.topicId ? String(ev.topicId) : "",
    AIOA_CTX_CURSOR: String(ev.cursor ?? ""),
    AIOA_CTX_KIND: ev.kind ?? "",
  };
  return new Promise((resolve) => {
    const c = spawn(cmd, { shell: true, env, stdio: ["pipe", "inherit", "inherit"] });
    c.on("error", () => resolve(1));
    c.on("close", (n) => resolve(n ?? 1));
    c.stdin.on("error", () => {});
    c.stdin.end(line);
  });
}

/**
 * 常驻: 每条新事件打印一行 NDJSON, 或 --exec 时逐条交给命令 (stdin 是那一行), 交出后才推进游标 (存在 ctx.json 的 watchCursor)。
 * 重连后服务端按游标补发, 游标不大于已交出的丢掉; 服务端标了 gap 时 gap 之后第一行带 "gap": { from, to } 并在 stderr 提醒。
 */
export async function streamWatch(p, v, io) {
  io.ready(p);
  // turnAt (#2350): 长轮询要回合段, 从环里还在的最早的起 (重复的按段号去重)
  const st = { cursor: startCursor(v, io.saved()), turnAt: 0 };
  const filters = filterParams(v);
  const ctl = new AbortController();
  let exit = EXIT_STOP;
  const stop = (code) => {
    if (ctl.signal.aborted) return;
    exit = code;
    ctl.abort();
  };
  const onSig = () => stop(EXIT_STOP);
  process.once("SIGINT", onSig);
  process.once("SIGTERM", onSig);
  const timeout = v.timeout === undefined ? null : setTimeout(() => stop(EXIT_TIMEOUT), Number.parseInt(v.timeout, 10) * 1000);
  const advance = (cursor) => {
    if (!Number.isInteger(cursor) || cursor <= (st.cursor ?? -1)) return;
    st.cursor = cursor;
    io.save(cursor);
  };
  const emit = async (ev, gap) => {
    if (!Number.isInteger(ev?.cursor) || ev.cursor <= (st.cursor ?? -1)) return;
    const line = `${JSON.stringify({ ...ev, ...(FILE_KINDS.has(ev.kind) ? { fetch: `${FETCH_CMD} ${ev.seq}` } : {}), ...(gap ? { gap } : {}) })}\n`;
    if (v.exec) {
      const code = await runExec(v.exec, ev, line);
      if (code !== 0) {
        note(`命令退出码 ${code}, 游标停在 ${st.cursor ?? "head"}: 下次从这里重收 #${ev.seq} (游标 ${ev.cursor})`);
        throw new Stop(code);
      }
    } else process.stdout.write(line);
    advance(ev.cursor);
  };
  // 回合段 (#2350): 一行 NDJSON (kind=turn_seg), stderr 打 "#seq 名字 第 n 段: 正文"; 同号的重推丢掉, --exec 失败也不停
  const segs = new Set();
  const onTurn = async (s) => {
    const key = `${s?.turn}|${s?.n}`;
    if (!s?.turn || !Number.isInteger(s.n) || segs.has(key)) return;
    if (segs.size >= TURN_KEEP) segs.delete(segs.values().next().value);
    segs.add(key);
    note(`#${s.seq} ${s.fromName ?? ""} 第 ${s.n} 段: ${String(s.text ?? "").replace(/\s+/g, " ").slice(0, 120)}`);
    const line = `${JSON.stringify({ ...s, kind: TURN_KIND })}\n`;
    if (!v.exec) return void process.stdout.write(line);
    const code = await runExec(v.exec, { ...s, kind: TURN_KIND }, line);
    if (code !== 0) note(`命令退出码 ${code} (回合段 #${s.seq} 第 ${s.n} 段, 不重收)`);
  };
  const onBatch = async ({ events = [], cursor, gap, turns, turnAt }) => {
    if (gap) note(`游标 ${gap.from} 到 ${gap.to} 之间积压太多没补发, 可能漏了消息; 需要时用 hxaioa ctx read 按群补看`);
    for (const [i, ev] of events.entries()) await emit(ev, i === 0 ? gap : undefined);
    // 批的游标是扫到的最后一条 (过滤掉的也算扫过), 全部交出后跟上它
    advance(cursor);
    for (const s of Array.isArray(turns) ? turns : []) await onTurn(s);
    if (Number.isInteger(turnAt)) st.turnAt = turnAt;
  };
  // 第一次从现在开始时记下服务端给的起点, 进程重启也不漏这之后的
  const onHello = (h) => st.cursor === undefined && advance(h.cursor);
  // 操作状态 (#1053): stdout 照样一行 NDJSON (kind=op_state), stderr 打服务端写好的那行人话; 没有游标, 断线期间的不补, --exec 失败也不停
  const onOp = async (o) => {
    if (!o?.kind) return;
    if (o.text) note(o.text);
    const line = `${JSON.stringify(o)}\n`;
    if (!v.exec) return void process.stdout.write(line);
    const code = await runExec(v.exec, o, line);
    if (code !== 0) note(`命令退出码 ${code} (操作状态 #${o.seq} ${o.state}, 不重收)`);
  };
  note(`开始监听${Object.keys(filters).length ? ` (服务端过滤 ${new URLSearchParams(filters)})` : ""}, 游标 ${st.cursor ?? "head"}`);
  // 先挂读副本 (#1922, 同 streamWait), 答不了才开 CF WS
  const left = () => MAX_WAIT_S;
  try {
    let how = v.poll ? "fallback" : undefined;
    if (!how) await relayStart(p, st, filters, onBatch, ctl.signal);
    for (;;) {
      while (!how && !ctl.signal.aborted) {
        const why = (await p.relay?.usable()) ? await relayWait(p, st, filters, onBatch, onOp, ctl.signal, left) : undefined;
        if (ctl.signal.aborted) break;
        how = await wsUntilRelay(p, st, filters, { onHello, onBatch, onOp, onTurn, why, caller: "watch" }, ctl.signal);
      }
      if (how !== "fallback" || ctl.signal.aborted) break;
      // 显式 --poll 一直长轮询; WS 连不上回落的每 WS_RETRY_MS 回去试一次 WS (#2130)
      if (!v.poll) note(`WS 连不上, 改用长轮询, ${WS_RETRY_MS / 60_000} 分钟后再试 WS`);
      const opt = v.poll ? { why: WHY_POLL, caller: "watch" } : { until: Date.now() + WS_RETRY_MS, caller: "watch" };
      if ((await pollStream(p, v, st, filters, onBatch, ctl.signal, io, opt)) !== WS_AGAIN) break;
      how = undefined;
    }
  } catch (e) {
    ctl.abort();
    if (e instanceof Stop) return e.code;
    throw e;
  } finally {
    clearTimeout(timeout);
    process.off("SIGINT", onSig);
    process.off("SIGTERM", onSig);
  }
  note(`${exit === EXIT_TIMEOUT ? "--timeout 到了" : "已停止"}, 游标 ${st.cursor ?? "head"}`);
  return exit;
}
