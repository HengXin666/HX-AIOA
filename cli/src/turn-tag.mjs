// 回合卡那行的状态标签 (#2350): 来源 protocol/src/v1/ctx-turn.ts ctxTurnTag, 改协议时两边一起改, 样例同 protocol/fixtures/ctx-turn/tags.json
const LABEL = { queued: "排队中", delivered: "收到", working: "工作中", replying: "回复中", done: "已完成", blocked: "等人", stale: "疑似掉线", offline: "掉线", failed: "出错" };
const SETTLED = ["done", "failed", "blocked"];
const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const HOUR_MS = 60 * MINUTE_MS;
const TZ_OFFSET_MIN = 480;

const pad = (n) => String(n).padStart(2, "0");
const hm = (ts, offsetMin) => {
  const d = new Date(ts + offsetMin * MINUTE_MS);
  return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
};
const ago = (at, now) => {
  const ms = Math.max(0, now - at);
  return ms < MINUTE_MS ? `${Math.floor(ms / SECOND_MS)} 秒前` : ms < HOUR_MS ? `${Math.floor(ms / MINUTE_MS)} 分前` : `${Math.floor(ms / HOUR_MS)} 小时前`;
};

/** "[工作中 · 心跳 20 秒前 · 第 3 段]" / "[已完成 · 23:27 落定]"; 没有 turn 给空串。 */
export function turnTag(t, now, offsetMin = TZ_OFFSET_MIN) {
  if (!t?.state) return "";
  const label = LABEL[t.state] ?? t.state;
  const parts = SETTLED.includes(t.state) ? [label, `${hm(t.at, offsetMin)} ${t.state === "blocked" ? "起" : "落定"}`] : [label, ...(t.beat ? [`心跳 ${ago(t.beat, now)}`] : []), ...(t.seg ? [`第 ${t.seg} 段`] : [])];
  return `[${parts.join(" · ")}]`;
}
