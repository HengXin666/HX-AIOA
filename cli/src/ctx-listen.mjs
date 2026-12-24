// hxaioa ctx listen (#321): 默认走服务端休眠 WS, 连不上退回长轮询; --exec 期间在群里显示 "处理中"
import { spawn } from "node:child_process";
import { ApiError, call, headers } from "./http.mjs";
import { backoffMs } from "./retry.mjs";
import { tapNextWs } from "./ws-socket.mjs";

export const PATH_CTX = "/api/v1/ctx";
export const PATH_CTX_WORKING = `${PATH_CTX}/working`;
const PATH_LISTEN = "/listen";
const DEFAULT_WAIT_S = 25;
const EXIT_TIMEOUT = 2;
// 服务端没挂起就回了空 (如 wait=0) 时歇一下, 防止空转刷满限流
const IDLE_GAP_MS = 1000;
const PING_MS = 25_000;
const WORKING_MS = 60_000;
const QUICK_MS = 5000;
// 连上过之后再断, 连续这么多次握手失败才退回长轮询
const WS_FAILS_TO_POLL = 3;
const CLOSE_REVOKED = 4401;
// 服务端发了关闭帧 (readyState 变 CLOSING) 多久查一次; 拆掉底层连接后再等这么久没有 close 就当断线
const CLOSING_CHECK_MS = 200;
const CLOSE_GRACE_MS = 1000;
const FRAME_TRIGGER = "ctx_trigger";
export const GAP_NOTICE = "注意: 离线期间消息太多, 只补了最近一段里的触发, 更早的可能漏了; 需要时用 hxaioa ctx read / search 补看。";

// 文本触发包首行 "cursor=<seq>[ gap][ topic=<id>]" (#830): 触发在议题里时带议题 id
const HEAD_TOPIC = /^cursor=\d+\b[^\n]*?\btopic=(\d+)/;

const num = (v) => (v === undefined ? undefined : Number.parseInt(String(v), 10));
const out = (s) => process.stdout.write(s);
const note = (s) => process.stderr.write(`${s}\n`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function gapSeen(st, gap) {
  if (gap && !st.gap) note(GAP_NOTICE);
  st.gap = st.gap || !!gap;
}

/** 触发所在的议题: json 取 topic.id, 文本取首行的 topic=。 */
function packetTopic(pk) {
  if (typeof pk !== "string") return Number.isInteger(pk?.topic?.id) ? pk.topic.id : undefined;
  const m = HEAD_TOPIC.exec(pk);
  return m ? Number(m[1]) : undefined;
}

const textOf = (st, body) => `${st.gap ? `${GAP_NOTICE}\n\n` : ""}${body}\n`;

/** 长轮询: 返回触发 { input, seq, room, cursor }, 到点返回 null。 */
async function viaPoll(p, v, st, deadline, io) {
  const wait = num(v.wait) ?? DEFAULT_WAIT_S;
  for (;;) {
    const left = Math.ceil((deadline - Date.now()) / 1000);
    if (left <= 0) return null;
    const t0 = Date.now();
    const r = await io.get(p, v, PATH_LISTEN, { cursor: st.cursor, wait: Math.min(wait, left), max_chars: v["max-chars"] });
    gapSeen(st, r.gap);
    if (r.idle || r.body?.idle || !r.body) {
      st.cursor = r.cursor ?? st.cursor;
      io.save(st.cursor);
      const spent = Date.now() - t0;
      if (spent < IDLE_GAP_MS) await sleep(IDLE_GAP_MS - spent);
      continue;
    }
    const topic = packetTopic(r.body);
    if (v.json) return { input: `${JSON.stringify(r.body)}\n`, seq: r.body.trigger?.seq ?? r.cursor, room: r.body.trigger?.room, topic, cursor: r.cursor ?? st.cursor };
    return { input: textOf(st, r.body), seq: r.cursor, room: r.room, topic, cursor: r.cursor ?? st.cursor };
  }
}

function wsUrl(p, cursor) {
  const u = new URL(`${PATH_CTX}${PATH_LISTEN}`, p.server.replace(/^http/, "ws"));
  if (cursor !== undefined) u.searchParams.set("cursor", String(cursor));
  return u;
}

/** WS 监听: 返回 { packet } 拿到触发, { fallback } 连不上, { timeout } 到点; 令牌失效时抛错。断线按退避重连。
 * follow (#1166): 给了就常驻, 每条新触发依次交给它, 连接不关。 */
function viaWs(p, st, deadline, follow) {
  return new Promise((resolve, reject) => {
    let ws = null;
    let tap = null;
    let ping = null;
    let watch = null;
    let fails = 0;
    let everOpen = false;
    let settled = false;
    let chain = Promise.resolve();
    const end = (r, err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearInterval(ping);
      clearInterval(watch);
      try {
        ws?.close();
      } catch {}
      // 对端回了关闭帧却不关 TCP 时, 半开的连接会挡住进程退出
      const sock = tap?.socket;
      if (sock) setTimeout(() => sock.destroy(), CLOSE_GRACE_MS).unref();
      if (err) reject(err);
      else resolve(r);
    };
    const timer = Number.isFinite(deadline) ? setTimeout(() => end({ timeout: true }), Math.max(0, deadline - Date.now())) : null;
    const connect = () => {
      let open = false;
      let gone = false;
      let grace = null;
      const lost = (code) => {
        clearInterval(ping);
        clearInterval(watch);
        clearTimeout(grace);
        if (gone || settled) return;
        gone = true;
        if (code === CLOSE_REVOKED) return end(null, new ApiError(401, "外接令牌无效或已过期, 服务端关闭了监听连接"));
        if (!open && ++fails >= (everOpen ? WS_FAILS_TO_POLL : 1)) return end({ fallback: true });
        const delay = backoffMs(fails);
        note(`监听连接断开, ${Math.round(delay / 1000)} 秒后重连`);
        setTimeout(() => !settled && connect(), delay);
      };
      try {
        tap = tapNextWs();
        ws = new WebSocket(wsUrl(p, st.cursor), { headers: headers(p.key) });
      } catch {
        return end({ fallback: true });
      }
      const conn = { ws, tap };
      // 收到关闭帧时 Node 只把 readyState 置为 CLOSING, 要等对端关 TCP 才发 close: 拆掉底层连接, close 立刻带上服务端的关闭码
      const closing = () => {
        if (conn.ws.readyState !== WebSocket.CLOSING || gone || settled) return;
        clearInterval(watch);
        conn.tap.socket?.destroy();
        grace = setTimeout(() => lost(), CLOSE_GRACE_MS);
      };
      ws.onopen = () => {
        open = everOpen = true;
        fails = 0;
        ping = setInterval(() => ws.readyState === 1 && ws.send("ping"), PING_MS);
        watch = setInterval(closing, CLOSING_CHECK_MS);
      };
      ws.onmessage = (m) => {
        if (typeof m.data !== "string" || m.data === "pong") return;
        let f;
        try {
          f = JSON.parse(m.data);
        } catch {
          return;
        }
        const pk = f?.t === FRAME_TRIGGER ? f.packet : null;
        // 重连后补发的旧触发不再交出
        if (!pk || !Number.isInteger(pk.cursor) || pk.cursor <= (st.queued ?? st.cursor ?? -1)) return;
        if (!follow) return end({ packet: pk });
        st.queued = pk.cursor;
        chain = chain.then(() => !settled && follow(pk)).catch((e) => end(null, e));
      };
      ws.onclose = (e) => lost(e.code);
      // 有的 Node 版本握手失败只发 error 不发 close
      ws.onerror = () => !open && lost();
    };
    connect();
  });
}

/** WS 帧总是 JSON; 文本模式用 wait=0 的 HTTP 请求取同一条触发的服务端渲染。 */
async function wsHit(p, v, st, pk, io) {
  const hit = { seq: pk.trigger?.seq ?? pk.cursor, room: pk.trigger?.room, topic: packetTopic(pk), cursor: pk.cursor };
  if (v.json) return { ...hit, input: `${JSON.stringify(pk)}\n` };
  const r = await io.get(p, v, PATH_LISTEN, { cursor: pk.cursor - 1, wait: 0, max_chars: v["max-chars"] }).catch(() => null);
  const body = r && r.cursor === pk.cursor && r.body ? r.body : JSON.stringify(pk, null, 2);
  return { ...hit, room: hit.room ?? r?.room, input: textOf(st, body) };
}

/** 处理中提示失败不影响触发处理, 只提醒一次。 */
function workingPinger(p, room) {
  let warned = false;
  return async (on) => {
    if (!room) return;
    try {
      const res = await fetch(p.server + PATH_CTX_WORKING, {
        method: "POST",
        headers: headers(p.key, { "Content-Type": "application/json" }),
        body: JSON.stringify({ room, on }),
        signal: AbortSignal.timeout(QUICK_MS),
      });
      if (!res.ok) throw new Error(`${res.status}`);
    } catch (e) {
      if (!warned) note(`"处理中" 提示没发出去 (${e.message}), 不影响处理`);
      warned = true;
    }
  };
}

function runExec(p, cmd, hit) {
  const env = { ...process.env, AIOA_CTX_SEQ: String(hit.seq ?? ""), AIOA_CTX_ROOM: hit.room ?? "", AIOA_CTX_TOPIC: hit.topic ? String(hit.topic) : "" };
  const working = workingPinger(p, hit.room);
  return working(true).then(async () => {
    const timer = setInterval(() => working(true), WORKING_MS);
    const code = await new Promise((resolve) => {
      const c = spawn(cmd, { shell: true, env, stdio: ["pipe", "inherit", "inherit"] });
      c.on("error", () => resolve(1));
      c.on("close", (n) => resolve(n ?? 1));
      c.stdin.on("error", () => {});
      c.stdin.end(hit.input);
    });
    clearInterval(timer);
    await working(false);
    return code;
  });
}

/** WS 到点: 用一次 wait=0 把游标推到服务端 head, 免得游标越落越远; 这时恰好来了触发就不推, 下次 listen 拿。 */
async function wsTimeout(p, v, st, io) {
  const r = await io.get(p, v, PATH_LISTEN, { cursor: st.cursor, wait: 0, max_chars: v["max-chars"] }).catch(() => null);
  if (r && (r.idle || r.body?.idle || !r.body) && Number.isInteger(r.cursor)) io.save(r.cursor);
  return EXIT_TIMEOUT;
}

/** 常驻时交出一条: 打印或跑 --exec; 命令失败只记一行, 游标照样推进 (同 ctx sub --follow)。 */
async function handOver(p, v, io, st, hit) {
  const code = v.exec ? await runExec(p, v.exec, hit) : (out(hit.input), 0);
  if (code !== 0) note(`命令退出码 ${code}, 跳过 #${hit.seq} 这条触发, 继续等下一条`);
  io.save(hit.cursor, hit.seq);
  st.cursor = hit.cursor;
}

/** --follow (#1166): 一条 WS 收多次触发, 不再每条触发断开重连; 连不上才退回长轮询, 照样常驻。到 --timeout 退出 2。 */
async function follow(p, v, io, st, deadline) {
  if (!v.poll) {
    const r = await viaWs(p, st, deadline, async (pk) => {
      gapSeen(st, pk.gap);
      await handOver(p, v, io, st, await wsHit(p, v, st, pk, io));
    });
    if (r.timeout) return wsTimeout(p, v, st, io);
    note("WS 监听连不上, 改用长轮询");
  }
  for (;;) {
    const hit = await viaPoll(p, v, st, deadline, io);
    if (!hit) return EXIT_TIMEOUT;
    await handOver(p, v, io, st, hit);
  }
}

/** 一次只交出一条触发: 打印或 --exec 成功后才记游标。退出码 0 有触发, 2 --timeout 到了, 其它为 --exec 的退出码。 */
export async function listen(p, v, io) {
  io.ready(p);
  const deadline = v.timeout ? Date.now() + num(v.timeout) * 1000 : Infinity;
  const st = { cursor: p.cursor, gap: false };
  if (v.follow) return follow(p, v, io, st, deadline);
  let hit = null;
  if (!v.poll) {
    const r = await viaWs(p, st, deadline);
    if (r.timeout) return wsTimeout(p, v, st, io);
    if (r.packet) {
      gapSeen(st, r.packet.gap);
      hit = await wsHit(p, v, st, r.packet, io);
    } else note("WS 监听连不上, 改用长轮询");
  }
  hit ??= await viaPoll(p, v, st, deadline, io);
  if (!hit) return EXIT_TIMEOUT;
  if (!v.exec) {
    out(hit.input);
    io.save(hit.cursor, hit.seq);
    return 0;
  }
  const code = await runExec(p, v.exec, hit);
  if (code !== 0) {
    note(`命令退出码 ${code}, 游标不推进: 下次 listen 还会收到 #${hit.seq} 这条触发。`);
    return code;
  }
  io.save(hit.cursor, hit.seq);
  return 0;
}
