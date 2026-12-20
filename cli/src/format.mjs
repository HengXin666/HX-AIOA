// 消息的人读格式: "#seq 时间 名字: 正文"; --json 时一行一条原样 Envelope
// 正文拼接来源 protocol/src/v1/event.ts 的 messageText, 改协议时两边一起改
export function textOf(ev) {
  const d = ev.data ?? {};
  if (ev.kind !== "report" && d.summary && d.title && d.summary.startsWith(d.title)) return d.summary.trim();
  return [d.title, d.summary].filter(Boolean).join("\n").trim();
}

export function line(ev) {
  if (ev.deleted) return `#${ev.seq} [${ev.deleted.mode === "recall" ? "撤回" : "删除"}] 原消息 #${ev.deleted.seq}`;
  const who = ev.source?.name || ev.source?.id || "?";
  const reply = ev.reply ? ` (回复 #${ev.reply.seq})` : "";
  const time = new Date(ev.ts).toLocaleString("zh-CN", { hour12: false });
  return `#${ev.seq} ${time} ${who}${reply}: ${textOf(ev)}`;
}

// 多行正文缩进两格, 一条消息的首行总以 #seq 开头, 方便 grep -n "^#123"
export const block = (ev) => line(ev).replace(/\n/g, "\n  ");

export function print(ev, json) {
  process.stdout.write(`${json ? JSON.stringify(ev) : line(ev)}\n`);
}

/** 是不是自己 (这把 key 的来源) 发的。 */
export const isMine = (ev, me) => !!me?.sourceId && ev.source?.id === me.sourceId;

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

/** 相对时间: 刚刚 / N 分钟前 / N 小时前 / N 天前, 超过 30 天给日期。 */
export function ago(ts, now = Date.now()) {
  const d = Math.max(0, now - ts);
  if (d < MINUTE_MS) return "刚刚";
  if (d < HOUR_MS) return `${Math.floor(d / MINUTE_MS)} 分钟前`;
  if (d < DAY_MS) return `${Math.floor(d / HOUR_MS)} 小时前`;
  if (d < 30 * DAY_MS) return `${Math.floor(d / DAY_MS)} 天前`;
  return new Date(ts).toLocaleDateString("zh-CN");
}
