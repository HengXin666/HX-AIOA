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
// ret: 返回给调用方的行数, r − ret 即扫描多读的行 (#1396); 老数据没有
export type CfSqlRow = { entry: string; stmt: string; n: number; r: number; w: number; plugin?: string; ret?: number };
// 按插件合计 (#1191): quota 为每插件每日写行配额, 先只记不拦 (over 标出超了的)
// 跨天的入口记录 (#1193 死接口先计量再删): 每个入口最后一次被调的那天与累计次数; since 起记的那天。含当天 (还没落库的部分现算)
export type CfSeenEntry = { last: string; n: number };
export type CfSeen = { since: string; entries: Record<string, CfSeenEntry> };
export type CfPluginUse = { id: string; n: number; r: number; w: number; quota: number; over: boolean };
export const PLUGIN_WRITE_QUOTA = 5_000;
// wakes: 当天 Hub DO 被唤醒的次数; entries: 每个入口跑了几次
// ms (#1165): 每个入口累计墙钟毫秒 (含等 I/O); parts: 合并了哪些 DO 实例 (主 Hub, HxoaWatcher, 子号 Hub), 非主 Hub 的入口名前带 [实例]
// #1387: since 该实例计量起点, gaps 回收丢段 (从库里接上时, 上次落库到这次唤醒之间), restores 当天那份从哪接上的
export type CfSqlGap = { from: number; to: number };
// stale: 边缘副本比库旧, 改从库接的次数 (#1396)
export type CfSqlRestores = { edge: number; store: number; fresh: number; stale?: number };
export type CfSqlPart = { name: string; wakes: number; rowsRead: number; rowsWritten: number; since?: number; gaps?: CfSqlGap[]; restores?: CfSqlRestores };
// 小时桶 (#1342): at 是该小时起点 (UTC, 毫秒); rows 是这一小时的入口+语句增量 (语句行数封顶, 超出的并进其他), entries 是入口次数。
// 每 3 小时检查点拿它算间隔增量与按速率推算全天, 不用靠两次快照相减。只留最近 26 小时。
export type CfSqlHour = { at: number; wakes: number; rowsRead: number; rowsWritten: number; entries: Record<string, number>; rows: CfSqlRow[] };
export type CfSqlReport = { day: string; since: number; at: number; wakes: number; entries: Record<string, number>; rowsRead: number; rowsWritten: number; rows: CfSqlRow[]; ms?: Record<string, number>; parts?: CfSqlPart[]; plugins?: CfPluginUse[]; seen?: CfSeen; hours?: CfSqlHour[];
  // #1387: byEntry 按入口的准确合计 (不受语句行数封顶); otherByEntry 其他 | 其他 那行按入口拆 (byEntry 减去该入口语句行, 前 20)
  byEntry?: Record<string, { n: number; r: number; w: number; ret?: number }>;
  otherByEntry?: { entry: string; r: number; w: number }[];
  restores?: CfSqlRestores;
  gaps?: CfSqlGap[];
};
// 解释率 = (计量 + 估算) / 同窗口账单, 估算单列不进 read/write (#1396); blind 剩余盲区 = 账单 - 计量 - 估算 (可为负), top 该小时计量大头
// scan: 已结算小时里带 ret 的计量行, read 游标读行 (含扫描), returned 返回给调用方的行; 索引写行游标拆不出, 不报
export type CfExplainHour = { at: number; billed: CfRW; metered: CfRW; estimate: CfRW; blind: CfRW; top: { entry: string; r: number; w: number }[] };
export type CfExplain = { read: number; write: number; billed: CfRW; metered: CfRW; estimate: CfRW; blind: CfRW; unmetered: CfRW; scan?: { read: number; returned: number }; basis: string; hours: CfExplainHour[] };
// 计量对账 (#1165): 账单按 DO 对象拆 (只算本 Worker 的命名空间), metered 是同一实例的计量; read / write 是 计量合计 / 账单合计
// #1387: status 已计量 / 子号超上限没取 / 账单对象对不上账号 / 取计量失败; windowRead/Written 该对象计量窗口内的账单, lost* 落在回收丢段里的账单 (15 分钟桶)
export type CfObjectStatus = "metered" | "capped" | "no-user" | "failed";
export type CfObjectUse = { name: string; rowsRead: number; rowsWritten: number; duration: number; meteredRead?: number; meteredWritten?: number; status: CfObjectStatus; windowRead: number; windowWritten: number; lostRead?: number; lostWritten?: number };
export type CfRW = { r: number; w: number };
// 每小时 (UTC) 已计量对象的账单与计量, wakes 为该小时唤醒次数; settled (#1394) 该小时整个落在账单结算点之前
export type CfCoverHour = { at: number; billedRead: number; billedWritten: number; meteredRead: number; meteredWritten: number; wakes: number; settled: boolean };
// #1394: window 同窗口 (账单与计量切在同一结算点); day 账单没有 15 分钟桶, read/write 即全天口径; pending 还没有已结算的整点, read/write 为 0
export type CfCoverMode = "window" | "day" | "pending";
// 结算点之后 (账单还没到) 的计量与账单, 不进覆盖率
export type CfUnsettled = { meterRead: number; meterWritten: number; billRead: number; billWritten: number };
// #1387: read / write 为同窗口覆盖率 = 计量合计 / 各对象计量窗口内账单 (已计量对象用自己的 [since 取整 15 分钟, at], 其余用主 Hub 窗口);
// readAll / writeAll 为全天口径 (计量 / 全天账单); outside 计量起点前的账单 (不进分母), unmetered 未计量对象窗口内账单, lost 回收丢段账单;
// perWake 唤醒底噪反推: Σ(账单 - 计量) / Σ唤醒 (只用已结算小时)
// #1394: billAt 账单取数时刻; settledAt 结算点 (当天为 billAt 减滞后余量往前的整点, 前一天为日末), 分子分母都切在这里; reason 为 day / pending 的原因
export type CfCover = {
  mode: CfCoverMode;
  reason?: string;
  billAt: number;
  settledAt: number;
  unsettled: CfUnsettled;
  read: number;
  write: number;
  billedRead: number;
  billedWritten: number;
  readAll: number;
  writeAll: number;
  billedReadAll: number;
  billedWrittenAll: number;
  window: { since: number; at: number };
  outside: CfRW;
  unmetered: CfRW;
  lost: CfRW;
  hourly: CfCoverHour[];
  perWake?: CfRW;
  objects: CfObjectUse[];
  explain?: CfExplain;
};

// 外接令牌读 CF 计量 (#1106): 要 read, 切点 agent.cf.read 放行; ?prev=1 换成前一天 (UTC 日), usage 为那天的全账号用量
export const PATH_CTX_CF = `${PATH_CTX}/cf`;
export const CTX_CF_PREV_Q = "prev";
// usage 查不到 (没配 CF 令牌, CF 接口出错) 时给 usageError, 不影响 sql
export type CtxCfReport = { prev: boolean; usage?: CfUsage; usageError?: string; sql?: CfSqlReport; cover?: CfCover; coverError?: string };
