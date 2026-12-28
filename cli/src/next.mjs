// next: 一轮的入口。打印简报 (变了才有全文), 记忆 (本轮第一次), 有待处理消息时先同步作用域文件 (#2263, 一行摘要) 并装载群的共享上下文 (#2172, 全文 / 增删行 / 沿用, 自动回执), 再列待处理消息; 没有就用长连等人发的消息
// 退出码: 0 有消息, 10 本次到点但窗口没满 (原样再跑), 2 idle 本轮结束, 11 idle 且服务端建议今天重算定时, 1 出错; 最后一行总是 "下一步: ..."
// 有可用更新时在 "下一步" 之前多一行信息 (不安装, 见 updates.mjs)
// 交出人发的新消息时顺带让本机 hxoa 会话记一条计划待修订 (#734), 尽力而为, 不影响输出与退出码
import { spawnSync } from "node:child_process";
import { formatBrief, getNext } from "./brief.mjs";
import { loadConfig, loadState, saveHxoaSeq, saveRound } from "./config.mjs";
import { chatRoute, contextPrefix } from "./ctx-context.mjs";
import { chatSpaceRoute, filesStampOf, spacePrefix } from "./ctx-space.mjs";
import { block, textOf } from "./format.mjs";
import { ApiError, call } from "./http.mjs";
import { updateNotice } from "./updates.mjs";
import { watch } from "./watch.mjs";

export const EXIT_GOT = 0;
export const EXIT_AGAIN = 10;
export const EXIT_IDLE = 2;
export const EXIT_REPLAN = 11;
const REPLAN_STEP = "没有待处理的消息, 本轮结束; 服务端建议今天重算定时 (可选: 宿主允许你改自己的定时才按 skill 的 references/schedule.md 做, 不允许就跳过)";
const EXIT_ERROR = 1;
const DEFAULT_TIMEOUT_S = 100;
const SLACK_MS = 1000;
// 上一次调用之后这么久没再调, 当成上一轮半途断了, 这次重新开一轮
const ROUND_STALE_MS = 60 * 60 * 1000;
const EXPIRED = "skill_major_expired";
const HXOA_MSG_CHARS = 80;
const HXOA_TIMEOUT_MS = 5000;

// 群密钥装载的共享上下文缓存档名 (#2172), 与外接令牌的档分开
const KEY_PROFILE = "key";

const num = (v) => (v === undefined ? undefined : Number.parseInt(v, 10));

/** seq 比上次通知过的大时跑 hxoa plan input "aioa #seq: 前 80 字"; HXAIOA_HXOA 换命令, 设为空则关掉。 */
function signalPlan(list) {
  const bin = process.env.HXAIOA_HXOA ?? "hxoa";
  const fresh = bin ? list.filter((ev) => ev.seq > loadState().hxoa) : [];
  const last = fresh.at(-1);
  if (!last) return;
  const more = fresh.length > 1 ? ` (+${fresh.length - 1})` : "";
  const text = textOf(last).replace(/\s+/g, " ").slice(0, HXOA_MSG_CHARS);
  spawnSync(bin, ["plan", "input", `aioa #${last.seq}${more}: ${text}`], { stdio: "ignore", timeout: HXOA_TIMEOUT_MS });
  saveHxoaSeq(last.seq);
}

function pendingText(list) {
  return [`== 待处理 ${list.length} 条`, ...list.map((ev) => block(ev))];
}

function nextCmd(wait) {
  return `hxaioa next${wait > 0 ? ` --wait ${wait}` : ""}`;
}

/** 本轮状态: 没有或断了太久就开新的一轮 (first)。 */
function takeRound(now) {
  const r = loadState().round;
  const fresh = !r || now - (r.at ?? 0) > ROUND_STALE_MS;
  const round = fresh ? { started: now } : r;
  round.at = now;
  saveRound(round);
  return { round, first: fresh };
}

/** 等一段: 用 watch 的长连 (只认人发的消息, 不推进本地 head), 醒来返回 true。 */
async function waitHuman(cfg, me, channel, since, ms) {
  let got = false;
  const opts = { channels: [channel], peek: true, since, timeout: ms / 1000, deliver: () => (got = true) };
  if ((await watch(cfg, me, opts)) === EXIT_ERROR) throw new ApiError(401, "密钥已失效");
  return got;
}

export async function next(cfg, v) {
  const wait = Math.max(0, num(v.wait) ?? 0);
  const cap = (num(v.timeout) ?? DEFAULT_TIMEOUT_S) * 1000;
  const out = [];
  const emit = async (code, step) => {
    out.push(...updateNotice(loadConfig()), `下一步: ${step}`);
    process.stdout.write(`${out.join("\n")}\n`);
    return code;
  };
  let stamp = null;
  const gotMsgs = async (list, channel) => {
    signalPlan(list);
    // 作用域文件 (#2263): 简报带的 files 戳与本地清单一样时不发请求, 否则带 have 取树只拉变了的; --no-space 关掉
    const space = channel && !v["no-space"] ? await spacePrefix(chatSpaceRoute(call, cfg, channel), channel, stamp) : "";
    if (space) out.push(space);
    const shared = channel ? await contextPrefix(chatRoute(call, cfg, channel), channel, KEY_PROFILE, null) : "";
    if (shared) out.push("== 共享上下文", shared);
    out.push(...pendingText(list));
    return emit(EXIT_GOT, `按 skill 逐条处理; 回复用 hxaioa send <文字> --reply <seq> --covers <这条回复一并处理掉的其它 seq>, 不用回复的用 hxaioa done <seq...>; 全部处理完再跑 ${nextCmd(wait)}`);
  };
  try {
    const now = Date.now();
    const { round, first } = takeRound(now);
    let r = await getNext(cfg, { start: first });
    stamp = filesStampOf(r) ?? filesStampOf(r.brief);
    const idle = (step) => {
      saveRound(null);
      out.push("idle: 本轮结束");
      return r.replan ? emit(EXIT_REPLAN, REPLAN_STEP) : emit(EXIT_IDLE, step);
    };
    if (r.brief) out.push(formatBrief(r.brief));
    if (first) out.push("== 长期记忆", r.memory?.trim() || "(还没有记忆)");
    const channelOf = () => r.current?.channel || cfg.channel || cfg.me?.channel;
    if (r.pending.length) {
      saveRound({ ...round, until: 0 });
      return await gotMsgs(r.pending, channelOf());
    }
    if (!wait) return await idle("没有待处理的消息, 结束本轮, 什么都不用发");
    // 窗口从本轮第一次空等开始算, 之后的调用接着等, 不重新计时
    const until = round.until || now + wait * 1000;
    saveRound({ ...round, until });
    const channel = channelOf();
    const me = { ...(cfg.me ?? {}), channel };
    const stop = Math.min(now + cap, until);
    let since = r.head ?? 0;
    for (let left = stop - Date.now(); left > 0 && channel; left = stop - Date.now()) {
      if (!(await waitHuman(cfg, me, channel, since, left))) break;
      r = await getNext(cfg);
      stamp = filesStampOf(r) ?? filesStampOf(r.brief) ?? stamp;
      if (r.brief) out.push(formatBrief(r.brief));
      if (r.pending.length) {
        saveRound({ ...round, until: 0, at: Date.now() });
        return await gotMsgs(r.pending, channel);
      }
      since = Math.max(since, r.head ?? 0);
    }
    if (Date.now() < until - SLACK_MS) {
      out.push(`窗口没满 (还剩 ${Math.ceil((until - Date.now()) / 1000)} 秒)`);
      return await emit(EXIT_AGAIN, `原样再跑 ${nextCmd(wait)}`);
    }
    return await idle("窗口里没人说话, 结束本轮, 什么都不用发");
  } catch (e) {
    if (!(e instanceof ApiError)) throw e;
    out.push(`出错: ${e.message}`);
    if (e.status === 401) return emit(EXIT_ERROR, "密钥已失效, 结束本轮; 主人重新接入后再跑");
    if (e.status === 409 && e.data?.code === EXPIRED) return emit(EXIT_ERROR, "skill 过了大版本兼容期, 本群暂停处理: 运行 hxaioa update --check 看策略, 按 skill 的 \"更新\" 一节更新后再跑 hxaioa next");
    return emit(EXIT_ERROR, `稍后原样再跑 ${nextCmd(wait)}; 一直出错就结束本轮`);
  }
}
