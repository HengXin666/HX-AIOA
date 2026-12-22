// hxaioa ctx await (#998 切片3): 派活后挂起等回复, 别人一回就打印并退出; 只用现有读接口 (群流 /ctx/messages, 议题 /ctx/topics/<id>), 不改服务端
import { PATH_CTX } from "./ctx-listen.mjs";
import { ApiError, call, enc } from "./http.mjs";
import { CTX_FULL_CHARS } from "./proto.mjs";

const DEFAULT_INTERVAL_S = 3;
const PAGE = 50;
const BACKOFF_MS = 1000;
const BACKOFF_MAX_MS = 30_000;
const EXIT_TIMEOUT = 2;
const EXIT_DENIED = 1;
// 参数错, 令牌失效 / 无权 / 看不到这个群或议题: 再等也不会好, 立刻退出; 断网与 5xx / 429 (call 自己重试用尽后) 才退避再读
const FATAL = new Set([400, 401, 403, 404, 422]);

const num = (v) => (v === undefined ? undefined : Number.parseInt(String(v).replace(/^#/, ""), 10));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function posInt(v, what) {
  const n = num(v);
  if (!Number.isInteger(n) || n <= 0) throw new ApiError(0, `${what}要是正整数`);
  return n;
}

/** 算不算回复: seq 在游标之后, 没撤回, 不是自己发的, 给了 --from 时名字或账号 id 对得上。 */
export function isReply(m, cursor, me, from) {
  if (!(m.seq > cursor) || m.gone) return false;
  if (me && String(m.from ?? "").includes(me)) return false;
  return !from || m.name === from || m.from === from;
}

const line = (m) => `#${m.seq} ${m.name}: ${m.text}`;

/** 读一批: 群流从游标那条往后取, 议题取最新一页; 都按 seq 升序。 */
async function batch(call, p, room, topic, cursor) {
  const json = `format=json&max_chars=${CTX_FULL_CHARS}`;
  if (topic) return (await call(p, "GET", `${PATH_CTX}/topics/${topic}?${json}&limit=${PAGE}`)).messages ?? [];
  const r = await call(p, "GET", `${PATH_CTX}/messages?${json}&room=${enc(room)}&anchor=${cursor}&before=0&after=${PAGE}`);
  return r.messages ?? [];
}

/**
 * hxaioa ctx await <群> --after seq [--topic id] [--from 名字] [--timeout 秒] [--interval 秒] [--json]
 * 退出码: 0 有回复 (打印这一批里的全部回复), 2 --timeout 到了没人回, 1 令牌失效或看不到; 断网 / 5xx / 429 退避重试不退出。
 */
export async function awaitReply(p, v, [room], io = { call, out: (s) => process.stdout.write(s), note: (s) => process.stderr.write(`${s}\n`) }) {
  if (!room) throw new ApiError(0, "用法: hxaioa ctx await <群> --after seq [--topic id] [--from 名字] [--timeout 秒] [--interval 秒] [--json]");
  let cursor = posInt(v.after, "--after ");
  const topic = v.topic === undefined ? undefined : posInt(v.topic, "--topic ");
  const interval = (v.interval === undefined ? DEFAULT_INTERVAL_S : posInt(v.interval, "--interval ")) * 1000;
  const deadline = v.timeout === undefined ? Infinity : Date.now() + posInt(v.timeout, "--timeout ") * 1000;
  const me = (await io.call(p, "GET", `${PATH_CTX}/me`)).id;
  io.note(`挂起等 ${topic ? `议题 #${topic}` : room} 里 #${cursor} 之后的回复${v.from ? ` (只认 ${v.from})` : ""}`);
  let fails = 0;
  for (;;) {
    let wait = interval;
    try {
      const list = await batch(io.call, p, room, topic, cursor);
      fails = 0;
      const hits = list.filter((m) => isReply(m, cursor, me, v.from));
      if (hits.length) {
        io.out(`${hits.map((m) => (v.json ? JSON.stringify(m) : line(m))).join("\n")}\n`);
        return 0;
      }
      cursor = Math.max(cursor, ...list.map((m) => m.seq));
    } catch (e) {
      if (FATAL.has(e.status)) {
        io.note(`等不了: ${e.message}`);
        return EXIT_DENIED;
      }
      fails++;
      wait = Math.min(BACKOFF_MAX_MS, BACKOFF_MS * 2 ** (fails - 1));
      io.note(`读取失败 (${e.message}), ${Math.round(wait / 1000)} 秒后重试`);
    }
    const left = deadline - Date.now();
    if (left <= 0) break;
    await sleep(Math.min(wait, left));
    if (Date.now() >= deadline) break;
  }
  io.note(`等到点了没人回, 已读到 #${cursor}: 接着等用 hxaioa ctx await ${room} --after ${cursor}${topic ? ` --topic ${topic}` : ""}`);
  return EXIT_TIMEOUT;
}
