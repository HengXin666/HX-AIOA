// 切点契约登记表的一段 (#1640): 群消息存储 store.ev.*, core: 是 DO SQLite 的 EventStore (server/src/store.ts), 门面 server/src/store-ev.ts; 由 aop.ts 合并成 AOP_POINTS
// 换后端 (VPS) = 在这些切点上挂 replace 切面; 帧格式与 ev_rev 不变, 补拉断档 (floor / head) 与丢段 (lost) 要和读写由同一后端成组回答
import { ctx, scalar, type AopFieldDef } from "./aop-def";

const ISSUE = "#1640";
type Fields = Record<string, AopFieldDef>;
// 存储没有主体账号 (部署级), 链退回 "任一账号启用"; 入参都是只读上下文, 结果整份替换
const point = <S extends boolean>(sync: S, input: Fields, output: Fields, core: string) => ({ run: "server" as const, sync, subject: "deploy" as const, input, output, core: `core:${core} (server/src/store.ts EventStore)`, issue: ISSUE });
const EV = { ev: scalar("Envelope | null") };
const EVS = { evs: scalar("Envelope[]") };
const N = { n: scalar("number") };
const SEQ = { seq: scalar("number | null") };

export const AOP_POINTS_STORE = {
  // 写: 入库 (同 id 删旧插新换新 seq), 进行中卡只记内存, 没正文的开张卡预留 seq 只在内存, 中间版原地落库, 回合卡原地落定 (rev), 原地改正文, 清群, 清墓碑 (推 floor)
  "store.ev.put": point(true, { ev: ctx("Envelope"), now: ctx("number"), fresh: ctx("boolean") }, { ev: scalar("Envelope") }, "ev-put"),
  "store.ev.hold": point(true, { ev: ctx("Envelope"), prev: ctx("Envelope | null") }, EV, "ev-hold"),
  "store.ev.pendOpen": point(true, { ev: ctx("Envelope") }, EV, "ev-pend-open"),
  "store.ev.rewriteGoing": point(true, { ev: ctx("Envelope") }, EV, "ev-rewrite-going"),
  "store.ev.settleInPlace": point(true, { ev: ctx("Envelope") }, EV, "ev-settle-in-place"),
  "store.ev.rewrite": point(true, { ev: ctx("Envelope"), dedupe: ctx("boolean") }, { ok: scalar("boolean") }, "ev-rewrite"),
  "store.ev.clearGroup": point(true, { key: ctx("string"), before: ctx("number") }, N, "ev-clear-group"),
  "store.ev.pruneTombstones": point(true, { cutoff: ctx("number") }, N, "ev-prune-tombstones"),
  // 读: 单条, 群窗口与游标增量, 议题页, 群页, 搜索扫段, 未读数, 补拉断档, 卡叠加补发, 去重查询, 全局增量, 尾巴
  "store.ev.lost": point(true, { id: ctx("string") }, { lost: scalar("boolean") }, "ev-lost"),
  "store.ev.get": point(true, { id: ctx("string") }, EV, "ev-get"),
  "store.ev.inChannel": point(true, { channel: ctx("string"), since: ctx("number"), limit: ctx("number"), groupOnly: ctx("boolean") }, EVS, "ev-in-channel"),
  "store.ev.inChannelSince": point(true, { channel: ctx("string"), cursor: ctx("number"), limit: ctx("number"), groupOnly: ctx("boolean") }, EVS, "ev-in-channel-since"),
  "store.ev.lastBy": point(true, { grp: ctx("string"), sourceId: ctx("string") }, SEQ, "ev-last-by"),
  "store.ev.lastBefore": point(true, { grp: ctx("string"), ts: ctx("number") }, SEQ, "ev-last-before"),
  "store.ev.topicBefore": point(true, { topic: ctx("number"), before: ctx("number"), limit: ctx("number") }, EVS, "ev-topic-before"),
  "store.ev.groupBefore": point(true, { key: ctx("string"), before: ctx("number"), limit: ctx("number"), groupOnly: ctx("boolean") }, EVS, "ev-group-before"),
  "store.ev.scanBefore": point(true, { key: ctx("string"), before: ctx("number"), limit: ctx("number") }, EVS, "ev-scan-before"),
  "store.ev.unreadBetween": point(true, { key: ctx("string"), after: ctx("number"), before: ctx("number"), me: ctx("string"), cap: ctx("number"), groupOnly: ctx("boolean") }, N, "ev-unread-between"),
  "store.ev.floor": point(true, {}, { seq: scalar("number") }, "ev-floor"),
  "store.ev.withCards": point(true, { evs: ctx("Envelope[]"), since: ctx("number"), grps: ctx("string[]?") }, EVS, "ev-with-cards"),
  "store.ev.bySeq": point(true, { seq: ctx("number") }, EV, "ev-by-seq"),
  "store.ev.bySeqs": point(true, { seqs: ctx("number[]") }, EVS, "ev-by-seqs"),
  "store.ev.byCid": point(true, { cid: ctx("string"), since: ctx("number") }, EVS, "ev-by-cid"),
  "store.ev.byDedupe": point(true, { key: ctx("string") }, EV, "ev-by-dedupe"),
  "store.ev.byDedupePrefix": point(true, { prefix: ctx("string") }, EVS, "ev-by-dedupe-prefix"),
  "store.ev.since": point(true, { seq: ctx("number"), limit: ctx("number"), kind: ctx("Kind?") }, EVS, "ev-since"),
  "store.ev.sinceIn": point(true, { grps: ctx("string[]"), seq: ctx("number"), limit: ctx("number") }, EVS, "ev-since-in"),
  "store.ev.recentIn": point(true, { grps: ctx("string[]"), n: ctx("number") }, EVS, "ev-recent-in"),
  "store.ev.before": point(true, { seq: ctx("number"), limit: ctx("number"), kind: ctx("Kind") }, EVS, "ev-before"),
  "store.ev.recent": point(true, { n: ctx("number") }, EVS, "ev-recent"),
  "store.ev.head": point(true, {}, { seq: scalar("number") }, "ev-head"),
  // 冷实例从边缘快照接尾巴 (异步): 最近 n 条, 外接令牌读前预热
  "store.ev.latest": point(false, { n: ctx("number") }, EVS, "ev-latest"),
  "store.ev.warmTail": point(false, { gap: ctx("number?") }, {}, "ev-warm-tail"),
};
