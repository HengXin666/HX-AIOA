import type { FieldType } from "./plugin-v2";

// 慢慢买比价看板的协议 (公开的只有看板与登录界面要用的部分): 每个账号在自己的插件数据里配监控项,
// 服务端插件 (在主人私有源, 构建时编入, #207) 按账号采集, 每跑完一项回写结果与进度
export const MMB_PLUGIN = "hengxin666.mmb";
export const MMB_WATCH = "watch";
export const MMB_SNAP = "snap";
export const MMB_RUN = "run";
export const MMB_ACCT = "acct";
// run 与 acct 都是每账号一行, 用同一个行 id
export const MMB_RUN_ID = "now";
// 本账号的慢慢买登录: 发验证码 { phone }, 用验证码登录 { code }; 设备资料导入 { profile } (只写不读, 加密存服务端)
export const PATH_MMB_LOGIN_SEND = "/api/v1/mmb/login/send";
export const PATH_MMB_LOGIN_VERIFY = "/api/v1/mmb/login/verify";
export const PATH_MMB_PROFILE = "/api/v1/mmb/profile";
// 设置项 (settings 扩展点): 每项多久查一次 (小时)
export const MMB_EVERY = `${MMB_PLUGIN}.every`;
export const MMB_EVERY_HOURS = [3, 4, 5, 6, 12, 24] as const;
export const MMB_EVERY_DEFAULT = 3;
export const MAX_MMB_WATCH = 100;
export const MAX_MMB_OFFERS = 5;
export const MAX_MMB_HIST = 240;
export const MAX_MMB_TEXT = 80;
export const MMB_CATS = ["phone", "ssd", "ram", "hdd", "gpu", "cpu", "other"] as const;
export type MmbCat = (typeof MMB_CATS)[number];
export const MMB_RUN_STATES = ["idle", "running", "error"] as const;
export type MmbRunState = (typeof MMB_RUN_STATES)[number];
export const MMB_SNAP_STATES = ["ok", "no_match", "error"] as const;
export type MmbSnapState = (typeof MMB_SNAP_STATES)[number];
// ok 正常; need_profile 缺设备资料; need_login 要重新登录; code_sent 验证码已发; paused 被限流, until 后自动恢复; budget 今日额度用完
export const MMB_ACCT_STATES = ["ok", "need_profile", "need_login", "code_sent", "paused", "budget"] as const;
export type MmbAcctState = (typeof MMB_ACCT_STATES)[number];

/** 一个监控项: 关键词 + 筛选; must / not 是标题里必须有 / 不能有的词, target 到价提醒。 */
export type MmbWatch = {
  title: string;
  kw: string;
  cat?: MmbCat;
  min?: number;
  max?: number;
  must?: string[];
  not?: string[];
  target?: number;
  on: boolean;
  created?: number;
};

/** 一条报价: 价格, 商城, 店铺, 标题, 跳转链接。 */
export type MmbOffer = { p: number; mall: string; shop?: string; title: string; url?: string; img?: string };

/** 监控项的最新结果, 服务端维护 prev (上一次最低), low (我们见过的最低) 与走势 hist ([时刻, 最低价])。 */
export type MmbSnap = {
  state: MmbSnapState;
  at: number;
  best?: MmbOffer;
  offers: MmbOffer[];
  prev?: number;
  low?: number;
  lowAt?: number;
  hist: [number, number][];
  err?: string;
};

/** 本账号这一轮采集的全局进度: 第 i 项 / 共 n 项, 当前在跑哪一项, 下一项预计何时查, 每项间隔 every 小时。 */
export type MmbRun = { state: MmbRunState; i: number; n: number; cur?: string; started: number; at: number; next?: number; every?: number; err?: string };

/** 本账号的慢慢买登录与额度: phone 是打码后的手机号, until 是暂停到何时, used / cap 是今天已用 / 每天上限的查询次数。 */
export type MmbAcct = { state: MmbAcctState; at: number; phone?: string; until?: number; err?: string; used: number; cap: number };

const STR: FieldType = "string";
const NUM: FieldType = "number";
const ARR: FieldType = "array";
const OBJ: FieldType = "object";
const BOOL: FieldType = "boolean";
export const MMB_WATCH_FIELDS: Record<string, FieldType> = { title: STR, kw: STR, cat: STR, min: NUM, max: NUM, must: ARR, not: ARR, target: NUM, on: BOOL, created: NUM };
export const MMB_SNAP_FIELDS: Record<string, FieldType> = { state: STR, at: NUM, best: OBJ, offers: ARR, prev: NUM, low: NUM, lowAt: NUM, hist: ARR, err: STR };
export const MMB_RUN_FIELDS: Record<string, FieldType> = { state: STR, i: NUM, n: NUM, cur: STR, started: NUM, at: NUM, next: NUM, every: NUM, err: STR };
export const MMB_ACCT_FIELDS: Record<string, FieldType> = { state: STR, at: NUM, phone: STR, until: NUM, err: STR, used: NUM, cap: NUM };

const text = (v: unknown, max = MAX_MMB_TEXT) => typeof v === "string" && v.trim().length > 0 && v.length <= max;
const words = (v: unknown) => v === undefined || (Array.isArray(v) && v.length <= 10 && v.every((x) => text(x, 20)));
const price = (v: unknown) => v === undefined || (typeof v === "number" && Number.isFinite(v) && v >= 0);

/** 监控项校验, 返回错误文案或 null。 */
export function checkMmbWatch(body: unknown): string | null {
  const b = body as Partial<MmbWatch> | null;
  if (!b || typeof b !== "object") return "监控项必须是对象";
  if (!text(b.title)) return `名称必填, 最长 ${MAX_MMB_TEXT} 字`;
  if (!text(b.kw)) return `搜索词必填, 最长 ${MAX_MMB_TEXT} 字`;
  if (b.cat !== undefined && !MMB_CATS.includes(b.cat)) return "分类不对";
  if (!price(b.min) || !price(b.max) || !price(b.target)) return "价格要是非负数";
  if (b.min !== undefined && b.max !== undefined && b.min > b.max) return "最低价不能高于最高价";
  if (!words(b.must) || !words(b.not)) return "关键词最多 10 个, 每个最长 20 字";
  if (typeof b.on !== "boolean") return "on 要是布尔";
  return null;
}
