// 会话暂停 (t3code snooze) 与自动归档 (n 天不活跃) 的时间计算; 状态存在 prefs (本机)
const HOUR = 3_600_000;
export const DAY = 24 * HOUR;
const EVENING = 20;
const MORNING = 9;
const MONDAY = 1;

const at = (base: Date, dayOffset: number, hour: number): number => {
  const d = new Date(base);
  d.setDate(d.getDate() + dayOffset);
  d.setHours(hour, 0, 0, 0);
  return d.getTime();
};

/** 暂停选项: 1 小时, 3 小时, 今晚 8 点 (过了就明晚), 明早 9 点, 下周一早 9 点 */
export function snoozeChoices(now = Date.now()): { id: string; label: string; until: number }[] {
  const d = new Date(now);
  const tonight = at(d, 0, EVENING);
  const toMonday = ((MONDAY - d.getDay() + 7) % 7) || 7;
  return [
    { id: "1h", label: "1 小时", until: now + HOUR },
    { id: "3h", label: "3 小时", until: now + 3 * HOUR },
    { id: "tonight", label: tonight > now ? "今晚 8 点" : "明晚 8 点", until: tonight > now ? tonight : at(d, 1, EVENING) },
    { id: "tomorrow", label: "明早 9 点", until: at(d, 1, MORNING) },
    { id: "week", label: "下周一早 9 点", until: at(d, toMonday, MORNING) },
  ];
}

const BUSY = new Set(["starting", "running", "waiting"]);

/** 会话为什么不显示: settled 手动归档, snoozed 暂停中, auto 超过 n 天不活跃 (置顶与在跑的不算); 显示返回空 */
export function hiddenWhy(o: { settled: boolean; pinned: boolean; snoozedUntil?: number; autoDays?: number; updated: number; state: string }, now = Date.now()): "" | "settled" | "snoozed" | "auto" {
  if (o.settled) return "settled";
  if (o.snoozedUntil && o.snoozedUntil > now) return "snoozed";
  if (o.autoDays && !o.pinned && !BUSY.has(o.state) && now - o.updated > o.autoDays * DAY) return "auto";
  return "";
}

/** 暂停到点的提示 */
export function untilText(until: number, now = Date.now()): string {
  const d = new Date(until);
  const hm = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  const days = Math.round((at(d, 0, 0) - at(new Date(now), 0, 0)) / DAY);
  return days <= 0 ? `今天 ${hm}` : days === 1 ? `明天 ${hm}` : `${d.getMonth() + 1} 月 ${d.getDate()} 日 ${hm}`;
}
