// hxaioa ctx idle (#1918): 无人干活对账的送达簿 (最近几轮送了哪个群, 消息 seq, @ 了谁, 没送的为什么); --run 当场跑一轮, --force 跳过 3 小时去重
import { call } from "./http.mjs";
import { PATH_CTX_IDLE, PATH_CTX_PAUSE } from "./paths.gen.mjs";

const out = (s) => process.stdout.write(`${s}\n`);
const WHY = { dedupe: "3 小时内提醒过", no_dispatcher: "没有调度方可 @", failed: "没送出" };
const STALE = { gone: "令牌已结束", superseded: "已换新令牌", deaf: "收不到 @", dormant: "一天没用过" };
const ADV = { would: "本来会派", sent: "已派", no_agent: "没有可派的人", paused: "急停拦下", failed: "没派成" };
const LOCAL_WHY = { blocked_auth: "没登录", blocked_quota: "没额度", no_ack: "指令没回执", lost: "失联 (心跳超时)" };
const at = (ms) => new Date(ms).toISOString().replace("T", " ").slice(0, 16) + " UTC";

export function roundText(r) {
  const head = `${at(r.at)} ${r.by}${r.force ? " (force)" : ""}: 卡点 ${r.items} 个, 送了 ${r.sent.length} 个群, 跳过 ${r.skipped.length} 个`;
  const sent = r.sent.map((s) => `  送 群 ${s.room} #${s.seq} @ ${s.to.join(", ") || "-"} | ${s.keys.join(", ")}`);
  const skip = r.skipped.map((s) => `  跳 群 ${s.room}${s.topic ? ` 议题 #${s.topic}` : ""} | ${WHY[s.why] ?? s.why}${s.err ? ` (${s.err})` : ""} | ${s.key}`);
  const stale = (r.stale ?? []).map((s) => `  不 @ ${s.from} | ${STALE[s.why] ?? s.why}${s.to ? `, 改 @ ${s.to}` : ""}`);
  const a = r.advance;
  const adv = a ? [`  推进器 (${a.mode === "on" ? "生效" : "影子"}):`, ...a.advanced.map((x) => `    ${ADV[x.outcome] ?? x.outcome} 「${x.title}」${x.to ? ` → ${x.to}` : ""}${x.local ? ` (本地影子 → ${x.local})` : ""}${x.err ? ` (${x.err})` : ""}`), ...(a.stall ?? []).map((s) => `    停滞${s.stalled ? "" : "候选"} ${s.who}: 指纹连续 ${s.same} 次不变`)] : [];
  // 本地 Agent 影子换人 (#2492): 本该换的记录, 只记不换
  const local = (r.localSwap ?? []).map((s) => `  本地本该换 ${s.name} | ${LOCAL_WHY[s.why] ?? s.why}, 已 ${Math.round(s.age / 60_000)} 分钟${s.kind ? ` (${s.kind})` : ""}`);
  // 失联判定的影子 (本地 Agent 心跳): 各自离最近心跳多久, 配了阈值超时的标失联
  const beats = (r.localBeats ?? []).length ? [`  本地心跳 ${r.localBeats.map((b) => `${b.name} ${Math.round(b.silent / 1000)} 秒前${b.lost ? " 失联" : b.online ? "" : " 离线"}`).join(", ")}`] : [];
  return [head, ...sent, ...adv, ...local, ...beats, ...stale, ...skip].join("\n");
}

export const IDLE_USAGE = `  hxaioa ctx pause | hxaioa ctx resume   全局急停 (#2424): 暂停或恢复所有派活出口 (派活, 群里 @ 转发, 对账换人, 推进器), 被拦的各留一条 已暂停, 未投递; 要 dispatch, 只认主人颁发的令牌
  hxaioa ctx idle [--run [--force]] [--json]   无人干活对账送达簿 (#1918): 最近几轮送了哪个群, 消息 seq, @ 了谁, 没送的原因 (3 小时内提醒过 / 没有调度方 / 没送出及原因); --run 当场跑一轮, --force 跳过去重; 要 dispatch, 只认主人颁发的令牌`;

export const IDLE_SUB = {
  async pause(p) {
    const r = await call(p, "POST", PATH_CTX_PAUSE, { paused: true });
    out(r.paused ? "已暂停所有派活; hxaioa ctx resume 恢复" : "没暂停成");
  },
  async resume(p) {
    const r = await call(p, "POST", PATH_CTX_PAUSE, { paused: false });
    out(r.paused ? "还在暂停" : "已恢复派活");
  },
  async idle(p, v) {
    const r = v.run ? await call(p, "POST", PATH_CTX_IDLE, { force: !!v.force }) : await call(p, "GET", PATH_CTX_IDLE);
    if (v.json) return out(JSON.stringify(r, null, 2));
    const rounds = r.round ? [r.round] : r.rounds;
    out(rounds.length ? rounds.map(roundText).join("\n") : "(送达簿还是空的: 部署后还没跑过对账, 用 --run 当场跑一轮)");
  },
};
