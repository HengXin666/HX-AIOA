import type { FieldType } from "./plugin-v2";

// 慢慢买比价监控: 每个账号在自己的插件数据里配监控项, 外部采集器按账号取清单, 每跑完一项回写结果与进度
export const MMB_PLUGIN = "hengxin666.mmb";
export const MMB_WATCH = "watch";
export const MMB_SNAP = "snap";
export const MMB_RUN = "run";
export const MMB_RUN_ID = "now";
export const PATH_MMB_JOBS = "/api/v1/mmb/jobs";
export const PATH_MMB_REPORT = "/api/v1/mmb/report";
// 主人一次性导入自己的清单 (已有同 id 的跳过)
export const PATH_MMB_SEED = "/api/v1/mmb/seed";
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

/** 本账号这一轮采集的全局进度: 第 i 项 / 共 n 项, 当前在跑哪一项, 下一轮预计何时开始。 */
export type MmbRun = { state: MmbRunState; i: number; n: number; cur?: string; started: number; at: number; next?: number; err?: string };

/** 采集器回写: 某账号的进度, 以及刚跑完的一项 (只带本次报价, 历史由服务端累积)。 */
export type MmbReport = { uid: string; run?: MmbRun; item?: { id: string; state: MmbSnapState; offers: MmbOffer[]; err?: string } };

export type MmbJob = { uid: string; id: string; watch: MmbWatch };

const STR: FieldType = "string";
const NUM: FieldType = "number";
const ARR: FieldType = "array";
const OBJ: FieldType = "object";
const BOOL: FieldType = "boolean";
export const MMB_WATCH_FIELDS: Record<string, FieldType> = { title: STR, kw: STR, cat: STR, min: NUM, max: NUM, must: ARR, not: ARR, target: NUM, on: BOOL, created: NUM };
export const MMB_SNAP_FIELDS: Record<string, FieldType> = { state: STR, at: NUM, best: OBJ, offers: ARR, prev: NUM, low: NUM, lowAt: NUM, hist: ARR, err: STR };
export const MMB_RUN_FIELDS: Record<string, FieldType> = { state: STR, i: NUM, n: NUM, cur: STR, started: NUM, at: NUM, next: NUM, err: STR };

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

function checkOffer(o: unknown): boolean {
  const x = o as Partial<MmbOffer> | null;
  return !!x && price(x.p) && typeof x.p === "number" && text(x.mall, 40) && text(x.title, 200) && (x.url === undefined || /^https?:\/\//.test(x.url));
}

/** 采集器回写校验, 返回错误文案或 null。 */
export function checkMmbReport(body: unknown): string | null {
  const b = body as Partial<MmbReport> | null;
  if (!b || typeof b.uid !== "string" || !b.uid) return "缺 uid";
  if (b.run) {
    const r = b.run;
    if (!MMB_RUN_STATES.includes(r.state) || !Number.isInteger(r.i) || !Number.isInteger(r.n) || r.i < 0 || r.n < 0 || r.i > r.n) return "run 不对";
  }
  if (b.item) {
    const it = b.item;
    if (typeof it.id !== "string" || !it.id || !MMB_SNAP_STATES.includes(it.state)) return "item 不对";
    if (!Array.isArray(it.offers) || it.offers.length > MAX_MMB_OFFERS || !it.offers.every(checkOffer)) return `offers 最多 ${MAX_MMB_OFFERS} 条且字段要对`;
  }
  if (!b.run && !b.item) return "run 与 item 至少一个";
  return null;
}
