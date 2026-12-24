// hxaioa ctx vote create / cast / show (#1033 片8): 发起投票, 投票, 看结果; 用外接令牌
// 接口 (protocol/src/v1/poll.ts, 服务端 server/src/polls.ts):
//   POST /api/v1/ctx/polls                 { room, question, options, multi?, topic?, reply? }  回 { seq, poll }
//   PUT  /api/v1/ctx/events/seq/:seq/poll  { choices: [选项下标, 从 0 起] }, 空为撤回           回 { seq, poll }
//   GET  /api/v1/ctx/events/seq/:seq/poll                                                       回 { seq, poll }
//   poll: { question, multi, by, options: [{ text, users: [{ id, name }] }] }; 谁能发起 / 投由服务端定
import { ApiError } from "./http.mjs";
import { PATH_CTX_POLLS as PATH_POLLS } from "./paths.gen.mjs";

export { PATH_POLLS };
export const pathPoll = (seq) => `/api/v1/ctx/events/seq/${seq}/poll`;
const HINT = `用法: hxaioa ctx vote create <群> <问题> <选项1> <选项2> [...] [--multi] [--topic id] [--reply seq]
       hxaioa ctx vote cast <seq> <选项号...> | --off     (选项号从 1 起; 多选可写多个; --off 撤回)
       hxaioa ctx vote show <seq>`;
// 一行里最多列几个名字, 多的写 "等 n 人"
const MAX_NAMES = 10;
const out = (s) => process.stdout.write(`${s.endsWith("\n") ? s : `${s}\n`}`);
const fail = (why) => new ApiError(0, `${why}\n${HINT}`);

function seqOf(seq) {
  if (!/^#?\d+$/.test(String(seq ?? ""))) throw fail("缺少投票消息的 seq");
  const n = Number.parseInt(String(seq).replace(/^#/, ""), 10);
  if (n <= 0) throw fail("缺少投票消息的 seq");
  return n;
}

/** 给人读: 问题一行, 每个选项一行 "1. 面  2 票  小明, 我"; me 是自己的 ctx id。 */
export function pollText(seq, poll, me) {
  if (!poll || !Array.isArray(poll.options)) return `#${seq} 不是投票`;
  const users = (o) => (Array.isArray(o.users) ? o.users : []);
  const total = new Set(poll.options.flatMap((o) => users(o).map((u) => u.id))).size;
  const name = (u) => (me && (u.id === me || u.id === `ctx:${me}`) ? "我" : u.name || u.id);
  const line = (o, i) => {
    const us = users(o);
    const names = us.length ? `  ${us.slice(0, MAX_NAMES).map(name).join(", ")}${us.length > MAX_NAMES ? ` 等 ${us.length} 人` : ""}` : "";
    return `${i + 1}. ${o.text}  ${us.length} 票${names}`;
  };
  return [`#${seq} 投票${poll.multi ? " (多选)" : ""}: ${poll.question}  共 ${total} 人投`, ...poll.options.map(line)].join("\n");
}

async function create(call, cfg, v, [room, question, ...options], me) {
  if (!room) throw fail("缺少群");
  if (!question) throw fail("缺少问题");
  if (options.length < 2) throw fail("至少要两个选项");
  const topic = v.topic === undefined ? undefined : seqOf(v.topic);
  const reply = v.reply === undefined ? undefined : seqOf(v.reply);
  const r = await call(cfg, "POST", PATH_POLLS, { room, question, options, multi: !!v.multi, ...(topic ? { topic } : {}), ...(reply ? { reply } : {}) });
  if (v.json) return out(JSON.stringify(r ?? {}, null, 2));
  out(`已在 ${room} 发起投票 #${r?.seq}\n${pollText(r?.seq, r?.poll, me)}`);
}

async function cast(call, cfg, v, [seq, ...picks], me) {
  const n = seqOf(seq);
  if (!v.off && !picks.length) throw fail("缺少选项号 (从 1 起), 撤回用 --off");
  const nums = v.off ? [] : picks.flatMap((s) => String(s).split(",")).filter(Boolean);
  if (nums.some((s) => !/^\d+$/.test(s) || Number(s) < 1)) throw fail("选项号要是从 1 起的整数");
  const r = await call(cfg, "PUT", pathPoll(n), { choices: nums.map((s) => Number(s) - 1) });
  if (v.json) return out(JSON.stringify(r ?? {}, null, 2));
  out(`${v.off ? `已撤回 #${n} 上的票` : `已在 #${n} 投 ${nums.join(", ")}`}\n${pollText(n, r?.poll, me)}`);
}

async function show(call, cfg, v, [seq], me) {
  const n = seqOf(seq);
  const r = await call(cfg, "GET", pathPoll(n));
  out(v.json ? JSON.stringify(r ?? {}, null, 2) : pollText(n, r?.poll, me));
}

const OPS = { create, cast, show };

/** ctx vote <create|cast|show> ...; call 可换成假的做单测。 */
export async function vote(call, cfg, v, [op, ...args], me) {
  const f = OPS[op];
  if (!f) throw fail(op ? `未知操作: vote ${op}` : "缺少操作");
  return f(call, cfg, v, args, me);
}

export const VOTE_USAGE = `  hxaioa ctx vote create <群> <问题> <选项1> <选项2> [...] [--multi] [--topic id] [--reply seq]   发起投票 (2 到 10 个选项)
  hxaioa ctx vote cast <seq> <选项号...> [--off]   投票, 选项号从 1 起, 再投就是改票; --off 撤回
  hxaioa ctx vote show <seq>                       看投票结果: 每项票数与谁投了`;
