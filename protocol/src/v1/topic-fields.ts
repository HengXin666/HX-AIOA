import type { Parsed } from "./event";
import type { CtxIdleWait } from "./idle-watch";
import type { Topic } from "./topic";
import { TASK_WRITER_KINDS, type TaskWriterKind } from "./todo-board";

// 议题卡的结构化字段 (#2423, LoLi-PR L2): 谁负责, 到哪一步, 怎么算做完, 做在哪, 哪句原话要的; 系统只读这些, 不再解析 "现在" 一栏
// state 与 status 并存: status 管生命周期 (open/done/dropped), state 管进行中的哪一步
export const TOPIC_STATES = ["doing", "wait_owner", "wait_external", "verify", "closed"] as const;
export type TopicState = (typeof TOPIC_STATES)[number];
export const TOPIC_STATE_TEXT: Record<TopicState, string> = { doing: "在做", wait_owner: "等主人", wait_external: "等外部", verify: "待验收", closed: "已结" };
// lease: 租约到期时刻 (0 是没设租约); at: 这次指派或续租的时刻, 续租按同样时长往后推; parent: 过期后交回给谁
export type TopicOwner = { id: string; name: string; lease: number; parent?: string; at?: number };
export const TOPIC_PASSES = ["yes", "no", "unknown"] as const;
export type TopicPasses = (typeof TOPIC_PASSES)[number];
export const TOPIC_PASSES_TEXT: Record<TopicPasses, string> = { yes: "通过", no: "未过", unknown: "未验" };
// via: 这条的结果来自哪个协作线程结论 (#2548): 线程 id, 那条 accept 的 seq, 写的人的显示名; by / at 是谁, 何时写的 passes
export type TopicAcceptVia = { thread: string; seq: number; name?: string };
export type TopicAcceptance = { id: string; text: string; passes: TopicPasses; by?: string; at?: number; evidence?: string; via?: TopicAcceptVia };
export const TOPIC_DELIVERY_KINDS = ["pr", "commit", "deploy", "test"] as const;
export type TopicDeliveryKind = (typeof TOPIC_DELIVERY_KINDS)[number];
export const TOPIC_DELIVERY_TEXT: Record<TopicDeliveryKind, string> = { pr: "PR", commit: "提交", deploy: "部署", test: "实测" };
// delivery.state 是来源写的原样字眼; 系统只认这两个: PR 合入, 实测没过
export const TOPIC_PR_MERGED = "merged";
export const TOPIC_TEST_FAILED = "failed";
export type TopicDelivery = { kind: TopicDeliveryKind; url?: string; ref: string; state: string; at: number };
export type TopicSource = { room: string; seq: number; quote: string; by: string };
export type TopicBudget = { turns?: number; tokens?: number; until?: number; used?: { turns: number; tokens: number } };
export type TopicTrack = { state?: TopicState; owner?: TopicOwner; acceptance?: TopicAcceptance[]; delivery?: TopicDelivery[]; source?: TopicSource[]; lastProgressAt?: number; budget?: TopicBudget };
// 改卡能写的结构化字段 (lastProgressAt 只由服务端按切点 topic.progress.mark 写); heartbeat: 负责人续租
export type TopicTrackPatch = { state?: TopicState; owner?: TopicOwner | null; acceptance?: TopicAcceptance[]; delivery?: TopicDelivery[]; source?: TopicSource[]; budget?: TopicBudget | null; heartbeat?: true };
export const TOPIC_TRACK_FIELDS = ["state", "owner", "acceptance", "delivery", "source", "budget"] as const;
export type TopicTrackField = (typeof TOPIC_TRACK_FIELDS)[number];
export type TopicTrackValue = TopicOwner | TopicBudget | TopicAcceptance[] | TopicDelivery[] | TopicSource[];

export const TOPIC_ACCEPT_MAX = 50;
export const TOPIC_DELIVERY_MAX = 100;
export const TOPIC_SOURCE_MAX = 100;
export const TOPIC_QUOTE_MAX = 200;
export const TOPIC_TRACK_ID_MAX = 200;
export const TOPIC_TRACK_TEXT_MAX = 2000;

// 谁在写: 沿用 L1 (#2422) task.done.guard 的 TaskWriterKind (agent / review / ci / server / owner), 只多一种 member (主人以外的人); 验收路径只有评审, CI, 服务端与主人
export type TopicWriter = TaskWriterKind | "member";
// 验收路径 = L1 TASK_WRITER_KINDS 去掉 agent (review / ci / server / owner), 与 task.done.guard 的 core:verify-only 同一口径
export const TOPIC_VERIFY_WRITERS: readonly TopicWriter[] = TASK_WRITER_KINDS.filter((k) => k !== "agent");

// 切点 (#2423, 登记在 aop-points-topic.ts; ui.topic.card.chain 两端同名)
export const POINT_TOPIC_CHAIN = "ui.topic.card.chain";

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown, max: number): v is string => typeof v === "string" && v.trim().length > 0 && v.length <= max;
const optStr = (v: unknown, max: number) => v === undefined || (typeof v === "string" && v.length <= max);
const time = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
const optTime = (v: unknown) => v === undefined || time(v);
const count = (v: unknown) => v === undefined || (typeof v === "number" && Number.isSafeInteger(v) && v >= 0);
const has = <T extends string>(list: readonly T[], v: unknown): v is T => (list as readonly unknown[]).includes(v);
const fail = <T>(error: string): Parsed<T> => ({ ok: false, error });
const URL_RE = /^https?:\/\/\S+$/;
const pick = <T extends object>(o: Record<string, unknown>, keys: readonly string[]): T => Object.fromEntries(keys.flatMap((k) => (o[k] === undefined ? [] : [[k, typeof o[k] === "string" ? (o[k] as string).trim() : o[k]]]))) as T;

function listOf<T>(v: unknown, max: number, name: string, one: (x: unknown) => T | string): Parsed<T[]> {
  if (!Array.isArray(v) || v.length > max) return fail(`${name} 须是最多 ${max} 项的列表`);
  const out: T[] = [];
  for (const x of v) {
    const r = one(x);
    if (typeof r === "string") return fail(`${name}: ${r}`);
    out.push(r);
  }
  return { ok: true, value: out };
}

function ownerOf(v: unknown): TopicOwner | string {
  if (!isObj(v) || !str(v.id, TOPIC_TRACK_ID_MAX) || !str(v.name, TOPIC_TRACK_ID_MAX)) return "负责人要有 id 与 name";
  if (!time(v.lease)) return "lease 须是到期时刻 (毫秒, 0 是没设租约)";
  if (!optStr(v.parent, TOPIC_TRACK_ID_MAX) || !optTime(v.at)) return "parent 或 at 不对";
  return pick<TopicOwner>(v, ["id", "name", "lease", "parent", "at"]);
}

function acceptOf(v: unknown): TopicAcceptance | string {
  if (!isObj(v) || !str(v.id, TOPIC_TRACK_ID_MAX) || !str(v.text, TOPIC_TRACK_TEXT_MAX)) return "每条要有 id 与 text";
  if (!has(TOPIC_PASSES, v.passes)) return "passes 只能是 yes / no / unknown";
  if (!optStr(v.by, TOPIC_TRACK_ID_MAX) || !optTime(v.at) || !optStr(v.evidence, TOPIC_TRACK_TEXT_MAX)) return "by, at 或 evidence 不对";
  if (v.via !== undefined && !viaOf(v.via)) return "via 要有 thread 与 seq (正整数), name 可选";
  const out = pick<TopicAcceptance>(v, ["id", "text", "passes", "by", "at", "evidence"]);
  return v.via === undefined ? out : { ...out, via: viaOf(v.via)! };
}

function viaOf(v: unknown): TopicAcceptVia | undefined {
  if (!isObj(v) || !str(v.thread, TOPIC_TRACK_ID_MAX) || !(typeof v.seq === "number" && Number.isSafeInteger(v.seq) && v.seq > 0) || !optStr(v.name, TOPIC_TRACK_ID_MAX)) return undefined;
  return pick<TopicAcceptVia>(v, ["thread", "seq", "name"]);
}

function deliverOf(v: unknown): TopicDelivery | string {
  if (!isObj(v) || !has(TOPIC_DELIVERY_KINDS, v.kind)) return "kind 只能是 pr / commit / deploy / test";
  if (!str(v.ref, TOPIC_TRACK_ID_MAX) || !str(v.state, TOPIC_TRACK_ID_MAX) || !time(v.at)) return "每项要有 ref, state 与 at";
  if (v.url !== undefined && !(typeof v.url === "string" && v.url.length <= TOPIC_TRACK_TEXT_MAX && URL_RE.test(v.url))) return "url 须是 http(s) 链接";
  return pick<TopicDelivery>(v, ["kind", "url", "ref", "state", "at"]);
}

function sourceOf(v: unknown): TopicSource | string {
  if (!isObj(v) || !str(v.room, TOPIC_TRACK_ID_MAX) || !(typeof v.seq === "number" && Number.isSafeInteger(v.seq) && v.seq > 0)) return "每句要有 room 与 seq";
  if (typeof v.quote !== "string" || v.quote.length > TOPIC_QUOTE_MAX || !optStr(v.by, TOPIC_TRACK_ID_MAX)) return `quote 最多 ${TOPIC_QUOTE_MAX} 字`;
  return { room: v.room.trim(), seq: v.seq, quote: v.quote.trim(), by: typeof v.by === "string" ? v.by.trim() : "" };
}

function budgetOf(v: unknown): TopicBudget | string {
  if (!isObj(v) || !count(v.turns) || !count(v.tokens) || !optTime(v.until)) return "budget 的 turns, tokens, until 须是非负整数";
  if (v.used !== undefined && !(isObj(v.used) && count(v.used.turns) && count(v.used.tokens))) return "budget.used 要有 turns 与 tokens";
  return pick<TopicBudget>(v, ["turns", "tokens", "until", "used"]);
}

const uniq = <T>(list: T[], key: (x: T) => string): T[] => [...new Map(list.map((x) => [key(x), x])).values()];

/** 改卡请求里的结构化字段 (parseTopicPatch 调): 给了才校验; owner / budget 给 null 是清掉。 */
export function parseTrackPatch(raw: Record<string, unknown>): Parsed<TopicTrackPatch> {
  const out: TopicTrackPatch = {};
  if (raw.state !== undefined) {
    if (!has(TOPIC_STATES, raw.state)) return fail(`state 只能是 ${TOPIC_STATES.join(" / ")}`);
    out.state = raw.state;
  }
  if (raw.owner !== undefined) {
    const o = raw.owner === null ? null : ownerOf(raw.owner);
    if (typeof o === "string") return fail(o);
    out.owner = o;
  }
  if (raw.budget !== undefined) {
    const b = raw.budget === null ? null : budgetOf(raw.budget);
    if (typeof b === "string") return fail(b);
    out.budget = b;
  }
  const lists = [
    ["acceptance", TOPIC_ACCEPT_MAX, acceptOf, (x: TopicAcceptance) => x.id],
    ["delivery", TOPIC_DELIVERY_MAX, deliverOf, (x: TopicDelivery) => `${x.kind}:${x.ref}`],
    ["source", TOPIC_SOURCE_MAX, sourceOf, (x: TopicSource) => `${x.room}#${x.seq}`],
  ] as const;
  for (const [k, max, one, key] of lists) {
    if (raw[k] === undefined) continue;
    const r = listOf(raw[k], max, k, one as (x: unknown) => object | string);
    if (!r.ok) return r;
    (out as Record<string, unknown>)[k] = uniq(r.value as never[], key as (x: never) => string);
  }
  if (raw.heartbeat !== undefined) {
    if (raw.heartbeat !== true) return fail("heartbeat 只能是 true");
    out.heartbeat = true;
  }
  return { ok: true, value: out };
}

/** 一条验收的来源一句 (两端同名: 安卓 TopicTrack.acceptSource; 时间由各端按自己的格式接在后面): 谁验的, 来自哪个协作线程结论。 */
export function acceptanceSource(a: Pick<TopicAcceptance, "by" | "via">): string {
  const who = a.via?.name || a.by;
  return [who && `验证: ${who}`, a.via && `来自协作 ${a.via.thread} 接受 #${a.via.seq}`].filter(Boolean).join(" · ");
}

/** 验收几条, 通过几条。 */
export const acceptanceCount = (list: readonly TopicAcceptance[] | undefined): { yes: number; total: number } => ({ yes: (list ?? []).filter((a) => a.passes === "yes").length, total: (list ?? []).length });

export type TopicVerdict = { allow: boolean; why?: string };

/** 切点 topic.acceptance.judge 的 core: 验收结果 (passes) 与它的来源 (via) 只认验收路径 (评审, CI, 服务端, 主人); 干活的 Agent 只能提 evidence。 */
export function acceptanceJudgeCore(x: { item: TopicAcceptance; before?: TopicAcceptance; writer: TopicWriter }): TopicVerdict {
  const was = x.before?.passes ?? "unknown";
  const sameVia = JSON.stringify(x.item.via ?? null) === JSON.stringify(x.before?.via ?? null);
  if ((x.item.passes === was && sameVia) || TOPIC_VERIFY_WRITERS.includes(x.writer)) return { allow: true };
  return { allow: false, why: `验收「${x.item.text}」的结果只能由验收路径写 (评审, CI, 服务端或主人), 你可以附 evidence` };
}

/** 切点 topic.state.transition 的 core: 进 closed 要全部验收通过, 且只有验收路径能进; 别的状态谁都能改。 */
export function stateTransitionCore(x: { from?: TopicState; to: TopicState; writer: TopicWriter; acceptance: readonly TopicAcceptance[] }): TopicVerdict {
  if (x.to !== "closed" || x.from === "closed") return { allow: true };
  const { yes, total } = acceptanceCount(x.acceptance);
  if (yes < total) return { allow: false, why: `验收 ${yes}/${total} 通过, 全部通过才能进已结` };
  if (!TOPIC_VERIFY_WRITERS.includes(x.writer)) return { allow: false, why: "已结只能由验收路径写 (评审, CI, 服务端或主人)" };
  return { allow: true };
}

const passesOf = (list: readonly TopicAcceptance[] | undefined) => JSON.stringify((list ?? []).map((a) => [a.id, a.passes]));

/** 切点 topic.progress.mark 的 core: 只有交付物, 验收结果, state 变了才算真进展 (更新 lastProgressAt); 发消息, 改 "现在" 不算。 */
export function progressMarkCore(before: TopicTrack, after: TopicTrack): boolean {
  return before.state !== after.state || passesOf(before.acceptance) !== passesOf(after.acceptance) || JSON.stringify(before.delivery ?? []) !== JSON.stringify(after.delivery ?? []);
}

/** 负责人续租: 按上次指派到期的时长往后推; 没设租约 (lease 0) 只记心跳时刻。 */
export function ownerRenew(o: TopicOwner, now: number): TopicOwner {
  const span = o.lease && o.at ? o.lease - o.at : 0;
  return { ...o, at: now, lease: span > 0 ? now + span : o.lease };
}

/** 切点 topic.owner.lease 的 core (影子模式): 租约到期就给 "本该交回" 的 parent; 报告 (L0 #2420) 前只记事件, 不改负责人。 */
export function leaseCheck(o: TopicOwner | undefined, now: number): { expired: boolean; over: number; to?: string } {
  if (!o || !o.lease || o.lease > now) return { expired: false, over: 0 };
  return { expired: true, over: now - o.lease, ...(o.parent ? { to: o.parent } : {}) };
}

/** 切点 topic.wait.of 的 core: 进行中议题按 state 判在等主人 (wait_owner 评审, wait_external 本人或外部动作); 不读 "现在" 一栏。 */
export function topicWaitCore(t: Pick<Topic, "status" | "state"> | null | undefined): CtxIdleWait | null {
  if (!t || t.status !== "open") return null;
  return t.state === "wait_owner" ? "review" : t.state === "wait_external" ? "external" : null;
}

// 证据链: 原话 → 验收 → 负责人 → 交付 → 实测; ok 为假是缺环 (两端标红), text 写缺什么
export const TOPIC_CHAIN_KEYS = ["source", "acceptance", "owner", "delivery", "test"] as const;
export type TopicChainKey = (typeof TOPIC_CHAIN_KEYS)[number];
export const TOPIC_CHAIN_LABEL: Record<TopicChainKey, string> = { source: "原话", acceptance: "验收", owner: "负责人", delivery: "交付", test: "实测" };
export type TopicChainLink = { key: TopicChainKey; label: string; ok: boolean; text: string };
const MINUTE = 60_000;

/** 切点 ui.topic.card.chain 的 core: 议题的证据链各环, 两端照它画 (安卓 TopicTrack.kt TopicTrack.chain 同名实现)。 */
export function topicChain(t: TopicTrack, now: number): TopicChainLink[] {
  const { yes, total } = acceptanceCount(t.acceptance);
  const src = t.source?.length ?? 0;
  const done = (t.delivery ?? []).filter((d) => d.kind !== "test");
  const tests = (t.delivery ?? []).filter((d) => d.kind === "test");
  const lease = leaseCheck(t.owner, now);
  const kinds = TOPIC_DELIVERY_KINDS.filter((k) => k !== "test").flatMap((k) => {
    const n = done.filter((d) => d.kind === k).length;
    return n ? [`${TOPIC_DELIVERY_TEXT[k]} ${n}`] : [];
  });
  const link = (key: TopicChainKey, ok: boolean, text: string): TopicChainLink => ({ key, label: TOPIC_CHAIN_LABEL[key], ok, text });
  return [
    link("source", src > 0, src ? `${src} 句原话` : "没挂原话"),
    link("acceptance", total > 0 && yes === total, total ? `验收 ${yes}/${total} 通过` : "没写验收"),
    link("owner", !!t.owner && !lease.expired, !t.owner ? "没有负责人" : lease.expired ? `负责人租约已过期 ${Math.max(1, Math.round(lease.over / MINUTE))} 分钟` : t.owner.name),
    link("delivery", done.length > 0, kinds.length ? kinds.join(" · ") : "无 PR"),
    link("test", tests.some((d) => d.state !== TOPIC_TEST_FAILED), tests.length ? `实测 ${tests.length}` : "未实测"),
  ];
}

/** 议题卡纯文本 (renderTopicCard) 里的结构化字段几行: 只写有的。 */
export function renderTrack(t: TopicTrack): string[] {
  const out: string[] = [];
  if (t.state) out.push(`状态: ${TOPIC_STATE_TEXT[t.state]} (${t.state})`);
  if (t.owner) out.push(`负责人: ${t.owner.name} (${t.owner.id})${t.owner.lease ? ` 租约到 ${new Date(t.owner.lease).toISOString()}` : ""}${t.owner.parent ? ` 过期交回 ${t.owner.parent}` : ""}`);
  for (const s of t.source ?? []) out.push(`原话 ${s.room}#${s.seq}: ${s.quote}`);
  for (const a of t.acceptance ?? []) out.push(`验收 [${TOPIC_PASSES_TEXT[a.passes]}] ${a.id}: ${a.text}${a.evidence ? ` 证据 ${a.evidence}` : ""}`);
  for (const d of t.delivery ?? []) out.push(`交付 ${TOPIC_DELIVERY_TEXT[d.kind]} ${d.ref} [${d.state}]${d.url ? ` ${d.url}` : ""}`);
  if (t.lastProgressAt) out.push(`最近真进展: ${new Date(t.lastProgressAt).toISOString()}`);
  return out;
}

export const TOPIC_TRACK_FIELD_TEXT: Record<TopicTrackField, string> = { state: "进行状态", owner: "负责人", acceptance: "验收", delivery: "交付", source: "原话", budget: "预算" };

/** 改卡记录里结构化字段的值写成一句话 (两端改卡记录共用; 空的调用方写 "无")。 */
export function trackValueText(f: TopicTrackField, v: TopicTrackValue | string): string {
  if (f === "state") return TOPIC_STATE_TEXT[v as TopicState] ?? String(v);
  if (f === "owner") return (v as TopicOwner).name;
  if (f === "acceptance") {
    const c = acceptanceCount(v as TopicAcceptance[]);
    return `${c.total} 条, ${c.yes} 条通过`;
  }
  if (f === "delivery") return (v as TopicDelivery[]).map((d) => `${TOPIC_DELIVERY_TEXT[d.kind]} ${d.ref} [${d.state}]`).join(", ");
  if (f === "source") return (v as TopicSource[]).map((s) => `#${s.seq}`).join(" ");
  const b = v as TopicBudget;
  return [b.turns !== undefined && `${b.turns} 轮`, b.tokens !== undefined && `${b.tokens} token`, b.until && new Date(b.until).toISOString()].filter(Boolean).join(", ");
}
