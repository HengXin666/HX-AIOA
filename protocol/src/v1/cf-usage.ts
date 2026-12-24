// CF 额度 (#215): GET /api/v1/cf/usage 的返回; 带 ?bucket=1h|30m 时另给今天 (UTC 日) 的时段序列 timeline。
// 见 docs/deploy/cf-usage.md "按时段"。
import { PATH_CTX } from "./ctx";

/** 时段桶: 1h (默认) 或 30m。 */
export const CF_BUCKETS = ["1h", "30m"] as const;
export type CfBucket = (typeof CF_BUCKETS)[number];
export const CF_BUCKET_DEFAULT: CfBucket = "1h";
export const CF_BUCKET_MS: Record<CfBucket, number> = { "1h": 3_600_000, "30m": 1_800_000 };
export const CF_BUCKET_QUERY = "bucket";

/** 产品分组, 两端按这个顺序与名字展示。 */
export const CF_PRODUCTS = ["do", "d1", "worker"] as const;
export type CfProduct = (typeof CF_PRODUCTS)[number];
export const CF_PRODUCT_LABEL: Record<CfProduct, string> = { do: "Durable Objects", d1: "D1", worker: "Workers" };

/** 按当前速度推算: endOfDay 是到 UTC 日末的预计总量; overAt 是预计 (或已经) 超额的时刻 (毫秒), 不会超额时没有。 */
export type CfProjection = { perHour: number; endOfDay: number; ratio?: number; overAt?: number; over?: boolean };

/**
 * 一条时段序列。kind = sum: points 是每桶增量, cumulative 是到该桶末的累计, 对照每日额度;
 * kind = level: points 是每桶的存量 (取最大值, 空桶沿用上一桶), 对照总额度, 不按天重置。
 * points 只到当前桶 (含), 长度 <= CfTimeline.count; projected 与 X 轴等长, 当前桶之前为 null。
 * unavailable: 该数据集在账号或计划上查不到的原因, 此时没有数据字段。
 */
export type CfSeries = {
  key: string;
  product: CfProduct;
  label: string;
  unit: string;
  kind: "sum" | "level";
  limit?: number;
  total?: number;
  points?: number[];
  cumulative?: number[];
  projected?: (number | null)[];
  projection?: CfProjection;
  unavailable?: string;
};

/** start: 今天 UTC 0 点 (毫秒); resetAt: 下次重置 (明天 UTC 0 点); count: 一天的桶数; at: 数据时间。 */
export type CfTimeline = { bucket: CfBucket; bucketMs: number; start: number; resetAt: number; count: number; at: number; series: CfSeries[] };

export type CfUsagePart = { name: string; used: number };
export type CfUsageItem = { key: string; label: string; used: number; limit: number; unit: string; by?: CfUsagePart[] };
export type CfUsage = {
  configured: boolean;
  at?: number;
  day?: string;
  items?: CfUsageItem[];
  split?: string;
  // storedBytes: 整个账号 DO 存储 (CF 统计, 有延迟); hubBytes: 主 Hub 数据库当前大小 (实时)
  storage?: { storedBytes?: number; limit: number; hubBytes?: number; error?: string };
  timeline?: CfTimeline;
  timelineError?: string;
};

export const isCfBucket = (v: unknown): v is CfBucket => typeof v === "string" && (CF_BUCKETS as readonly string[]).includes(v);

// SQL 计量 (#169): GET /api/v1/cf/sql 的返回, 按 "入口 + 语句" 累计 Hub DO SQLite 的行读写; n 是执行次数
// plugin (#1191): 这条语句是哪个插件发的 (经插件自己的 ctx.sql / ctx.storage, 或插件路由 {plugin} / plugin-view/{id}); 内核自己的不带
export type CfSqlRow = { entry: string; stmt: string; n: number; r: number; w: number; plugin?: string };
// 按插件合计 (#1191): quota 为每插件每日写行配额, 先只记不拦 (over 标出超了的)
// 跨天的入口记录 (#1193 死接口先计量再删): 每个入口最后一次被调的那天与累计次数; since 起记的那天。含当天 (还没落库的部分现算)
export type CfSeenEntry = { last: string; n: number };
export type CfSeen = { since: string; entries: Record<string, CfSeenEntry> };
export type CfPluginUse = { id: string; n: number; r: number; w: number; quota: number; over: boolean };
export const PLUGIN_WRITE_QUOTA = 5_000;
// wakes: 当天 Hub DO 被唤醒的次数; entries: 每个入口跑了几次
// ms (#1165): 每个入口累计墙钟毫秒 (含等 I/O); parts: 合并了哪些 DO 实例 (主 Hub, HxoaWatcher, 子号 Hub), 非主 Hub 的入口名前带 [实例]
export type CfSqlPart = { name: string; wakes: number; rowsRead: number; rowsWritten: number };
// 小时桶 (#1342): at 是该小时起点 (UTC, 毫秒); rows 是这一小时的入口+语句增量 (语句行数封顶, 超出的并进其他), entries 是入口次数。
// 每 3 小时检查点拿它算间隔增量与按速率推算全天, 不用靠两次快照相减。只留最近 26 小时。
export type CfSqlHour = { at: number; wakes: number; rowsRead: number; rowsWritten: number; entries: Record<string, number>; rows: CfSqlRow[] };
export type CfSqlReport = { day: string; since: number; at: number; wakes: number; entries: Record<string, number>; rowsRead: number; rowsWritten: number; rows: CfSqlRow[]; ms?: Record<string, number>; parts?: CfSqlPart[]; plugins?: CfPluginUse[]; seen?: CfSeen; hours?: CfSqlHour[] };
// 计量对账 (#1165): 账单按 DO 对象拆 (只算本 Worker 的命名空间), metered 是同一实例的计量; read / write 是 计量合计 / 账单合计
export type CfObjectUse = { name: string; rowsRead: number; rowsWritten: number; duration: number; meteredRead?: number; meteredWritten?: number };
export type CfCover = { read: number; write: number; billedRead: number; billedWritten: number; objects: CfObjectUse[] };

// 外接令牌读 CF 计量 (#1106): 要 read, 切点 agent.cf.read 放行; ?prev=1 换成前一天 (UTC 日), usage 为那天的全账号用量
export const PATH_CTX_CF = `${PATH_CTX}/cf`;
export const CTX_CF_PREV_Q = "prev";
// usage 查不到 (没配 CF 令牌, CF 接口出错) 时给 usageError, 不影响 sql
export type CtxCfReport = { prev: boolean; usage?: CfUsage; usageError?: string; sql?: CfSqlReport; cover?: CfCover; coverError?: string };
