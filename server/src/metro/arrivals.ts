import type { MetroConfidence } from "@hx-aioa/protocol";
import { DAY_MS, DEFAULT_OFFPEAK_SEC, DEFAULT_PEAK_SEC, MIN_MS, MIN_SEC, PEAKS, SEC, TZ_MIN } from "./constants";
import type { Network, Node } from "./network";

/** 问 "这个停靠, 这个方向, 某时刻之后的车"。 */
export type ArrivalQuery = { node: Node; at: number };
export type Arrival = { at: number; confidence: MetroConfidence };

/**
 * 到站数据源: 现在只有时刻表估算, 以后接实时接口只要再实现一个, 在 PROVIDERS 里登记一行。
 * expectedWait 是同步的期望等车秒数, 给算路用 (算路时不能逐条出网); next 是异步的, 给行程用 (可以出网, 失败由 withFallback 兜底)。
 * 没车 (末班已过) 时 next 返回空数组, expectedWait 返回 null。
 */
export interface ArrivalProvider {
  readonly id: string;
  readonly live: boolean;
  expectedWait(q: ArrivalQuery): number | null;
  next(q: ArrivalQuery, n?: number): Promise<Arrival[]>;
}

/** 当地 (东八区) 的星期 (1 到 7) 与当天分钟。 */
export function localClock(ts: number): { dow: number; min: number; day0: number } {
  const local = ts + TZ_MIN * MIN_MS;
  const day0 = Math.floor(local / DAY_MS) * DAY_MS - TZ_MIN * MIN_MS;
  const dow = ((new Date(local).getUTCDay() + 6) % 7) + 1;
  return { dow, min: Math.floor((local % DAY_MS) / MIN_MS), day0 };
}

// "06:16" -> 376; 凌晨 4 点前的末班算前一天的延续 ("00:04" -> 1444)
const EARLY_MIN = 240;
const hm = (s: string): number | null => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(s);
  if (!m) return null;
  const v = Number(m[1]) * 60 + Number(m[2]);
  return v < EARLY_MIN ? v + 1440 : v;
};

const isPeak = (min: number) => PEAKS.some(([a, b]) => min >= a && min < b);

/** 按时刻表的首末班和高峰 / 平峰发车间隔估算; 不知道车具体几点来, 等车按半个间隔算。 */
export class TimetableArrivals implements ArrivalProvider {
  readonly id = "timetable";
  readonly live = false;
  constructor(private readonly net: Network) {}

  // 当前时刻的服务窗口与间隔 (秒); 末班后到次日首班前返回 open=false 与下一个首班时刻
  private service(q: ArrivalQuery): { headway: number; open: boolean; firstAt: number | null } {
    const { dow, min, day0 } = localClock(q.at);
    const work = dow <= 5 ? 0 : 1;
    const tt = this.net.timetable(q.node);
    const peak = work === 0 && isPeak(min);
    const headway = (peak ? tt?.peak[work] : tt?.off[work]) || (peak ? DEFAULT_PEAK_SEC : DEFAULT_OFFPEAK_SEC);
    if (!tt) return { headway, open: true, firstAt: null };
    const first = hm(tt.first[work]);
    const last = hm(tt.last[work]);
    const nowMin = min < EARLY_MIN ? min + 1440 : min;
    if (first !== null && nowMin < first) return { headway, open: false, firstAt: day0 + first * MIN_MS };
    if (last !== null && nowMin > last) return { headway, open: false, firstAt: null };
    return { headway, open: true, firstAt: null };
  }

  expectedWait(q: ArrivalQuery): number | null {
    const s = this.service(q);
    if (s.open) return Math.round(s.headway / 2);
    return s.firstAt === null ? null : Math.round((s.firstAt - q.at) / SEC);
  }

  async next(q: ArrivalQuery, n = 2): Promise<Arrival[]> {
    const s = this.service(q);
    if (!s.open && s.firstAt === null) return [];
    const start = s.open ? q.at + (s.headway / 2) * SEC : s.firstAt!;
    const confidence: MetroConfidence = s.open ? "estimate" : "schedule";
    return Array.from({ length: n }, (_, i) => ({ at: Math.round(start + i * s.headway * SEC), confidence }));
  }
}

/** 先问 primary (如实时接口), 出错或没数据时用 fallback; 算路的期望等车优先用 primary 的。 */
export function withFallback(primary: ArrivalProvider, fallback: ArrivalProvider): ArrivalProvider {
  return {
    id: primary.id,
    live: primary.live,
    expectedWait: (q) => primary.expectedWait(q) ?? fallback.expectedWait(q),
    next: async (q, n) => {
      try {
        const got = await primary.next(q, n);
        if (got.length) return got;
      } catch (e) {
        console.error("地铁到站数据源出错, 改用时刻表:", primary.id, e);
      }
      return fallback.next(q, n);
    },
  };
}

/** 可选的数据源: 设置里写 id 选用。接实时接口时在这里加一行, 用 withFallback 包上时刻表。 */
export const PROVIDERS: Record<string, (net: Network) => ArrivalProvider> = {
  timetable: (net) => new TimetableArrivals(net),
};

export function providerOf(id: string, net: Network): ArrivalProvider {
  return (PROVIDERS[id] ?? PROVIDERS.timetable!)(net);
}

export const waitText = (sec: number) => `${Math.max(1, Math.round(sec / MIN_SEC))} 分钟`;
