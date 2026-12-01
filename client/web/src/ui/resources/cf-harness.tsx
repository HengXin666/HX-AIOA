import type { CfBucket, CfSeries, CfTimeline, CfUsage } from "@hx-aioa/protocol";
import { CF_BUCKET_MS } from "@hx-aioa/protocol";
import { STORAGE_REFRESH } from "../../core/constants";
import { CfTimelinePanel } from "./CfTimeline";

// 只在 vite dev 且地址带 ?cfmock 时由 main.tsx 加载: 不登录, 用假数据看 CF 额度按时段 (#215), 截图自检用, 生产包里剔除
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
  const rate = points.slice(-4, -1).reduce((a, b) => a + b, 0) / (3 * ms);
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
  const bucket = (url.searchParams.get("bucket") ?? "1h") as CfBucket;
  const body: CfUsage = { configured: true, at: NOW, day: new Date(NOW).toISOString().slice(0, 10), items: [], timeline: timeline(bucket) };
  return Response.json(body);
};
localStorage.setItem(STORAGE_REFRESH, "mock");

export default function CfHarness() {
  return (
    <div className="flex w-full flex-col gap-4 p-6">
      <CfTimelinePanel />
    </div>
  );
}
