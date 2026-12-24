// 收消息的共用连接层 (#1195 H8): 全仓唯一建 WS 的地方; 心跳, 1 到 30 秒退避加抖动, 连不上时退回长轮询都在这里, 各命令只给地址, 鉴权头, 回调
import { backoffMs } from "./retry.mjs";
import { tapNextWs } from "./ws-socket.mjs";

export const PING_TEXT = "ping";
const PONG_TEXT = "pong";
export const PING_MS = 25_000;
// 握手连续失败这么多次退回长轮询; 从没连上过时第一次失败就退
const WS_FAILS_TO_POLL = 3;
// 服务端发了关闭帧 (readyState 变 CLOSING) 多久查一次; 拆掉底层连接后再等这么久没有 close 就当断线
const CLOSING_CHECK_MS = 200;
const CLOSE_GRACE_MS = 1000;
const CLOSE_NORMAL = 1000;
const ABORTED = Symbol("aborted");

/** 可被 signal 提前叫醒的等待。 */
export const sleep = (ms, signal) =>
  new Promise((r) => {
    if (signal?.aborted) return r();
    const done = () => {
      clearTimeout(t);
      signal?.removeEventListener("abort", done);
      r();
    };
    const t = setTimeout(done, ms);
    signal?.addEventListener("abort", done, { once: true });
  });

/**
 * 一条 WS 会话, 返回 { opened, code } 断开原因; 帧按到达顺序串行交给 onFrame(帧, ctl), 它抛错时原样抛出。
 * ctl.beat(秒) 改心跳周期 (服务端 hello 给的); deadBeats > 0 时这么多个周期一帧都没收到 (含 pong) 就当断线。
 */
export function session(o, signal) {
  const { url, headers, onFrame, onOpen, onDead, pingMs = PING_MS, deadBeats = 0 } = o;
  return new Promise((resolve, reject) => {
    let opened = false;
    let done = false;
    let failed = null;
    let chain = Promise.resolve();
    let ping = null;
    let watch = null;
    let dead = null;
    let grace = null;
    let ws = null;
    let tap = null;
    let every = pingMs;
    const finish = (code, err) => {
      if (done) return;
      done = true;
      clearInterval(ping);
      clearInterval(watch);
      clearTimeout(dead);
      clearTimeout(grace);
      signal?.removeEventListener("abort", onAbort);
      try {
        ws?.close();
      } catch {}
      // 对端回了关闭帧却不关 TCP 时, 半开的连接会挡住进程退出
      const sock = tap?.socket;
      if (sock) setTimeout(() => sock.destroy(), CLOSE_GRACE_MS).unref();
      failed ??= err;
      // 已收到的帧处理完再交回, 游标才不会落在没处理的那条之后
      chain.then(() => (failed ? reject(failed) : resolve({ opened, code })));
    };
    const onAbort = () => finish(CLOSE_NORMAL);
    if (signal?.aborted) return finish(CLOSE_NORMAL);
    signal?.addEventListener("abort", onAbort, { once: true });
    const alive = () => {
      if (!deadBeats) return;
      clearTimeout(dead);
      dead = setTimeout(() => (onDead?.(), finish(0)), every * deadBeats);
    };
    const beat = (ms) => {
      every = ms;
      clearInterval(ping);
      ping = setInterval(() => ws.readyState === 1 && ws.send(PING_TEXT), ms);
      alive();
    };
    const ctl = { beat: (s) => Number(s) > 0 && opened && beat(Number(s) * 1000) };
    // 收到关闭帧时 Node 只把 readyState 置为 CLOSING, 要等对端关 TCP 才发 close: 拆掉底层连接, close 立刻带上服务端的关闭码
    const closing = () => {
      if (ws.readyState !== WebSocket.CLOSING || done) return;
      clearInterval(watch);
      tap.socket?.destroy();
      grace = setTimeout(() => finish(0), CLOSE_GRACE_MS);
    };
    try {
      tap = tapNextWs();
      ws = new WebSocket(typeof url === "function" ? url() : url, { headers });
    } catch {
      return finish(0);
    }
    ws.onopen = () => {
      opened = true;
      beat(every);
      watch = setInterval(closing, CLOSING_CHECK_MS);
      onOpen?.();
    };
    ws.onmessage = (m) => {
      alive();
      if (done || typeof m.data !== "string" || m.data === PONG_TEXT) return;
      let f;
      try {
        f = JSON.parse(m.data);
      } catch {
        return;
      }
      chain = chain
        .then(() => !failed && onFrame(f, ctl))
        .catch((e) => {
          failed ??= e;
          finish(0);
        });
    };
    ws.onclose = (e) => finish(e.code);
    // 有的 Node 版本握手失败只发 error 不发 close
    ws.onerror = () => !opened && finish(0);
  });
}

/**
 * 常驻连接: 断线按 backoffMs 退避重连, 直到 signal 中止 ({ how: "stop" }), 关闭码在 revoked 里 ({ how: "revoked", code }),
 * 或握手连续失败 failsToPoll 次 ({ how: "fallback" }, 默认连上过 3 次, 没连上过 1 次)。
 * onFallback() 返回毫秒数时不结束: 调用方自己去拉取, 这里隔那么久再试 WS (群密钥没有长轮询接口时用)。onRetry({ delay, code }) 打日志。
 */
export async function link(o) {
  const { signal, revoked = [], onRetry, onFallback } = o;
  let fails = 0;
  let everOpen = false;
  while (!signal?.aborted) {
    const r = await session(o, signal);
    if (signal?.aborted) break;
    if (revoked.includes(r.code)) return { how: "revoked", code: r.code };
    if (r.opened) {
      everOpen = true;
      fails = 0;
    }
    fails++;
    if (!r.opened && fails >= (o.failsToPoll ?? (everOpen ? WS_FAILS_TO_POLL : 1))) {
      const again = onFallback?.();
      if (!(again > 0)) return { how: "fallback" };
      await sleep(again, signal);
      continue;
    }
    const delay = backoffMs(fails);
    onRetry?.({ delay, code: r.code });
    await sleep(delay, signal);
  }
  return { how: "stop" };
}

/**
 * WS 不通时的拉取循环 (各命令同一个): step() 返回 { done } 结束并交回 done, { wait } 歇这么久 (毫秒) 再取, 其它马上再取。
 * step 抛错交给 onError(错, 连续第几次), 它返回毫秒数就等这么久再试, 否则原样抛出; signal 中止时返回 undefined。
 */
export async function pollLoop({ step, signal, onError }) {
  let fails = 0;
  const aborted = signal ? new Promise((r) => signal.addEventListener("abort", () => r(ABORTED), { once: true })) : null;
  while (!signal?.aborted) {
    let r;
    try {
      r = await (aborted ? Promise.race([step(), aborted]) : step());
      fails = 0;
    } catch (e) {
      const d = onError?.(e, ++fails);
      if (!(d >= 0)) throw e;
      await sleep(d, signal);
      continue;
    }
    if (r === ABORTED) break;
    if (r && "done" in r) return r.done;
    if (r?.wait > 0) await sleep(r.wait, signal);
  }
  return undefined;
}
