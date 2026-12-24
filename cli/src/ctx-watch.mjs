// hxaioa ctx watch (#1033 切片2): 外接令牌的全局消息流, 常驻一条连接收令牌可读的所有群, 一行一条 NDJSON
// 协议契约 (#1033 片1, protocol/src/v1/ctx-stream.ts): 批 { events, cursor, head, gap?: { from, to }, more? }, 事件
// { cursor, room, roomTitle, topicId?, seq, from, fromName, text, mentionsMe, kind, ts, bot? }, 游标是全局消息 seq;
// WS 先给 ctx_stream_hello { cursor, heartbeatS }, 之后都是 ctx_stream 批; 过滤原样交给服务端, 本地只按游标去重
// 操作状态 (#1053) 是另一种帧 ctx_op { event }: 桥接派活的 forwarded / switching / delivered / done / failed, 没有游标, 只走 WS, text 是服务端写好的一行
import { spawn } from "node:child_process";
import { ApiError, call, headers, longPollTimeout } from "./http.mjs";
import { backoffMs } from "./retry.mjs";
import { tapNextWs } from "./ws-socket.mjs";

const PATH_STREAM = "/api/v1/ctx/stream";
const FRAME_HELLO = "ctx_stream_hello";
const FRAME_BATCH = "ctx_stream";
const FRAME_OP = "ctx_op";
// 在跑回合快照 (#1117): 收操作状态的连接每次连上先来一帧 { ops, ts }, 只有给了 onSnap 的才用
const FRAME_SNAP = "ctx_op_snap";
// 直连 ask 回复到 (#1169): { event: { messageId, gateway, status } }, 只有给了 onAsk 的才用
const FRAME_ASK = "ctx_ask";
const DEFAULT_WAIT_S = 25;
// 协议 CTX_STREAM_MAX_WAIT_S
const MAX_WAIT_S = 55;
// 心跳周期以 hello 的 heartbeatS 为准, 没给时用契约默认 30 秒; 2 个周期一帧都没收到 (含 pong) 就当断线
const HEARTBEAT_S = 30;
const DEAD_BEATS = 2;
// 握手连续失败这么多次退回长轮询; 从没连上过时第一次失败就退
const WS_FAILS_TO_POLL = 3;
const CLOSE_REVOKED = 4401;
const CLOSING_CHECK_MS = 200;
const CLOSE_GRACE_MS = 1000;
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
const sleep = (ms, signal) =>
  new Promise((r) => {
    const t = setTimeout(r, ms);
    signal.addEventListener("abort", () => (clearTimeout(t), r()), { once: true });
  });
const backoff = (n) => backoffMs(n);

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

/** 一条 WS 会话: 批按到达顺序串行交给 onBatch; 返回 { opened, code } 断开原因, onBatch 抛 Stop 时原样抛出。 */
function wsSession(p, st, filters, { onHello, onBatch, onOp, onSnap, onAsk }, signal) {
  return new Promise((resolve, reject) => {
    let opened = false;
    let done = false;
    let chain = Promise.resolve();
    let failed = null;
    let ping = null;
    let watch = null;
    let dead = null;
    let tap = null;
    let ws = null;
    const finish = (r, err) => {
      if (done) return;
      done = true;
      clearInterval(ping);
      clearInterval(watch);
      clearTimeout(dead);
      signal.removeEventListener("abort", onAbort);
      try {
        ws?.close();
      } catch {}
      const sock = tap?.socket;
      if (sock) setTimeout(() => sock.destroy(), CLOSE_GRACE_MS).unref();
      // 已收到的帧处理完再交回, 游标才不会落在没处理的那条之后
      failed ??= err;
      chain.then(() => (failed ? reject(failed) : resolve(r)));
    };
    const onAbort = () => finish({ opened, code: 1000 });
    signal.addEventListener("abort", onAbort, { once: true });
    let beat = HEARTBEAT_S;
    const alive = () => {
      clearTimeout(dead);
      dead = setTimeout(() => {
        note("心跳超时, 重连");
        finish({ opened, code: 0 });
      }, beat * DEAD_BEATS * 1000);
    };
    const pingEvery = (s) => {
      beat = s;
      clearInterval(ping);
      ping = setInterval(() => ws.readyState === 1 && ws.send("ping"), s * 1000);
      alive();
    };
    try {
      tap = tapNextWs();
      ws = new WebSocket(wsUrl(p, st, filters), { headers: headers(p.key) });
    } catch {
      return finish({ opened, code: 0 });
    }
    ws.onopen = () => {
      opened = true;
      pingEvery(HEARTBEAT_S);
      // 收到关闭帧时 Node 只把 readyState 置为 CLOSING, 要等对端关 TCP 才发 close: 拆掉底层连接让 close 带上关闭码
      watch = setInterval(() => ws.readyState === WebSocket.CLOSING && tap.socket?.destroy(), CLOSING_CHECK_MS);
    };
    ws.onmessage = (m) => {
      alive();
      if (typeof m.data !== "string" || m.data === "pong") return;
      let f;
      try {
        f = JSON.parse(m.data);
      } catch {
        return;
      }
      if (f?.t === FRAME_HELLO) {
        if (Number(f.heartbeatS) > 0) pingEvery(Number(f.heartbeatS));
        return onHello(f);
      }
      if ((f?.t === FRAME_OP && !onOp) || (f?.t === FRAME_SNAP && !onSnap) || (f?.t === FRAME_ASK && !onAsk)) return;
      if (f?.t !== FRAME_BATCH && f?.t !== FRAME_OP && f?.t !== FRAME_SNAP && f?.t !== FRAME_ASK) return;
      chain = chain
        .then(() => !failed && (f.t === FRAME_OP ? onOp(f.event) : f.t === FRAME_SNAP ? onSnap(f) : f.t === FRAME_ASK ? onAsk(f.event) : onBatch(f)))
        .catch((e) => {
          failed ??= e;
          finish(null);
        });
    };
    ws.onclose = (e) => finish({ opened, code: e.code });
    // 有的 Node 版本握手失败只发 error 不发 close
    ws.onerror = () => !opened && finish({ opened, code: 0 });
  });
}

export async function viaWs(p, st, filters, on, signal) {
  let fails = 0;
  let everOpen = false;
  while (!signal.aborted) {
    const r = await wsSession(p, st, filters, on, signal);
    if (signal.aborted) return "stop";
    if (r.code === CLOSE_REVOKED) throw new ApiError(401, "外接令牌无效或已过期, 服务端关闭了监听连接");
    if (r.opened) {
      everOpen = true;
      fails = 0;
    }
    fails++;
    if (!r.opened && fails >= (everOpen ? WS_FAILS_TO_POLL : 1)) return "fallback";
    const delay = backoff(fails);
    note(`连接断开 (关闭码 ${r.code || "无"}), ${Math.round(delay / 1000)} 秒后从游标 ${st.cursor ?? "head"} 重连`);
    await sleep(delay, signal);
  }
  return "stop";
}

async function viaPoll(p, v, st, filters, onBatch, signal, io) {
  const wait = Number.parseInt(v.wait ?? DEFAULT_WAIT_S, 10);
  let fails = 0;
  const aborted = new Promise((r) => signal.addEventListener("abort", () => r(null), { once: true }));
  while (!signal.aborted) {
    let r;
    try {
      r = await Promise.race([io.get(p, { ...v, json: true }, "/stream", { ...filters, cursor: st.cursor, wait }), aborted]);
      if (!r) return;
      fails = 0;
    } catch (e) {
      if (e instanceof ApiError && FATAL.has(e.status)) throw e.status === 404 ? new ApiError(404, NO_STREAM) : e;
      const delay = backoff(++fails);
      note(`拉取失败 (${e.message}), ${Math.round(delay / 1000)} 秒后重试`);
      await sleep(delay, signal);
      continue;
    }
    await onBatch(r.body ?? {});
  }
}

/**
 * 等第一批命中 (#1044): 从 cursor 之后按服务端过滤 (filters) 收流, 一批里 pick 为真的事件一起返回, 到 deadline 或 signal 中止时为空。
 * 走 ctx watch 同一套 WS (心跳, 退避重连), 连不上退回同一接口的长轮询; 返回 { events, cursor }, cursor 是收到的最后位置。
 * onOp(op, { stop, extend }) 收操作状态帧 (#1053, 只有 WS 有): stop() 马上结束, extend(时间戳) 把 deadline 顺延到那时 (不提前)。
 */
export async function streamWait(p, { cursor, filters = {}, pick, deadline = Infinity, signal, onOp }) {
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
  const get = async (pp, _v, _path, q) => {
    const qs = new URLSearchParams(Object.entries({ ...q, wait: Math.min(q.wait, left()) }).filter(([, x]) => x !== undefined));
    return { body: await call(pp, "GET", `${PATH_STREAM}?${qs}`, undefined, { timeoutMs: longPollTimeout(q.wait) }) };
  };
  try {
    const ops = onOp ? { onOp: (o) => onOp(o, { stop, extend }) } : {};
    if ((await viaWs(p, st, filters, { onHello, onBatch, ...ops }, ctl.signal)) === "fallback") await viaPoll(p, { wait: MAX_WAIT_S }, st, filters, onBatch, ctl.signal, { get });
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", stop);
  }
  return { events, cursor: st.cursor };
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
  const st = { cursor: startCursor(v, io.saved()) };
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
  const onBatch = async ({ events = [], cursor, gap }) => {
    if (gap) note(`游标 ${gap.from} 到 ${gap.to} 之间积压太多没补发, 可能漏了消息; 需要时用 hxaioa ctx read 按群补看`);
    for (const [i, ev] of events.entries()) await emit(ev, i === 0 ? gap : undefined);
    // 批的游标是扫到的最后一条 (过滤掉的也算扫过), 全部交出后跟上它
    advance(cursor);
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
  try {
    const how = v.poll ? "fallback" : await viaWs(p, st, filters, { onHello, onBatch, onOp }, ctl.signal);
    if (how === "fallback") {
      if (!v.poll) note("WS 连不上, 改用长轮询");
      await viaPoll(p, v, st, filters, onBatch, ctl.signal, io);
    }
  } catch (e) {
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
