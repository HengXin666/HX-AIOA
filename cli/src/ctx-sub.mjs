// hxaioa ctx sub (#1117): 订阅 Agent 的执行, 它这一回合跑完 (done / failed) 立刻唤醒并拿回结果, 接着派下一件
// 只挂一条全局流 WS (kind=op_state, 订谁按 agent= 交给服务端过滤, 服务端推): 连上先收在跑回合快照 ctx_op_snap, 之后是实时 ctx_op; 重连按快照对账, 不轮询, 也不退回 CF 长轮询
// 有 VPS 读副本时 (#1837) 先长轮询副本的 ctx/ops (快照与帧同形, 交给同一个 SubBook), 答不了当次改开 CF 的 WS
import { spawn } from "node:child_process";
import { PATH_CTX } from "./ctx-listen.mjs";
import { viaWs } from "./ctx-watch.mjs";
import { viaRelayOps } from "./relay-wait.mjs";
import { ApiError, call } from "./http.mjs";

const EXIT_DONE = 0;
const EXIT_DENIED = 1;
const EXIT_TIMEOUT = 2;
const EXIT_FAILED = 3;
const OP_KIND = "op_state";
const ALL = "all";
const SETTLED = "settled";
const END = new Set(["done", "failed"]);
const FATAL = new Set([400, 401, 403, 404]);
const USAGE = "用法: hxaioa ctx sub <Agent 名|令牌 id,...|all> [--room 群] [--seq n] [--follow] [--exec 命令] [--timeout 秒] [--json]";
const NO_WS = "WS 连不上: 订阅只走推送, 不退回轮询; 检查网络后重跑, 服务端要有全局流 (#1033)";

const csv = (x) =>
  String(x ?? "")
    .split(/[,\s]+/)
    .filter(Boolean);
const key = (o) => `${o.agent}#${o.seq}`;

/** 订阅谁: all 是任何 Agent (null), 否则名字或令牌 id 的列表 (ctx:前缀可带可不带)。 */
export function targetOf(arg) {
  const list = csv(arg).map((x) => x.replace(/^ctx:/, ""));
  if (!list.length) throw new ApiError(0, USAGE);
  return list.includes(ALL) ? null : list;
}

/**
 * 订阅账本: 快照与实时帧都交给它, 它吐出落定的回合。
 * 重连后的快照里不见了的在跑回合是断线期间落定的, 记 state=settled (帧不落库, 只知道它跑完了, 结果照样取)。
 */
export class SubBook {
  constructor(target, seq) {
    this.target = target;
    this.seq = seq;
    this.live = new Map();
    this.synced = false;
  }

  // 订谁由服务端按 agent= 过滤; 本地只按 --seq 认回合, 以及订阅前已回过的那条认是不是它
  wants(o) {
    return !this.seq || o.seq === this.seq;
  }

  mine(agent, name) {
    return !this.target || this.target.includes(agent) || this.target.includes(name);
  }

  snap(ops, ts) {
    const now = new Map(ops.filter((o) => this.wants(o)).map((o) => [key(o), o]));
    const gone = this.synced ? [...this.live.values()].filter((o) => !now.has(key(o))).map((o) => ({ ...o, state: SETTLED, ts, text: `[派活] ${o.agentName} #${o.seq} 断线期间已落定` })) : [];
    const first = !this.synced;
    this.live = now;
    this.synced = true;
    return { first, gone, running: [...now.values()] };
  }

  op(o) {
    if (!this.wants(o)) return null;
    if (END.has(o.state)) return this.live.delete(key(o)), o;
    this.live.set(key(o), o);
    return null;
  }
}

// 回合结果 (GET /ctx/turn/{seq}): 收得到状态就读得到结果, 别的议题里的回合也行
const turnPath = (seq) => `${PATH_CTX}/turn/${seq}`;

/** 这一回合的结果: 起回合那条 @ 下它自己的回复 (一次请求)。 */
export async function resultOf(p, o, io = { call }) {
  try {
    const t = await io.call(p, "GET", turnPath(o.seq));
    return (t.replies ?? []).filter((m) => m.from === `ctx:${o.agent}`).map((m) => ({ seq: m.seq, kind: m.kind, text: m.text }));
  } catch (e) {
    return [{ error: e.message }];
  }
}

function runExec(cmd, o, line) {
  const env = { ...process.env, AIOA_CTX_AGENT: o.agent, AIOA_CTX_AGENT_NAME: o.agentName ?? "", AIOA_CTX_SEQ: String(o.seq), AIOA_CTX_ROOM: o.room ?? "", AIOA_CTX_STATE: o.state };
  return new Promise((resolve) => {
    const c = spawn(cmd, { shell: true, env, stdio: ["pipe", "inherit", "inherit"] });
    c.on("error", () => resolve(1));
    c.on("close", (n) => resolve(n ?? 1));
    c.stdin.on("error", () => {});
    c.stdin.end(line);
  });
}

const human = (r) => [r.text, ...r.replies.map((m) => (m.error ? `  取结果失败: ${m.error}` : `  #${m.seq} ${m.text}`))].join("\n");

/**
 * hxaioa ctx sub <Agent> [--room 群] [--seq n] [--follow] [--exec 命令] [--timeout 秒] [--json]
 * 它在跑就等这一回合, 没在跑就等它下一回合; 落定立刻打印 (或 --exec, stdin 是一行 JSON) 结果。
 * 不带 --follow 落定一次就退出: 0 跑完, 3 失败, 2 --timeout 到了, 1 令牌失效 / 看不到 / WS 连不上; --follow 常驻, 每回合落定都唤醒一次。
 */
export async function subscribe(p, v, [who], io = { ws: viaWs, relay: viaRelayOps, call, out: (s) => process.stdout.write(s), note: (s) => process.stderr.write(`ctx sub: ${s}\n`), exec: runExec }) {
  if (!who) throw new ApiError(0, USAGE);
  const seq = v.seq === undefined ? undefined : Number.parseInt(String(v.seq).replace(/^#/, ""), 10);
  if (seq !== undefined && !(seq > 0)) throw new ApiError(0, "--seq 要是正整数 (起回合那条 @ 的 seq)");
  const book = new SubBook(targetOf(who), seq);
  const target = targetOf(who);
  const filters = { kind: OP_KIND, ...(target ? { agent: target.join(",") } : {}), ...(v.room ? { room: csv(v.room).join(",") } : {}) };
  const ctl = new AbortController();
  let exit = EXIT_TIMEOUT;
  const stop = (code) => {
    if (ctl.signal.aborted) return;
    exit = code;
    ctl.abort();
  };
  const onSig = () => stop(EXIT_DONE);
  process.once("SIGINT", onSig);
  process.once("SIGTERM", onSig);
  const timer = v.timeout === undefined ? null : setTimeout(() => stop(EXIT_TIMEOUT), Number.parseInt(v.timeout, 10) * 1000);
  const delivered = new Set();
  const deliver = async (o) => {
    if (delivered.has(key(o))) return;
    delivered.add(key(o));
    const r = { ...o, replies: await resultOf(p, o, io) };
    const line = `${JSON.stringify(r)}\n`;
    if (v.exec) {
      const code = await io.exec(v.exec, o, line);
      if (code !== 0) io.note(`命令退出码 ${code} (#${o.seq} ${o.state})`);
    } else io.out(v.json ? line : `${human(r)}\n`);
    if (!v.follow) stop(o.state === "failed" ? EXIT_FAILED : EXIT_DONE);
  };
  const onSnap = async ({ ops = [], ts }) => {
    const r = book.snap(ops, ts);
    if (r.first) io.note(r.running.length ? `在跑: ${r.running.map((o) => `${o.agentName} #${o.seq} (${o.state})`).join(", ")}; 跑完立刻唤醒` : `${who} 现在没在跑, 等它下一回合跑完`);
    for (const o of r.gone) await deliver(o);
    // 指定的回合不在跑: 已经回过就直接给结果, 否则等它开始
    if (r.first && seq && !r.running.length) {
      const t = await io.call(p, "GET", turnPath(seq)).catch(() => null);
      const a = (t?.agents ?? []).find((x) => book.mine(x.id, x.name) && t.replies?.some((m) => m.from === `ctx:${x.id}`));
      if (a) await deliver({ kind: OP_KIND, op: "dispatch", seq, room: t.room ?? "", agent: a.id, agentName: a.name, state: SETTLED, ts: Date.now(), text: `[派活] ${a.name} #${seq} 订阅前已落定` });
    }
  };
  const onOp = async (o) => {
    if (!o?.kind || !book.wants(o)) return;
    io.note(o.text);
    const end = book.op(o);
    if (end) await deliver(end);
  };
  try {
    const { kind: _kind, ...q } = filters;
    const why = io.relay && (await p.relay?.usable()) ? await io.relay(p, q, { onSnap, onOp }, ctl.signal) : undefined;
    const how = why === "stop" ? "stop" : await io.ws(p, {}, filters, { onHello: () => {}, onBatch: async () => {}, onOp, onSnap, why, caller: "sub" }, ctl.signal);
    if (how === "fallback") throw new ApiError(0, NO_WS);
  } catch (e) {
    if (!FATAL.has(e.status)) throw e;
    io.note(`订阅不了: ${e.message}`);
    return EXIT_DENIED;
  } finally {
    clearTimeout(timer);
    process.off("SIGINT", onSig);
    process.off("SIGTERM", onSig);
  }
  if (exit === EXIT_TIMEOUT) io.note("--timeout 到了, 还没跑完");
  return exit;
}
