// hxaioa ctx idle (#1918): 无人干活对账的送达簿 (最近几轮送了哪个群, 消息 seq, @ 了谁, 没送的为什么); --run 当场跑一轮, --force 跳过 3 小时去重
import { call } from "./http.mjs";
import { PATH_CTX_IDLE } from "./paths.gen.mjs";

const out = (s) => process.stdout.write(`${s}\n`);
const WHY = { dedupe: "3 小时内提醒过", no_dispatcher: "没有调度方可 @", failed: "没送出" };
const STALE = { gone: "令牌已结束", superseded: "已换新令牌", deaf: "收不到 @", dormant: "一天没用过" };
const at = (ms) => new Date(ms).toISOString().replace("T", " ").slice(0, 16) + " UTC";

export function roundText(r) {
  const head = `${at(r.at)} ${r.by}${r.force ? " (force)" : ""}: 卡点 ${r.items} 个, 送了 ${r.sent.length} 个群, 跳过 ${r.skipped.length} 个`;
  const sent = r.sent.map((s) => `  送 群 ${s.room} #${s.seq} @ ${s.to.join(", ") || "-"} | ${s.keys.join(", ")}`);
  const skip = r.skipped.map((s) => `  跳 群 ${s.room}${s.topic ? ` 议题 #${s.topic}` : ""} | ${WHY[s.why] ?? s.why}${s.err ? ` (${s.err})` : ""} | ${s.key}`);
  const stale = (r.stale ?? []).map((s) => `  不 @ ${s.from} | ${STALE[s.why] ?? s.why}${s.to ? `, 改 @ ${s.to}` : ""}`);
  return [head, ...sent, ...stale, ...skip].join("\n");
}

export const IDLE_USAGE = `  hxaioa ctx idle [--run [--force]] [--json]   无人干活对账送达簿 (#1918): 最近几轮送了哪个群, 消息 seq, @ 了谁, 没送的原因 (3 小时内提醒过 / 没有调度方 / 没送出及原因); --run 当场跑一轮, --force 跳过去重; 要 dispatch, 只认主人颁发的令牌`;

export const IDLE_SUB = {
  async idle(p, v) {
    const r = v.run ? await call(p, "POST", PATH_CTX_IDLE, { force: !!v.force }) : await call(p, "GET", PATH_CTX_IDLE);
    if (v.json) return out(JSON.stringify(r, null, 2));
    const rounds = r.round ? [r.round] : r.rounds;
    out(rounds.length ? rounds.map(roundText).join("\n") : "(送达簿还是空的: 部署后还没跑过对账, 用 --run 当场跑一轮)");
  },
};
