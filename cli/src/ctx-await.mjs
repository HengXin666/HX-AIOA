// hxaioa ctx await (#998 切片3): 派活后挂起等回复, 别人一回就打印并退出; 等待走全局流 /ctx/stream 的一条 WS (#1044), 不按秒轮询
import { PATH_CTX } from "./ctx-listen.mjs";
import { streamWait } from "./ctx-watch.mjs";
import { ApiError, call } from "./http.mjs";
import { turnTag } from "./turn-tag.mjs";

const EXIT_TIMEOUT = 2;
const EXIT_DENIED = 1;
// 参数错, 令牌失效 / 无权 / 看不到这个群或议题: 再等也不会好, 立刻退出; 断网与 5xx 由流自己退避重连
const FATAL = new Set([400, 401, 403, 404, 422]);

const num = (v) => (v === undefined ? undefined : Number.parseInt(String(v).replace(/^#/, ""), 10));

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

// 回合还开着 (#2403, 来源 protocol/src/v1/turn-state.ts TURN_BUSY 加疑似掉线): 卡上的过渡话 ("好的, 我先看看") 不算回完, 接着等它落定 (回执并进卡换新序号再推一次); 掉线, 出错, 等人, 已完成照常返回
const TURN_GOING = ["queued", "delivered", "working", "replying", "stale"];
const turnOf = (e) => e.turnState ?? e.msg?.turn;
export const turnGoing = (e) => TURN_GOING.includes(turnOf(e)?.state);

// 流事件换成 ctx read 的消息形状, 输出与 --json 照旧; 回合卡带回合状态
const msgOf = (e) => ({ seq: e.seq, ts: e.ts, room: e.room, ...(e.topicId ? { topicId: e.topicId } : {}), from: e.from, name: e.fromName, kind: e.kind, text: e.text, ...(e.bot ? { bot: true } : {}), ...(turnOf(e) ? { turn: turnOf(e) } : {}) });
const line = (m, now = Date.now()) => `#${m.seq} ${m.name}${m.turn ? ` ${turnTag(m.turn, now)}` : ""}: ${m.text}`;

/**
 * hxaioa ctx await <群> --after seq [--topic id] [--from 名字] [--timeout 秒] [--json]
 * 退出码: 0 有回复 (打印这一批里的全部回复; 进行中的回合卡不算, 等它落定), 2 --timeout 到了没人回, 1 令牌失效或看不到; 断网 / 5xx 退避重连不退出。
 */
export async function awaitReply(p, v, [room], io = { call, wait: streamWait, out: (s) => process.stdout.write(s), note: (s) => process.stderr.write(`${s}\n`) }) {
  if (!room) throw new ApiError(0, "用法: hxaioa ctx await <群> --after seq [--topic id] [--from 名字] [--timeout 秒] [--json]");
  const after = posInt(v.after, "--after ");
  const topic = v.topic === undefined ? undefined : posInt(v.topic, "--topic ");
  const deadline = v.timeout === undefined ? Infinity : Date.now() + posInt(v.timeout, "--timeout ") * 1000;
  // 自己的令牌 id 登录时已存 (#1719), 每次挂起不再为它叫醒 Hub; 没存 (旧配置, 环境变量令牌) 才问 ctx/me
  const me = p.id || (await io.call(p, "GET", `${PATH_CTX}/me`)).id;
  io.note(`挂起等 ${topic ? `议题 #${topic}` : room} 里 #${after} 之后的回复${v.from ? ` (只认 ${v.from})` : ""}`);
  const filters = { room, ...(topic ? { topic: String(topic) } : {}) };
  let r;
  try {
    let told = false;
    const pick = (e) => {
      if (!isReply(msgOf(e), after, me, v.from)) return false;
      if (!turnGoing(e)) return true;
      if (!told) (told = true), io.note(`${e.fromName} 还在${turnTag(turnOf(e), Date.now())}, 卡上的过渡话不算回完, 等它落定`);
      return false;
    };
    r = await io.wait(p, { cursor: after, filters, deadline, pick, caller: "await" });
  } catch (e) {
    if (!FATAL.has(e.status)) throw e;
    io.note(`等不了: ${e.message}`);
    return EXIT_DENIED;
  }
  if (r.events.length) {
    io.out(`${r.events.map(msgOf).map((m) => (v.json ? JSON.stringify(m) : line(m))).join("\n")}\n`);
    return 0;
  }
  const cursor = r.cursor ?? after;
  io.note(`等到点了没人回, 已读到 #${cursor}: 接着等用 hxaioa ctx await ${room} --after ${cursor}${topic ? ` --topic ${topic}` : ""}`);
  return EXIT_TIMEOUT;
}
