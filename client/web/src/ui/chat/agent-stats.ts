import type { ChatAgent } from "@hx-aioa/protocol";
import type { Message } from "../../core/chats";

// 群 Agent 的数据 (#185): 从本群最近的消息里按来源算, 不另开接口; 给 Agent 设置页画图
const DAY = 86_400_000;
const HOURS = 24;
export const STAT_DAYS = 14;
const USER_PREFIX = "user:";

export type AgentStats = {
  days: { day: string; n: number }[];
  hours: number[];
  total: number;
  // 真人发言后它接着回了的比例, 与回复用时的中位数 (毫秒)
  asked: number;
  replied: number;
  median?: number;
  // 处理游标之后还没处理的真人发言 (只算这一页里能看到的)
  backlog: number;
  last: Message[];
  span: number;
};

const human = (m: Message) => Boolean(m.by) || m.source.id.startsWith(USER_PREFIX);
const pad = (n: number) => String(n).padStart(2, "0");
const dayKey = (ts: number) => {
  const d = new Date(ts);
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

export function agentStats(a: ChatAgent, items: Message[], now = Date.now()): AgentStats {
  const list = items.filter((m) => !m.deleted).sort((x, y) => x.seq - y.seq);
  const mine = list.filter((m) => m.source.id === a.sourceId);
  const start = new Date(now - (STAT_DAYS - 1) * DAY).setHours(0, 0, 0, 0);
  const days = Array.from({ length: STAT_DAYS }, (_, i) => ({ day: dayKey(start + i * DAY), n: 0 }));
  const hours = Array.from({ length: HOURS }, () => 0);
  for (const m of mine) {
    if (m.ts >= start) {
      const i = Math.floor((new Date(m.ts).setHours(0, 0, 0, 0) - start) / DAY);
      if (days[i]) days[i]!.n++;
    }
    hours[new Date(m.ts).getHours()]!++;
  }
  let asked = 0;
  let replied = 0;
  const waits: number[] = [];
  list.forEach((m, i) => {
    if (!human(m)) return;
    asked++;
    for (let j = i + 1; j < list.length; j++) {
      const n = list[j]!;
      if (human(n)) break;
      if (n.source.id === a.sourceId) {
        replied++;
        waits.push(n.ts - m.ts);
        break;
      }
    }
  });
  waits.sort((x, y) => x - y);
  const handled = a.handled ?? 0;
  const done = new Set(a.handledSet ?? []);
  const backlog = a.handled === undefined ? 0 : list.filter((m) => human(m) && m.seq > handled && !done.has(m.seq)).length;
  return {
    days,
    hours,
    total: mine.length,
    asked,
    replied,
    ...(waits.length ? { median: waits[Math.floor(waits.length / 2)] } : {}),
    backlog,
    last: mine.slice(-5).reverse(),
    span: list.length ? now - Math.min(...list.map((m) => m.ts)) : 0,
  };
}

/** "3 分钟" / "2 小时" / "40 秒" */
export function spanText(ms: number): string {
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s} 秒`;
  if (s < 3600) return `${Math.round(s / 60)} 分钟`;
  if (s < 86400) return `${(s / 3600).toFixed(1)} 小时`;
  return `${Math.round(s / 86400)} 天`;
}

/** 间隔触发的接下来几次: 从上次运行 (没有就从现在) 起每隔 every 秒。cron 写法不在 Web 推算, 只原样显示。 */
export function nextRuns(a: ChatAgent, now = Date.now(), count = 3): number[] {
  const every = a.trigger?.every;
  if (!every) return [];
  const step = every * 1000;
  let t = a.lastRun ?? now;
  while (t <= now) t += step;
  return Array.from({ length: count }, (_, i) => t + i * step);
}
