// CF 额度 (#215): GET /api/v1/cf/usage 的返回; 带 ?bucket=1h|30m 时另给今天 (UTC 日) 的时段序列 timeline。
// 见 docs/deploy/cf-usage.md "按时段"。
import { PATH_CTX } from "./ctx";
import { QUANT_HOUR_MS, quantLine, quantNum, type QuantLine } from "./quant";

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
  // red 每日红线 (免费额度 × 红线比例), 只有有预算的五项带; quant 今天的归一结论行 (服务端算好, #1736, 不和昨天比 #2041 收尾)
  red?: number;
  quant?: QuantLine[];
};

/** start: 今天 UTC 0 点 (毫秒); resetAt: 下次重置 (明天 UTC 0 点); count: 一天的桶数; at: 数据时间。 */
export type CfTimeline = { bucket: CfBucket; bucketMs: number; start: number; resetAt: number; count: number; at: number; series: CfSeries[] };

export type CfUsagePart = { name: string; used: number };
export type CfUsageItem = { key: string; label: string; used: number; limit: number; unit: string; by?: CfUsagePart[] };
// DO 请求按脚本 (#1423 Q0): 账号级账单按 scriptName + 命名空间类拆, self = 本部署 (Hub 所在脚本) 小计 = hub + watcher + selfOther;
// warden 单列不进 self; others 列其他脚本名。只读已有的拆分查询, 不另发请求
export const CF_DO_HUB_CLASS = "Hub";
export const CF_DO_WATCHER_CLASS = "HxoaWatcher";
export const CF_WARDEN_PREFIX = "warden";
export type CfDoScripts = { total: number; self: number; script?: string; hub: number; watcher: number; selfOther: number; warden: number; other: number; others: CfUsagePart[] };
export type CfUsage = {
  configured: boolean;
  doScripts?: CfDoScripts;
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
// edgeNone / edgeBad (#1528): 从库接时边缘缓存两格都没有 / 有但读不出 (解析失败) 的次数
export type CfSqlRestores = { edge: number; store: number; fresh: number; stale?: number; edgeNone?: number; edgeBad?: number };
// 计量流水 (#1749): 丢段时间窗里从 WAE 流水按入口补回的增量; hours 按整点 (毫秒字符串) 的读写, by 按入口从大到小
export type CfTapeEntry = { entry: string; n: number; r: number; w: number; ms: number };
export type CfTapeBack = { points: number; r: number; w: number; ms: number; hours: Record<string, CfRW>; by: CfTapeEntry[] };
// tape 该实例写流水用的名字 (没开流水时没有), tapePoints 当天写了几点 (计量自己的 WAE 成本), tapeBack 丢段补回
export type CfSqlPart = { name: string; wakes: number; rowsRead: number; rowsWritten: number; since?: number; gaps?: CfSqlGap[]; restores?: CfSqlRestores; tape?: string; tapePoints?: number; tapeBack?: CfTapeBack };
// 小时桶 (#1342): at 是该小时起点 (UTC, 毫秒); rows 是这一小时的入口+语句增量 (语句行数封顶, 超出的并进其他), entries 是入口次数。
// 每 3 小时检查点拿它算间隔增量与按速率推算全天, 不用靠两次快照相减。只留最近 26 小时。
// 时长 (#1406): act 每个入口这一小时的活跃 (ms 毫秒, 同一入口并发按区间并集; c 由它触发的冷唤醒, 冷唤醒的区间从实例构造算起; e 已并入的最晚结束时刻, 跨批去重);
// actMs 全部入口区间并集 (该实例这一小时 DO 在跑入口的毫秒), actEnd 同 e; cold 冷唤醒次数 (= 各入口 c 之和); alarmW 这一小时 setAlarm 计的行写 (alarm.set 语句)
export type CfActEntry = { ms: number; c: number; e: number };
// 溢出按入口 (#1493): 语句行封顶后挤出去的, 按入口合计 (键为入口, 超 24 个入口并进 "其他"); stmt/plugin 是并进来的最重 (r + 50w) 一条, sr/sw 它自己的读写
// by (#1983, 只在 "其他" 上): 并进来的每个入口的 [次数, 读, 写], 封顶 64 个入口 (满了淘汰最轻), 拆得开 "其他" 是哪些入口
export type CfSqlRest = { n: number; r: number; w: number; stmt: string; plugin?: string; sr: number; sw: number; by?: Record<string, number[]> };
// #1511: rest 满 24 个入口时淘汰最轻 (r + 50w) 的入口进 "其他", 所以 "其他" 只剩被淘汰的轻入口;
// #1496 前的老格式 "其他 | 其他" 行读出时入口名换成 CF_SQL_LEGACY (存的不动), 与新的溢出分开
export const CF_SQL_OTHER = "其他";
// 链式空档 (#1800): 入口之后按这么久计费的尾巴 (CF 休眠门槛), 实例内空档按这些边界分桶 (<2s, 2-10s, 10-30s, 30s+)
export const CF_CHAIN_TAIL_MS = 10_000;
export const CF_CHAIN_GAP_EDGES = [2_000, 10_000, 30_000];
// 成批移出账 (#23241): 四类入口按类合起来算独撑 (只有这一类的区间在撑着实例的毫秒) 与去掉四类后的模型醒时; 类外入口不分类
export const CF_CHAIN_CLASSES = ["ctx/stream 长连", "hook 回调", "hxoad 推送", "rpc sync"] as const;
export type CfChainClass = (typeof CF_CHAIN_CLASSES)[number];
export function cfChainClassOf(entry: string): CfChainClass | undefined {
  if (entry.includes("/ctx/stream") || entry.startsWith("ws ctx_relay") || /^(\[[^\]]*\] )?ws close \d+ · (ctx流|relay)/.test(entry)) return "ctx/stream 长连";
  if (entry.includes("/cloud-agent/hook/")) return "hook 回调";
  if (entry.includes("/hxoa/:id/push")) return "hxoad 推送";
  if (/(^|\] )rpc sync$/.test(entry)) return "rpc sync";
  return undefined;
}
export const CF_SQL_LEGACY = "#1496 前遗留";
export type CfSqlHour = { at: number; wakes: number; rowsRead: number; rowsWritten: number; entries: Record<string, number>; rows: CfSqlRow[]; act?: Record<string, CfActEntry>; actMs?: number; actEnd?: number; cold?: number; alarmW?: number; rest?: Record<string, CfSqlRest>; who?: Record<string, CfRW>; fall?: Record<string, Record<string, number>>; keep?: Record<string, number>; keepMs?: number; hold?: Record<string, number>; holdSite?: Record<string, number>; chainMs?: number; gaps?: number[]; solo?: Record<string, number>; soloCls?: Record<string, number>; restMs?: number; batch?: Record<string, number>; batchSets?: Record<string, number> };
// 按 "谁" 分账 (#1519): 键是 ctx:<令牌 id> / key:<Agent key id> / user:<子号 id> / owner, 空串是系统 (RPC, 闹钟, cron, 计量自己); 各 "谁" 之和等于 rowsRead / rowsWritten
// fall (#2033): 读副本回落入口 (带 · 回落 的) 按谁的次数, 入口 → 谁 → 次数, 不论读没读行; 拆得到哪把令牌在回落
// n 鉴权到它的入口次数, ms 这些入口的墙钟毫秒, top 读写最重 (r + 50w) 的几个入口
export type CfSqlWho = { name?: string; n: number; r: number; w: number; ms: number; top: { entry: string; r: number; w: number }[] };
export type CfSqlReport = { day: string; since: number; at: number; wakes: number; entries: Record<string, number>; rowsRead: number; rowsWritten: number; rows: CfSqlRow[]; ms?: Record<string, number>; parts?: CfSqlPart[]; plugins?: CfPluginUse[]; seen?: CfSeen; hours?: CfSqlHour[];
  byWho?: Record<string, CfSqlWho>;
  // #1387: byEntry 按入口的准确合计 (不受语句行数封顶); otherByEntry 其他 | 其他 那行按入口拆 (byEntry 减去该入口语句行, 前 20)
  byEntry?: Record<string, { n: number; r: number; w: number; ret?: number }>;
  otherByEntry?: { entry: string; r: number; w: number }[];
  // #1493: 当天语句行封顶后溢出的, 按入口与最重语句 (rowsRead/rowsWritten 含它)
  rest?: Record<string, CfSqlRest>;
  restores?: CfSqlRestores;
  gaps?: CfSqlGap[];
  // #1749: 本实例写计量流水用的名字与当天写了几点
  tape?: string;
  tapePoints?: number;
};
// 解释率 = (计量 + 估算) / 可比已结算账单, 估算单列不进 read/write (#1396); blind 剩余盲区 = 账单 - 计量 - 估算 (可为负), top 该小时计量大头
// scan: 可比已结算小时里带 ret 的计量行, read 游标读行 (含扫描), returned 返回给调用方的行; 索引写行游标拆不出, 不报
// #1399: parts 按实例拆的账单与计量 (只算已计量对象), 看得出子号 Hub / HxoaWatcher 各自的残差
export type CfExplainHour = { at: number; billed: CfRW; metered: CfRW; estimate: CfRW; blind: CfRW; top: { entry: string; r: number; w: number }[]; parts: CfCoverPart[] };
// back (#1749): 丢段里从计量流水补回的, 进解释率分子, 不再算盲区
export type CfExplain = { read: number; write: number; billed: CfRW; metered: CfRW; back?: CfRW; estimate: CfRW; blind: CfRW; unmetered: CfRW; scan?: { read: number; returned: number }; basis: string; hours: CfExplainHour[]; parts: CfCoverPart[] };
// 计量对账 (#1165): 账单按 DO 对象拆 (只算本 Worker 的命名空间), metered 是同一实例的计量
// #1387: status 已计量 / 子号超上限没取 / 账单对象对不上账号 / 取计量失败; lost* 落在回收丢段里的账单 (15 分钟桶)
// #1399: windowRead/Written 该对象在可比已结算小时里的账单 (进覆盖率分母的那部分)
export type CfObjectStatus = "metered" | "capped" | "no-user" | "failed";
export type CfObjectUse = { name: string; rowsRead: number; rowsWritten: number; duration: number; meteredRead?: number; meteredWritten?: number; status: CfObjectStatus; windowRead: number; windowWritten: number; lostRead?: number; lostWritten?: number };
export type CfRW = { r: number; w: number };
// 一个实例 (主 Hub, HxoaWatcher, 子号 Hub x) 的账单与计量 (#1399): 账单按 DO 对象名, 计量按小时行入口的 [实例] 前缀 (没有前缀的归主 Hub)
export type CfCoverPart = { name: string; billed: CfRW; metered: CfRW };
// 每小时 (UTC) 已计量对象的账单与计量, wakes 为该小时唤醒次数; settled (#1394) 该小时整个落在账单结算点之前
// #1399: comparable 该小时在修后可比段 (>= comparableFrom); parts 按实例拆, 只列有量的, 相加等于该小时合计
// #1511: lost 该小时可比已结算段里落在回收丢段的账单 (不进任何入口), 没有就不带
// #1662: lost 封顶到该小时各对象的残差 (账单 - 计量); lostIn 丢段所在 15 分钟桶里丢段外已进入口的那份 (原来混在 lost 里)
export type CfCoverHour = { at: number; billedRead: number; billedWritten: number; meteredRead: number; meteredWritten: number; wakes: number; settled: boolean; comparable: boolean; parts: CfCoverPart[]; lost?: CfRW; lostIn?: CfRW; lostBack?: CfRW };
// #1394: window 有可比已结算小时; day 账单没有 15 分钟桶, 不报覆盖率 (read/write 为 0, 只给 ledger.day);
// pending 还没有可比已结算小时 (还没结算到整点, 或已结算的都是修前小时), read/write 为 0
export type CfCoverMode = "window" | "day" | "pending";
// 结算点之后 (账单还没到) 的计量与已计量对象的账单, 不进覆盖率
export type CfUnsettled = { meterRead: number; meterWritten: number; billRead: number; billWritten: number };
// 全天账本 (#1399): 当天全部账单的去向, 五项相加严格等于 day。outside / incomparable / comparable / unsettled 只算已计量对象的桶:
// outside 计量起点前, incomparable 修前不可比的已结算小时, comparable 修后可比已结算小时, unsettled 结算点之后;
// unmetered 未计量对象当天全部账单 (不论时间)。账单没有 15 分钟桶 (mode day) 时只有 day
export type CfLedgerSplit = { outside: CfRW; incomparable: CfRW; comparable: CfRW; unsettled: CfRW; unmetered: CfRW };
export type CfLedger = { day: CfRW } | ({ day: CfRW } & CfLedgerSplit);
// 修前不可比段 (#1399): [from, to) 已结算但计量还在修前 (#1397 前计量有回退丢数), 已计量对象的账单与计量合计, 不进覆盖率
export type CfIncomparable = { billed: CfRW; metered: CfRW; from: number; to: number };
// 覆盖率口径 (#1387, #1394, #1399): read / write = 修后可比已结算小时 [comparableFrom, settledAt) 的计量 / 同一批小时的账单
// (已计量对象自计量起点 since 取整 15 分钟起的桶 + 未计量对象在这些小时的桶); billedRead/Written 即这个分母。
// 修前小时: 计量小时桶里有一行不带 ret (#1397 起每行都带 ret, 修前写过的行合并后永久不带), comparableFrom = 窗口内最后一个修前小时 + 1 小时, 没有修前小时则为主 Hub 计量起点所在整点。
// outside 计量起点前的已计量对象账单, unmetered 未计量对象在可比已结算小时的账单, lost 可比已结算小时里回收丢段的账单 (#1662 起按对象按小时封顶到残差), lostIn 同桶里已进入口的那份;
// perWake 唤醒底噪反推: Σ(账单 - 计量) / Σ唤醒 (只用可比已结算小时)
// billAt 账单取数时刻; settledAt 结算点 (当天为 billAt 减滞后余量往前的整点, 前一天为日末), 分子分母都切在这里; reason 为 day / pending 的原因
// 时长对账 (#1406): 账单 GB-s (已计量对象的 15 分钟桶) 对 计量活跃秒 × gb; idle 账单折算秒 - 计量活跃秒 (入口跑完到休眠的空转等), idlePerCold 按冷唤醒摊
// holdTop (#1789): 同一段续命按当时挂着的持有者 (timer:调用处, fetch:主机, 计量落边缘缓存) 拆, 没有挂起的记 idle (可休眠, 按 CF 口径不该计费)
// keepSec 续命 (#23241): 同一实例两次入口之间的空档按空档前最后结束的入口记 (keepTop); tailPerCold = (idle - keepSec) / cold, 实例最后一个入口到回收的尾巴
// clsSec / restSec (#23241): 四类按类独撑秒, 去掉四类后的模型醒时秒 (chainSec − restSec = 四类合计独撑)
// batchSetTop (#23241 下一刀): 每段醒时恰好由哪几批同时撑着 (批名按字母序用 + 连), 移出一组批能省的墙钟 = 键里的批全在这组里的段之和
// batchTop (#23241): 入口按来源归批 (hxoad / hook-node / ws / alarm / rpc / cli / app / other) 后的独占覆盖, 即整批移出主 Hub 能省的墙钟
// chainSec (#1800): 模型账单 = 每个入口区间加 10 秒尾巴的并集; gaps 实例内空档分桶次数; saveTop 每类入口的边际可省 (只被它覆盖的时间, 去掉这一类能省的墙钟)
// alarm: 行写残差 (账单 - 计量) 对 setAlarm 计的行写与闹钟触发次数, 看残差是不是闹钟
export type CfDurEntry = { entry: string; sec: number; cold: number; gbs: number };
export type CfDurHour = { at: number; settled: boolean; billedGbs: number; meteredGbs: number; activeSec: number; idleSec: number; cold: number; wakes: number; idlePerCold?: number; keepSec?: number; keepTop?: CfDurEntry[]; holdTop?: CfDurEntry[]; tailPerCold?: number; chainSec?: number; gaps?: number[]; saveTop?: CfDurEntry[]; clsSec?: Record<string, number>; restSec?: number; batchTop?: CfDurEntry[]; batchSetTop?: CfDurEntry[]; alarmW: number; alarmFires: number; blindW: number; top: CfDurEntry[] };
export type CfDuration = { gb: number; from: number; to: number; billedGbs: number; meteredGbs: number; ratio: number; idleSec: number; cold: number; idlePerCold?: number; unmeteredGbs: number; hours: CfDurHour[]; top: CfDurEntry[]; keepSec?: number; keepTop?: CfDurEntry[]; holdTop?: CfDurEntry[]; chainSec?: number; saveTop?: CfDurEntry[]; clsSec?: Record<string, number>; restSec?: number; batchTop?: CfDurEntry[]; batchSetTop?: CfDurEntry[]; alarm: { w: number; fires: number; blindW: number } };
export type CfCover = {
  duration?: CfDuration;
  mode: CfCoverMode;
  reason?: string;
  billAt: number;
  settledAt: number;
  comparableFrom: number;
  unsettled: CfUnsettled;
  read: number;
  write: number;
  billedRead: number;
  billedWritten: number;
  ledger: CfLedger;
  incomparable?: CfIncomparable;
  window: { since: number; at: number };
  outside: CfRW;
  unmetered: CfRW;
  lost: CfRW;
  lostIn?: CfRW;
  // #1749: 丢段里从流水补回的 (已封顶到残差, 不再算 lost), lostBy 补回按入口 (流水原值, 前几名), tapeError 流水查不到的原因
  lostBack?: CfRW;
  lostBy?: CfTapeEntry[];
  tapeError?: string;
  hourly: CfCoverHour[];
  perWake?: CfRW;
  objects: CfObjectUse[];
  explain?: CfExplain;
};

// 外接令牌读 CF 计量 (#1106): 要 read, 切点 agent.cf.read 放行; ?prev=1 换成前一天 (UTC 日), usage 为那天的全账号用量
export const PATH_CTX_CF = `${PATH_CTX}/cf`;
export const CTX_CF_PREV_Q = "prev";
// usage 查不到 (没配 CF 令牌, CF 接口出错) 时给 usageError, 不影响 sql
// 满载推算 (#1511): 全账号按小时账单, 已结算小时里的峰值 × 24 对红线 (免费额度 × 10%); gap = full − red, 正数是超出;
// lost 行读写两项峰值小时里落在回收丢段的账单 (只算已计量对象); unavailable 这一项查不到的原因, 此时数字为 0
export type CfFullItem = { key: string; label: string; unit: string; limit: number; red: number; peak: number; peakAt?: number; full: number; gap: number; lost?: number; unavailable?: string };
// settledTo 已结算到 (不含) 的整点, hours 已结算小时数; lost / outside 当天回收丢段与计量起点前的账单, 已在账单里, 不进任何入口
export type CfFullLoad = { at: number; settledTo: number; hours: number; items: CfFullItem[]; lost?: CfRW; outside?: CfRW };
export type CtxCfReport = { prev: boolean; usage?: CfUsage; usageError?: string; sql?: CfSqlReport; cover?: CfCover; coverError?: string; full?: CfFullLoad; fullError?: string };

// 按接口 (#1504): GET PATH_CF_ENDPOINTS?days=1|7 (主人, 路径在 paths.ts), 今天 Hub 内存计量 + VPS 归档的入口级小时桶; 排行, 未计量与满载估算在浏览器算
export const CF_EP_DAYS_Q = "days";
export const CF_EP_DAYS = [1, 7] as const;
export type CfEpDays = (typeof CF_EP_DAYS)[number];
// DO 时长按 0.125 GB 计 (128 MB 实例): GB-s = 活跃秒 × CF_DO_GB
export const CF_DO_GB = 0.125;
// 五个维度, 键与 CfUsageItem.key 同名, 按这个顺序切换
export const CF_EP_DIMS = ["rowsWritten", "rowsRead", "doRequests", "doDuration", "workerRequests"] as const;
export type CfEpDim = (typeof CF_EP_DIMS)[number];
// 一个入口一小时 (或一天) 的合计: n 入口次数, r / w 行读写, ms 活跃毫秒 (同入口并发取并集), c 它触发的冷唤醒
export type CfEpCell = { n: number; r: number; w: number; ms: number; c: number };
export type CfEpHour = { at: number; e: Record<string, CfEpCell> };
// 今天这个入口最费的语句 (Hub 计量的语句行, 按行读 + 50 × 行写排)
export type CfEpStmt = { stmt: string; n: number; r: number; w: number; plugin?: string };
// vps: on 时 archivedAt 是窗口里最后一次归档的时刻, 没归档过没有; off 时 reason 是原因, 只有今天
export type CfEpVps = { on: true; archivedAt?: number } | { on: false; reason: string };
// today: 今天 (UTC 日) 按入口合计; hours: 窗口内的小时桶 (升序, 今天及 26 小时内取内存, 更早取 VPS); red: 每个维度的每日红线 (免费额度 × 红线比例)
export type CfEndpoints = { day: string; at: number; since: number; days: CfEpDays; today: Record<string, CfEpCell>; stmts: Record<string, CfEpStmt[]>; hours: CfEpHour[]; red: Partial<Record<CfEpDim, number>>; vps: CfEpVps };
export const isCfEpDays = (v: unknown): v is CfEpDays => (CF_EP_DAYS as readonly unknown[]).includes(v);
// Web 按接口区块的界面切点 (#1504): 入参 CfEndpoints + 维度 + 账单, 结果排行 (core 是 Web cf-endpoints-model 的 rank)
export const POINT_CF_EP_RANK = "ui.cf.endpoints.rank";

const pad2 = (n: number) => String(n).padStart(2, "0");
// 结论行的尾巴 (#2041 收尾): 两天的调度量不同, 只摆今天的归一值
export const CF_NOT_YESTERDAY = "调度量每天不同, 不和昨天比";
const sumTo = (xs: readonly number[] | undefined, n: number) => (xs ?? []).slice(0, n).reduce((a, b) => a + b, 0);

// 每项用量摊到哪个操作上 (#1736 重做): 分母是同一张时段表里的另一项, 同一操作的每次花费才能跨天比; Worker 请求是最外层的入口, 没有分母
export const CF_SERIES_PER: Record<string, { den: string; per: string; denUnit: string }> = {
  doRowsRead: { den: "doRequests", per: "行/次请求", denUnit: "次 DO 请求" },
  doRowsWritten: { den: "doRequests", per: "行/次请求", denUnit: "次 DO 请求" },
  doDuration: { den: "doRequests", per: "GB-s/次请求", denUnit: "次 DO 请求" },
  doRequests: { den: "workerRequests", per: "次/次请求", denUnit: "次 Worker 请求" },
  d1RowsRead: { den: "d1Queries", per: "行/次查询", denUnit: "次 D1 查询" },
  d1RowsWritten: { den: "d1Queries", per: "行/次查询", denUnit: "次 D1 查询" },
  d1Queries: { den: "workerRequests", per: "次/次请求", denUnit: "次 Worker 请求" },
};

/**
 * 时段序列的结论行 (#1736 重做, #2041 收尾): 只摆今天已收完的桶, 归一成 "每次 <分母操作>" 的量, 分子 / 分母同屏;
 * 每天的调度量不同, 不和昨天同时段比, 也不下好坏 (同一入口按改动点前后比要有可靠的部署时刻, 现在没有);
 * 没有分母的 (Worker 请求, 分母查不到) 只写总量; 有红线的再写超红线 (按满载摊到每桶) 的桶数, 是对固定红线的事实。还没收完一桶时不给。
 */
export function cfSeriesQuant(s: Pick<CfSeries, "key" | "label" | "unit" | "kind" | "points" | "red">, f: { bucketMs: number; count: number; elapsed: number }, den?: Pick<CfSeries, "points">): QuantLine[] {
  if (s.kind !== "sum" || !s.points) return [];
  const n = f.elapsed - 1;
  if (n < 1) return [];
  const span = `${pad2(0)}–${pad2(Math.round((n * f.bucketMs) / QUANT_HOUR_MS))} 时`;
  const per = CF_SERIES_PER[s.key];
  const out: QuantLine[] = [];
  if (per && den?.points) {
    out.push(quantLine({ key: `${s.key}.per`, label: `${s.label} ${span}`, kind: "per", better: "down", numUnit: s.unit, perUnit: per.per, denUnit: per.denUnit, cur: { num: sumTo(s.points, n), den: sumTo(den.points, n) } }, CF_NOT_YESTERDAY));
  } else {
    const why = per ? `查不到${per.denUnit.replace(/^次/, "")}当分母, 不归一` : "是最外层入口, 没有分母";
    out.push({ key: `${s.key}.span`, text: `${s.label} ${span} ${quantNum(sumTo(s.points, n))} ${s.unit} (${why}); ${CF_NOT_YESTERDAY}`, verdict: "none" });
  }
  if (!s.red) return out;
  const cap = s.red / f.count;
  const over = s.points.slice(0, n).filter((v) => v > cap).length;
  out.push({ key: `${s.key}.red`, text: `超红线 (每${f.bucketMs >= QUANT_HOUR_MS ? "小时" : "桶"} ${quantNum(cap)} ${s.unit}) 的时段 ${over} / ${n} 个`, verdict: "none" });
  return out;
}
