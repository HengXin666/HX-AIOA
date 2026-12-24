// 监听: 群密钥订全局消息流 /ctx/stream (#1195, 同 ctx watch 的连接层), 流只负责唤醒, 消息按群拉原样 Envelope (输出不变);
// 连不上退回定时拉取, 并定期再试长连
import { spawn } from "node:child_process";
import { saveHead, saveUntil, loadState } from "./config.mjs";
import { CLOSE_REVOKED, DEAD_BEATS, FRAME_BATCH, FRAME_HELLO, HEARTBEAT_S } from "./ctx-watch.mjs";
import { isMine, print } from "./format.mjs";
import { call, enc, guideChanged, headers } from "./http.mjs";
import { backoffMs } from "./retry.mjs";
import { PATH_CTX_STREAM as PATH_STREAM } from "./paths.gen.mjs";
import { link, pollLoop } from "./stream-link.mjs";

const RETRY_WS_MS = 60_000;
const DEFAULT_POLL_S = 20;
const POLL_LIMIT = 100;
const EXIT_TIMEOUT = 2;
const EXIT_GUIDE = 3;
const EXIT_AGAIN = 4;
const SLACK_MS = 1000;
const EXIT_KEY_GONE = 1;
// 拉取遇到这些就是密钥删了, 过期或不让读了, 再等也不会好
const KEY_DEAD = new Set([401, 403]);
const KEY_GONE_TEXT = "密钥已失效, 请让主人重新接入";

/** 第 n 次重连前等多久: 同共用连接层的退避 (1 秒起翻倍封顶 30 秒, 加 0-50% 抖动), 留着给旧调用方。 */
export const reconnectDelay = (n, rand = Math.random) => backoffMs(n, rand);

/** --window: 第一次调用开一个窗口, 之后的调用接着等到窗口结束; 返回本次最多等多久 (ms) 和截止时间。 */
function budget(opts, now = Date.now()) {
  const cap = opts.timeout > 0 ? opts.timeout * 1000 : Infinity;
  if (!(opts.window > 0)) return { ms: cap, until: 0 };
  let until = loadState().until;
  if (!until || until <= now + SLACK_MS) {
    until = now + opts.window * 1000;
    saveUntil(until);
  }
  return { ms: Math.min(cap, until - now), until };
}

const SYSTEM_PREFIX = "system:";
/** 是不是要叫醒: 默认只认人 (App 里的人, 或用主人令牌直接发的, 都不带来源类型或类型为 user); --any 时别的 Agent 和系统消息也算。 */
function wake(ev, me, opts) {
  if (opts.any) return opts.mine || !isMine(ev, me);
  const src = ev.source ?? {};
  if (ev.deleted || isMine(ev, me) || String(src.id ?? "").startsWith(SYSTEM_PREFIX)) return false;
  return !src.type || src.type === "user";
}

/**
 * opts: channels (null = 能读的全部), once, timeout (秒), window (秒), json, exec, mine, any, interval (秒), guide (已报到的指令版本)
 * peek: 只等不记 (next 用), 不推进任何本地 head, 第一条要叫醒的消息交给 deliver 后结束; since 为补发起点。
 * 返回进程退出码: 0 收到消息 (once) 或被打断, 1 密钥失效 (流关闭码 4401 或拉取 401 / 403), 2 等满了没人说话, 3 指令更新了, 4 本次到点但窗口没满 (再跑一次)。
 */
export function watch(cfg, me, opts) {
  return new Promise((resolve) => {
    let done = false;
    let pulling = null;
    const ctl = new AbortController();
    const peek = !!opts.peek;
    const once = opts.once || peek;
    const { ms, until } = budget(opts);
    const finish = (code) => {
      if (done) return;
      done = true;
      // 等到消息或窗口用完就关掉窗口, 下一轮重新计 5 分钟
      if (until && (code === 0 || code === EXIT_TIMEOUT)) saveUntil(0);
      clearTimeout(timer);
      stopPolling();
      ctl.abort();
      resolve(code);
    };
    const keyGone = (why) => {
      if (done) return;
      process.stderr.write(`${KEY_GONE_TEXT}${why ? ` (${why})` : ""}\n`);
      finish(EXIT_KEY_GONE);
    };
    // 拉取出错: 密钥失效就退出, 别的打一行接着等
    const pullFailed = (ch, e) => (KEY_DEAD.has(e?.status) ? keyGone(e.message) : process.stderr.write(`拉取 ${ch} 失败: ${e.message}\n`));
    const expire = () => finish(until && Date.now() < until - SLACK_MS ? EXIT_AGAIN : EXIT_TIMEOUT);
    // 不 unref: 握手失败到退回拉取之间事件循环可能是空的, 靠它撑住
    const timer = Number.isFinite(ms) ? setTimeout(expire, Math.max(0, ms)) : null;
    process.once("SIGINT", () => finish(0));

    const wanted = (ev) => {
      const ch = ev.channel;
      if (!ch || (opts.channels && !opts.channels.includes(ch))) return false;
      return wake(ev, me, opts);
    };
    const guide = (version) => {
      if (peek || !version || version === opts.guide) return;
      process.stdout.write(opts.json ? `${JSON.stringify({ guide: version })}\n` : `专属指令已更新到 ${version}: 先运行 hxaioa guide --ack\n`);
      if (opts.once) finish(EXIT_GUIDE);
    };
    const deliver = opts.deliver ?? ((ev) => {
      print(ev, opts.json);
      if (opts.exec) runExec(opts.exec, ev);
    });
    // peek 时的读到位置只在内存里
    const local = {};
    const advance = (ch, seq) => {
      if (!ch) return;
      if (peek) local[ch] = Math.max(local[ch] ?? 0, seq);
      else saveHead(ch, seq);
    };
    const seen = new Set();
    // #114: 先交出 (打印或 exec) 再推进 head; --once 结束后到的消息不碰 head, 下次 read --new 还能拿到
    const handle = (ev) => {
      if (done || seen.has(ev.seq)) return;
      seen.add(ev.seq);
      const hit = wanted(ev);
      if (hit) deliver(ev);
      advance(ev.channel, ev.seq);
      if (hit && once) finish(0);
    };

    // 插件更新: 服务端推到 Agent 长连, 马上提示换指令; --once 时就此醒来, 让调用方立即处理
    // 退出码与 guide 帧一致 (3): 调用方先 hxaioa guide --ack 再等
    const pluginChanged = (f) => {
      if (done || peek) return;
      process.stderr.write(`插件 ${f.id} 已${f.change === "updated" ? "更新" : "变化"}${f.version ? `到 ${f.version}` : ""}: 先运行 hxaioa guide --ack, 用新全文替换旧指令再继续。\n`);
      if (opts.json) process.stdout.write(`${JSON.stringify({ t: "guide", id: f.id, version: f.version ?? null })}\n`);
      if (opts.once) finish(EXIT_GUIDE);
    };

    // 拉一个群 since 之后的一页, 返回是否拉满 (还有下一页); 这一批全交出了才把 head 推到服务端的位置
    const pullRoom = async (ch, since) => {
      const r = await call(cfg, "GET", `/api/v1/chats/${enc(ch)}/messages?since=${since}&limit=${POLL_LIMIT}`);
      const list = r.messages ?? [];
      for (const ev of list) handle(ev);
      if (r.head && !done && list.length < POLL_LIMIT) advance(ch, r.head);
      return list.length >= POLL_LIMIT;
    };
    const pullOnce = async () => {
      const heads = peek ? local : loadState().heads;
      for (const ch of opts.channels ?? [me.channel].filter(Boolean)) {
        if (done) break;
        try {
          await pullRoom(ch, heads[ch] ?? opts.since ?? 0);
        } catch (e) {
          pullFailed(ch, e);
        }
      }
      guide(guideChanged());
      return { wait: (opts.interval || DEFAULT_POLL_S) * 1000 };
    };
    // 流游标只在一批处理完后推进, 重连从它续; floor 是订阅开始的位置, 按群拉时不早于它
    let cursor = peek ? (opts.since ?? 0) : loadState().last;
    let floor = cursor;
    // 流里来了这些群的新消息: 按群拉原消息交给 handle; 自己发的 (不带 --mine) 叫不醒就不拉
    const woke = async (events) => {
      const rooms = new Set(events.filter((e) => (!opts.channels || opts.channels.includes(e.room)) && (opts.mine || !me?.sourceId || e.from !== me.sourceId)).map((e) => e.room));
      for (const ch of rooms) {
        try {
          while (!done && (await pullRoom(ch, Math.max((peek ? local : loadState().heads)[ch] ?? 0, floor))));
        } catch (e) {
          pullFailed(ch, e);
        }
      }
    };
    // 群密钥没有长轮询接口 (GET /chats/{群}/messages 不带 wait), 只能定时拉; 拉取期间连接层每 RETRY_WS_MS 再试长连, 连上就停拉
    const pullFallback = () => {
      if (done) return 0;
      if (!pulling) {
        process.stderr.write("长连接不可用, 改为定时拉取\n");
        pulling = new AbortController();
        void pollLoop({ step: pullOnce, signal: pulling.signal });
      }
      return RETRY_WS_MS;
    };
    const stopPolling = () => {
      pulling?.abort();
      pulling = null;
    };
    const url = () => {
      const u = new URL(PATH_STREAM, cfg.server.replace(/^http/, "ws"));
      if (cursor) u.searchParams.set("cursor", String(cursor));
      return u;
    };
    const onFrame = async (f, ctl) => {
      if (done) return;
      if (f.t === FRAME_HELLO) {
        ctl.beat(f.heartbeatS);
        if (!cursor) cursor = floor = f.cursor ?? 0;
      } else if (f.t === FRAME_BATCH) {
        if (f.events?.length) await woke(f.events);
        cursor = Math.max(cursor, f.cursor ?? 0);
      } else if (f.t === "guide") guide(f.version);
      else if (f.t === "plugin_update" && f.guide) pluginChanged(f);
    };
    const onOpen = () => {
      stopPolling();
      process.stderr.write("已连上, 正在监听\n");
      guide(guideChanged());
    };
    link({
      url,
      headers: headers(cfg.key),
      onFrame,
      onOpen,
      pingMs: HEARTBEAT_S * 1000,
      deadBeats: DEAD_BEATS,
      revoked: [CLOSE_REVOKED],
      failsToPoll: 1,
      onFallback: pullFallback,
      onRetry: ({ delay }) => process.stderr.write(`长连接断开, ${Math.round(delay / 1000)} 秒后重连\n`),
      signal: ctl.signal,
    }).then((r) => r.how === "revoked" && keyGone(), () => finish(1));
  });
}

// 每条消息跑一次外部命令: 消息 JSON 走 stdin, 关键字段放环境变量
function runExec(cmd, ev) {
  const env = { ...process.env, AIOA_SEQ: String(ev.seq), AIOA_CHANNEL: ev.channel ?? "", AIOA_FROM: ev.source?.name ?? "" };
  const p = spawn(cmd, { shell: true, env, stdio: ["pipe", "inherit", "inherit"] });
  p.stdin.end(JSON.stringify(ev));
}
