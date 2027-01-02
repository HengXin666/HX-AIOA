// hxaioa ctx listen (#321): 默认走服务端休眠 WS, 连不上退回长轮询; --exec 期间在群里显示 "处理中"
import { spawn } from "node:child_process";
import { stampOf } from "./ctx-context.mjs";
import { filesStampOf } from "./ctx-space.mjs";
import { ApiError, call, headers } from "./http.mjs";
import { link, pollLoop } from "./stream-link.mjs";
import { PATH_CTX, PATH_CTX_WORKING } from "./paths.gen.mjs";
import { FRAME_CTL, ctlAck, ctlApply } from "./ctx-local.mjs";

export { PATH_CTX };
export { PATH_CTX_WORKING };
const PATH_LISTEN = "/listen";
// 协议 CTX_DEFAULT_WAIT_S (#2003): 一次挂满上限 55 秒, 空等一轮进主 DO 的次数约减半; 读超时跟着 wait (longPollTimeout = wait + 15 秒)
const DEFAULT_WAIT_S = 55;
const EXIT_TIMEOUT = 2;
// 服务端没挂起就回了空 (如 wait=0) 时歇一下, 防止空转刷满限流
const IDLE_GAP_MS = 1000;
const WORKING_MS = 60_000;
const QUICK_MS = 5000;
const CLOSE_REVOKED = 4401;
const FRAME_TRIGGER = "ctx_trigger";
// 副本 (#1409) 中途掉线时 (#23111 续5): 长轮询别每 55 秒回落一次主 DO (ctx/listen · 回落 backoff), 改走休眠 WS, 每隔这么久回头看副本好了没
export const RELAY_RECHECK_MS = 5 * 60_000;
// pollTrigger 交回这个表示副本掉了, 该换 WS
const RELAY_GONE = Symbol("relay_gone");
export const GAP_NOTICE = "注意: 离线期间消息太多, 只补了最近一段里的触发, 更早的可能漏了; 需要时用 hxaioa ctx read / search 补看。";

// 文本触发包首行 "cursor=<seq>[ gap][ topic=<id>]" (#830): 触发在议题里时带议题 id
const HEAD_TOPIC = /^cursor=\d+\b[^\n]*?\btopic=(\d+)/;

const num = (v) => (v === undefined ? undefined : Number.parseInt(String(v), 10));
const out = (s) => process.stdout.write(s);
const note = (s) => process.stderr.write(`${s}\n`);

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
function pollTrigger(p, v, st, deadline, io, watch = true) {
  const wait = num(v.wait) ?? DEFAULT_WAIT_S;
  // 有副本才盯它掉没掉; 没副本 (或 --poll, 或 WS 也连不上的这一段) 照旧长轮询 CF
  const watchRelay = watch && !v.poll && !!p.relay;
  return pollLoop({
    step: async () => {
      const left = Math.ceil((deadline - Date.now()) / 1000);
      if (left <= 0) return { done: null };
      if (watchRelay && !(await p.relay.usable())) return { done: RELAY_GONE };
      const t0 = Date.now();
      const r = await io.get(p, v, PATH_LISTEN, { cursor: st.cursor, wait: Math.min(wait, left), max_chars: v["max-chars"] });
      gapSeen(st, r.gap);
      if (r.idle || r.body?.idle || !r.body) {
        st.cursor = r.cursor ?? st.cursor;
        io.save(st.cursor);
        return { wait: IDLE_GAP_MS - (Date.now() - t0) };
      }
      const topic = packetTopic(r.body);
      if (v.json) return { done: { input: `${JSON.stringify(r.body)}\n`, seq: r.body.trigger?.seq ?? r.cursor, room: r.body.trigger?.room, topic, cursor: r.cursor ?? st.cursor } };
      return { done: { input: textOf(st, r.body), seq: r.cursor, room: r.room, topic, cursor: r.cursor ?? st.cursor } };
    },
  });
}

function wsUrl(p, cursor) {
  const u = new URL(`${PATH_CTX}${PATH_LISTEN}`, p.server.replace(/^http/, "ws"));
  if (cursor !== undefined) u.searchParams.set("cursor", String(cursor));
  return u;
}

/** WS 监听: 返回 { packet } 拿到触发, { fallback } 连不上, { timeout } 到点; 令牌失效时抛错。断线按退避重连 (共用连接层)。
 * follow (#1166): 给了就常驻, 每条新触发依次交给它, 连接不关。 */
async function viaWs(p, st, deadline, follow) {
  const ctl = new AbortController();
  let got = null;
  const timer = Number.isFinite(deadline) ? setTimeout(() => ctl.abort(), Math.max(0, deadline - Date.now())) : null;
  const onFrame = async (f) => {
    // 取消 / 续跑指令 (#2419): 服务端信箱里没回执的每次连上都补投, 同一条只交一次
    if (f?.t === FRAME_CTL && typeof f.id === "string") {
      if (got || (st.ctls ??= new Set()).has(f.id)) return;
      st.ctls.add(f.id);
      if (!follow) return ((got = { ctl: f }), ctl.abort());
      return follow({ ctl: f });
    }
    const pk = f?.t === FRAME_TRIGGER ? f.packet : null;
    // 重连后补发的旧触发不再交出
    if (got || !pk || !Number.isInteger(pk.cursor) || pk.cursor <= (st.queued ?? st.cursor ?? -1)) return;
    if (!follow) return ((got = pk), ctl.abort());
    st.queued = pk.cursor;
    await follow(pk);
  };
  try {
    const r = await link({
      url: () => wsUrl(p, st.cursor),
      headers: headers(p.key),
      onFrame,
      revoked: [CLOSE_REVOKED],
      onRetry: ({ delay }) => note(`监听连接断开, ${Math.round(delay / 1000)} 秒后重连`),
      signal: ctl.signal,
    });
    if (got) return { packet: got };
    if (r.how === "revoked") throw new ApiError(401, "外接令牌无效或已过期, 服务端关闭了监听连接");
    return r.how === "fallback" ? { fallback: true } : { timeout: true };
  } finally {
    clearTimeout(timer);
  }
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

/** 交出前自动装载 (#2172 #2263): 首部 files= 戳与本地不同先同步作用域文件, shared= 戳装共享上下文, 结果前置在包前; --json 只同步不前置, --no-space / --no-context 各关一项。 */
async function withContext(v, io, hit) {
  if (!hit.room) return hit;
  const head = v.json ? parseJson(hit.input) : hit.input.split("\n## ")[0];
  const files = !v["no-space"] && io.space ? filesStampOf(head) : null;
  const space = files ? await io.space(hit.room, files) : "";
  if (v.json) return hit;
  const stamp = !v["no-context"] && io.context ? stampOf(head) : null;
  const pre = [space, stamp ? await io.context(hit.room, stamp) : ""].filter(Boolean).join("\n\n");
  return pre ? { ...hit, input: `${pre}\n\n${hit.input}` } : hit;
}

function parseJson(s) {
  try {
    return JSON.parse(s);
  } catch {
    return null;
  }
}

/** 交出一条 ctl 指令 (#2419, 切点 agent.local.ctl 的 CLI core): ACP 会话里交给探针, 否则当触发包打印或交给 --exec; 成功后回执。返回退出码。 */
async function ctlHandOver(p, v, f) {
  const a = await ctlApply(f);
  if (a.via === "acp") note(`指令 ${f.id} (${f.ctl.op}) 已交给 Agent GUI 的 ACP 会话`);
  else {
    const code = v.exec ? await runExec(p, v.exec, { input: a.text, seq: "", room: "" }) : (out(a.text), 0);
    if (code !== 0) return (note(`命令退出码 ${code}, 指令 ${f.id} 没回执, 下次连上会再收到`), code);
  }
  await ctlAck(p, f.id);
  return 0;
}

/** 常驻时交出一条: 打印或跑 --exec; 命令失败只记一行, 游标照样推进 (同 ctx sub --follow)。 */
async function handOver(p, v, io, st, raw) {
  const hit = await withContext(v, io, raw);
  const code = v.exec ? await runExec(p, v.exec, hit) : (out(hit.input), 0);
  if (code !== 0) note(`命令退出码 ${code}, 跳过 #${hit.seq} 这条触发, 继续等下一条`);
  io.save(hit.cursor, hit.seq);
  st.cursor = hit.cursor;
}

/** --follow (#1166): 一条 WS 收多次触发, 不再每条触发断开重连; 连不上才退回长轮询, 照样常驻。到 --timeout 退出 2。 */
async function follow(p, v, io, st, deadline) {
  if (!v.poll && !(await p.relay?.usable())) {
    const r = await viaWs(p, st, deadline, async (pk) => {
      if (pk.ctl) return void (await ctlHandOver(p, v, pk.ctl));
      gapSeen(st, pk.gap);
      await handOver(p, v, io, st, await wsHit(p, v, st, pk, io));
    });
    if (r.timeout) return wsTimeout(p, v, st, io);
    note("WS 监听连不上, 改用长轮询");
  }
  for (;;) {
    const hit = await pollTrigger(p, v, st, deadline, io);
    if (hit === RELAY_GONE) {
      const r = await wsWhileRelayDown(p, st, deadline, async (pk) => {
        gapSeen(st, pk.gap);
        await handOver(p, v, io, st, await wsHit(p, v, st, pk, io));
      });
      if (r.timeout) return wsTimeout(p, v, st, io);
      if (r.fallback) {
        // WS 也不通: 这一段照旧长轮询 CF, 到 recheck 再回头看副本
        const got = await pollTrigger(p, v, st, r.until, io, false);
        if (got) await handOver(p, v, io, st, got);
      }
      continue;
    }
    if (!hit) return EXIT_TIMEOUT;
    await handOver(p, v, io, st, hit);
  }
}

/**
 * 副本掉线期间改挂休眠 WS (#23111 续5), 最长挂 RELAY_RECHECK_MS 再回头试副本, 不再每 55 秒回落一次主 DO 长轮询。
 * 返回 { packet } 拿到触发, { timeout } 总期限到, { recheck } 该回头看副本, { fallback, until } WS 也连不上 (调用方长轮询 CF 到 until)。
 * 触发照常即时到 (WS 推), 游标照旧只在交出后推进, 可见行为不变。
 */
export async function wsWhileRelayDown(p, st, deadline, follow, viaWsImpl = viaWs, now = Date.now) {
  const until = Math.min(deadline, now() + RELAY_RECHECK_MS);
  const r = await viaWsImpl(p, st, until, follow);
  if (r.packet) return r;
  if (r.fallback) return { fallback: true, until };
  return now() >= deadline ? { timeout: true } : { recheck: true };
}

/** 一次只交出一条触发: 打印或 --exec 成功后才记游标。退出码 0 有触发, 2 --timeout 到了, 其它为 --exec 的退出码。 */
export async function listen(p, v, io) {
  io.ready(p);
  const deadline = v.timeout ? Date.now() + num(v.timeout) * 1000 : Infinity;
  const st = { cursor: p.cursor, gap: false };
  if (v.follow) return follow(p, v, io, st, deadline);
  let hit = null;
  // 有 VPS 副本 (#1409) 就走同形长轮询读副本, 副本答不了的那次 call 自己回落 CF 长轮询
  if (!v.poll && !(await p.relay?.usable())) {
    const r = await viaWs(p, st, deadline);
    if (r.timeout) return wsTimeout(p, v, st, io);
    if (r.packet?.ctl) return ctlHandOver(p, v, r.packet.ctl);
    if (r.packet) {
      gapSeen(st, r.packet.gap);
      hit = await wsHit(p, v, st, r.packet, io);
    } else note("WS 监听连不上, 改用长轮询");
  }
  while (!hit) {
    const got = await pollTrigger(p, v, st, deadline, io);
    if (got !== RELAY_GONE) {
      hit = got;
      break;
    }
    const r = await wsWhileRelayDown(p, st, deadline);
    if (r.timeout) return wsTimeout(p, v, st, io);
    if (r.packet) {
      gapSeen(st, r.packet.gap);
      hit = await wsHit(p, v, st, r.packet, io);
    } else if (r.fallback) {
      hit = await pollTrigger(p, v, st, r.until, io, false);
      if (!hit && Date.now() >= deadline) break;
    }
  }
  if (!hit) return EXIT_TIMEOUT;
  hit = await withContext(v, io, hit);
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
