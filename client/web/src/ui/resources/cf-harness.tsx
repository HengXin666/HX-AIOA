import type { CfBucket, CfEndpoints, CfEpCell, CfEpDim, CfEpHour, CfSeries, CfTimeline, CfUsage } from "@hx-aioa/protocol";
import { CF_BUCKET_MS, CF_EP_DIMS } from "@hx-aioa/protocol";
import { STORAGE_REFRESH } from "../../core/constants";
import { CfEndpointsPanel } from "./CfEndpoints";
import { valueOf } from "./cf-endpoints-model";
import { CfTimelinePanel } from "./CfTimeline";

// 只在 vite dev 且地址带 ?cfmock 时由 main.tsx 加载: 不登录, 用假数据看 CF 额度按时段 (#215) 与按接口 (#1504), 截图自检用, 生产包里剔除
// &vps=off 看 VPS 不在线 (只画今天)
const DAY = 86_400_000;
const H = 3_600_000;
// 假的 "现在": UTC 当天 15:20, 图上有走过的部分也有预计的部分
const NOW = Math.floor(Date.now() / DAY) * DAY + 15 * H + 20 * 60_000;

// 每小时的量: 白天高晚上低, peak 是峰值小时的量
const shape = (h: number, peak: number) => Math.round(peak * (0.25 + 0.75 * Math.max(0, Math.sin(((h - 4) / 24) * Math.PI * 2))));

function sum(key: string, product: CfSeries["product"], label: string, unit: string, peak: number, bucket: CfBucket, limit?: number): CfSeries {
  const ms = CF_BUCKET_MS[bucket];
  const start = Math.floor(NOW / DAY) * DAY;
  const count = DAY / ms;
  const cur = Math.floor((NOW - start) / ms);
  const points = Array.from({ length: cur + 1 }, (_, i) => Math.round(((shape((i * ms) / H, peak) * ms) / H) * (i === cur ? 1 / 3 : 1)));
  let n = 0;
  const cumulative = points.map((p) => (n += p));
  // 满载口径 (#1504): 今天最忙一桶的速度
  const rate = Math.max(...points.slice(0, -1)) / ms;
  const total = n;
  const endOfDay = total + rate * (start + DAY - NOW);
  const projected = Array.from({ length: count }, (_, i) => (i < cur ? null : i === cur ? total : total + rate * (start + (i + 1) * ms - NOW)));
  const overAt = limit && endOfDay >= limit ? NOW + (limit - total) / rate : undefined;
  return {
    key,
    product,
    label,
    unit,
    kind: "sum",
    limit,
    total,
    points,
    cumulative,
    projected,
    projection: { perHour: rate * H, endOfDay, ...(limit ? { ratio: endOfDay / limit } : {}), ...(overAt ? { overAt } : {}) },
  };
}

function timeline(bucket: CfBucket): CfTimeline {
  const ms = CF_BUCKET_MS[bucket];
  const start = Math.floor(NOW / DAY) * DAY;
  const cur = Math.floor((NOW - start) / ms);
  const level = (key: string, product: CfSeries["product"], label: string, base: number, limit: number): CfSeries => ({
    key,
    product,
    label,
    unit: "B",
    kind: "level",
    limit,
    total: base + cur * 40_000,
    points: Array.from({ length: cur + 1 }, (_, i) => base + i * 40_000),
  });
  return {
    bucket,
    bucketMs: ms,
    start,
    resetAt: start + DAY,
    count: DAY / ms,
    at: NOW,
    series: [
      sum("doRequests", "do", "DO 请求", "次", 6_500, bucket, 100_000),
      sum("doDuration", "do", "DO 时长", "GB-s", 300, bucket, 13_000),
      sum("doRowsRead", "do", "DO 行读取", "行", 40_000, bucket, 5_000_000),
      sum("doRowsWritten", "do", "DO 行写入", "行", 900, bucket, 100_000),
      { key: "doStoredBytes", product: "do", label: "DO 存储", unit: "B", kind: "level", limit: 5 * 1024 ** 3, unavailable: "CF 今天没有存储统计" },
      sum("d1RowsRead", "d1", "D1 行读取", "行", 3_000, bucket, 5_000_000),
      sum("d1RowsWritten", "d1", "D1 行写入", "行", 300, bucket, 100_000),
      sum("d1Queries", "d1", "D1 查询", "次", 240, bucket),
      level("d1StoredBytes", "d1", "D1 存储", 78_000_000, 5 * 1024 ** 3),
      sum("workerRequests", "worker", "Worker 请求", "次", 2_400, bucket, 100_000),
    ],
  };
}

const real = window.fetch.bind(window);
window.fetch = async (input, init) => {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, location.href);
  if (!url.pathname.includes("/api/")) return real(input, init);
  if (url.pathname.endsWith("/auth/refresh")) return Response.json({ access: "mock", refresh: "mock", expiresIn: 3600, session: "s", user: { id: "u1", name: "hx", display: "HX" } });
  if (url.pathname.endsWith("/cf/endpoints")) return Response.json(endpoints(url.searchParams.get("days") === "7" ? 7 : 1));
  const bucket = (url.searchParams.get("bucket") ?? "1h") as CfBucket;
  const body: CfUsage = { configured: true, at: NOW, day: new Date(NOW).toISOString().slice(0, 10), items: [], timeline: timeline(bucket) };
  return Response.json(body);
};
localStorage.setItem(STORAGE_REFRESH, "mock");

// 按接口的假入口: [名字, 每小时峰值次数, 每次读行, 每次写行, 每次活跃毫秒, 夜里是否空闲]
const EPS: [string, number, number, number, number, boolean][] = [
  ["POST /api/v1/messages", 60, 8, 6, 40, true],
  ["ws send", 90, 4, 6, 15, true],
  ["GET /api/v1/stream · 安卓", 30, 30, 0, 120, false],
  ["cron halfHourly", 2, 850, 200, 900, false],
  ["alarm", 12, 6, 4, 30, false],
  ["init", 40, 10, 0, 60, false],
  ["POST /api/v1/ctx/send · cli", 25, 9, 6, 50, true],
  ["GET /api/v1/ctx/listen · cli", 20, 60, 1, 200, false],
  ["GET /api/v1/chats", 15, 40, 0, 35, true],
  ["POST /api/v1/ctx/working · cli", 40, 3, 0, 10, true],
  ["rpc hxoaWatch", 6, 20, 3, 80, false],
  ["ws read", 50, 2, 1, 8, true],
  ["GET /api/v1/cf/usage", 2, 1, 0, 400, true],
  ["POST /api/v1/files", 3, 5, 4, 300, true],
  ["ws close 1001", 8, 2, 1, 5, true],
  ["GET /api/v1/projects", 6, 12, 0, 20, true],
];
const loadAt = (h: number, idle: boolean) => (idle ? Math.max(0, Math.sin(((h - 6) / 24) * Math.PI * 2)) : 0.4 + 0.6 * Math.max(0, Math.sin(((h - 4) / 24) * Math.PI * 2)));
function epHour(at: number): CfEpHour {
  const h = new Date(at).getUTCHours();
  const e: Record<string, CfEpCell> = {};
  for (const [name, peak, r, w, ms, idle] of EPS) {
    const n = Math.round(peak * loadAt(h, idle));
    if (n) e[name] = { n, r: n * r, w: n * w, ms: n * ms, c: name === "init" ? n : 0 };
  }
  return { at, e };
}
function endpoints(days: 1 | 7): CfEndpoints {
  const start = Math.floor(NOW / DAY) * DAY;
  const off = location.search.includes("vps=off");
  const from = off ? start : start - (days - 1) * DAY;
  const hours = Array.from({ length: Math.floor((NOW - from) / H) + 1 }, (_, i) => epHour(from + i * H));
  const today: Record<string, CfEpCell> = {};
  for (const hr of hours.filter((x) => x.at >= start))
    for (const [k, c] of Object.entries(hr.e)) {
      const o = (today[k] ??= { n: 0, r: 0, w: 0, ms: 0, c: 0 });
      for (const f of ["n", "r", "w", "ms", "c"] as const) o[f] += c[f];
    }
  const stmts = { "POST /api/v1/messages": [{ stmt: "INSERT INTO ev (seq, channel, ...) VALUES (?, ?, ...)", n: 900, r: 0, w: 900 }, { stmt: "SELECT seq FROM ev WHERE cid = ?", n: 900, r: 900, w: 0 }], "cron halfHourly": [{ stmt: "SELECT * FROM gh_trend", n: 30, r: 24_000, w: 0, plugin: "github" }] };
  const vps = off ? { on: false as const, reason: "VPS 存储连不上: 连接超时" } : { on: true as const, archivedAt: start + 15 * H + 5 * 60_000 };
  return { day: new Date(NOW).toISOString().slice(0, 10), at: NOW, since: start, days, today, stmts, hours, red: { rowsWritten: 10_000, rowsRead: 500_000, doRequests: 10_000, doDuration: 1_300, workerRequests: 10_000 }, vps };
}
// 账单比计量多一截 (未计量): 静态资源, 别的实例, 空转
const METERED = endpoints(1);
const BILL_X: Record<CfEpDim, number> = { rowsWritten: 1.1, rowsRead: 1.3, doRequests: 1.2, doDuration: 2.5, workerRequests: 1.6 };
const USAGE: CfUsage = {
  configured: true,
  items: CF_EP_DIMS.map((d) => ({ key: d, label: d, unit: "", limit: 100_000, used: Math.round(Object.entries(METERED.today).reduce((n, [e, c]) => n + valueOf(c, d, e), 0) * BILL_X[d] * 100) / 100 })),
};

export default function CfHarness() {
  return (
    <div className="flex w-full flex-col gap-4 p-6">
      <CfTimelinePanel />
      <CfEndpointsPanel usage={USAGE} />
    </div>
  );
}
