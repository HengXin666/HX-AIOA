import type { FileStore } from "./files/store";
import type { GrantPoints } from "./ctx/grant-points";
import {
  evCursor,
  defaultPriority,
  type DeliveryChannel,
  type Envelope,
  type EventInput,
  type RouteInfo,
  type Rule,
  type SourceInfo,
  type SourceRef,
} from "@hx-aioa/protocol";
import { typeInfo } from "./adapters";
import { randomId } from "./auth";
import { stableId, touchedOf } from "./store-pending";
import type { Config } from "./config";
import {
  FALLBACK_DELAY_MS,
  HISTORY_MAX_LIMIT,
  KEY_PUSH_TOKEN,
  KV_AGG_PREFIX,
  PUSH_TITLE,
  RECENT_SCAN,
  SRC_SYSTEM,
  TIMER_AGG_PREFIX,
} from "./constants";
import type { Core } from "./core";
import type { Env } from "./env";
import { aop } from "./aop/run";
import { botTextMentions, wantsTextMentions } from "./bot-mentions";
import { groupContext, titleOf } from "./group";
import type { MetricRouter } from "./metrics";
import { hasFallback, messageNote, sendFallback, type PushNote } from "./notify";
import { PUSH_CHANNELS, aggregateWindowSec, decide, type RuleSets } from "./rules/engine";
import { inWindow } from "./rules/window";
import type { SenderStore } from "./senders";
import type { Sockets } from "./sockets";
import { EventStore, groupOf } from "./store";
import type { EvStore } from "./store-ev";
import type { Timers } from "./timers";
import type { WebPush } from "./webpush/service";

/** 服务端插件的扩展点 (#176): 改写消息, 改路由, 入库通知, 替换推送通道; 不设时就是原来的流程。 */
export type PipelineExt = {
  before(ev: Envelope): Envelope | null;
  route(ev: Envelope): RouteInfo | undefined;
  saved(ev: Envelope): void;
  transport(job: { title: string; body: string; count: number; urgent: boolean; seq: number }): Promise<boolean | null>;
  hasTransport(): boolean;
};

type Bucket = { count: number; title: string; rule?: string; subject?: string; channels: DeliveryChannel[] };
type Origin = { source: SourceRef; sourceInfo?: SourceInfo | null; cid?: string; by?: string };
// durable (#1350): 进行中的卡这一步也要落库 (原地 UPDATE 1 行); 只给没有源头可重建又加了内容的一步, 默认只发实时帧
// settle (#1463): 回合卡落定这一步原地写 (seq 不变, 记 rev), 库里已不是进行中 (撤回, 清群, 已落定) 就丢弃, 不退回 put
// fill (#1567 议题卡开张): 刚落库的这条补上字段与去重键, 原地写不换 seq (省一删一插); 群, 议题, cid 变了照常 put; 去重键没变不再写那一列 (#1910, 省一个索引行)
// fresh (#22166 回合存储的插件实现落定): 库里没有这条 (同 id, 同去重键都没有) 时只 INSERT, 不发 DELETE; 有上一版照常 put。id 是插件给的消息 id (临时卡与落定那条同 id)
export type IngestOpt = { durable?: boolean; settle?: boolean; fill?: boolean; fresh?: boolean; id?: string };

const FALLBACK: DeliveryChannel[] = ["mipush", "wxpusher", "webpush"];

/** 消息离线推送的任务 (母号兜底与子号 #532 共用): 标题固定, 正文取最后一条。 */
function jobOf(last: Envelope, count: number, urgent: boolean, channels: DeliveryChannel[]): Omit<PushJob, "uid"> {
  return { seq: last.seq, count, title: PUSH_TITLE, body: titleOf(last), urgent, channels };
}
const VENDOR: DeliveryChannel[] = ["mipush", "wxpusher"];
type PushJob = GrantPoints["push.deliver"]["in"];
// 原地写只换正文与去重键: 索引列 (群, 议题, cid, 墓碑) 都没变才行
const sameRow = (a: Envelope, b: Envelope) => a.id === b.id && groupOf(a) === groupOf(b) && a.topic === b.topic && a.cid === b.cid && !a.deleted && !b.deleted;
const ringing = (r: RouteInfo | undefined) => r !== undefined && (r.action === "alert" || r.action === "push");

// 事件处理层: 补全信封 -> 去重覆盖 -> 根因与同类 -> 规则 -> 入库 -> 分发
export class Pipeline {
  constructor(
    private readonly env: Env,
    private readonly storage: DurableObjectStorage,
    private readonly store: EvStore,
    private readonly config: Config,
    private readonly metrics: MetricRouter,
    private readonly sockets: Sockets,
    private readonly timers: Timers,
    private readonly files?: FileStore,
    readonly senders?: SenderStore,
  ) {}

  // Hub 建好后挂上; 测试里不挂就没有 Web Push
  webpush?: WebPush;
  ext?: PipelineExt;
  // 切点运行时要的 Core (#1168): 插件宿主接上时挂, 单测里不挂就只跑 core:
  core?: () => Core;
  // 群名与旧 id 换成群 id, 不认得的名字自动建群 (#201); Hub 挂上, 测试里不挂就按原样
  channelOf?: (name: string) => string;
  // 落库后的同步钩子 (外接令牌的 @ 判定, #266)
  onSaved?: (ev: Envelope) => void;
  // 推送判定 (#259, 提醒设置与 notifyOf); Hub 挂上, 测试里不挂就照路由推
  notifies?: (ev: Envelope) => Promise<boolean>;
  // 子号离线推送 (#532): 这条该推给哪些子号 (有 Web 订阅, 群成员, 按各自提醒设置); Hub 挂上, 测试里不挂就只推母号
  recipients?: (ev: Envelope) => string[];
  // 每个子号推过的最高 seq: 落定原地写 (seq 不变) 再投递一次时不重推; 只在内存
  private memberSeq = new Map<string, number>();
  private fallbackOn(): boolean {
    return hasFallback(this.env) || Boolean(this.webpush?.ready()) || Boolean(this.ext?.hasTransport());
  }

  // 外部写入: EventInput + 来源 -> 信封
  async fromInput(input: EventInput, origin: Origin, fixed?: RouteInfo, opt: IngestOpt = {}): Promise<Envelope> {
    const info = origin.sourceInfo;
    const draft = {
      id: opt.id ?? "",
      seq: 0,
      ts: input.ts ?? Date.now(),
      kind: input.kind,
      source: origin.source,
      priority: input.priority ?? info?.priority ?? defaultPriority(input.kind, input.data),
      data: input.data,
    } as Envelope;
    const subject = input.subject ?? info?.subject;
    const channel = input.channel ?? info?.channel;
    if (subject) draft.subject = subject;
    if (channel) draft.channel = channel;
    for (const k of ["dedupeKey", "groupKey", "actions", "ttl", "reply", "fwd", "mentions", "hop", "topic"] as const) if (input[k] !== undefined) Object.assign(draft, { [k]: input[k] });
    if (input.resolved) draft.resolved = true;
    if (origin.cid) draft.cid = origin.cid;
    if (origin.by) draft.by = origin.by;
    return this.ingest(draft, info ?? null, fixed, opt);
  }

  async ingest(draft: Envelope, sourceInfo: SourceInfo | null, fixed?: RouteInfo, opt: IngestOpt = {}): Promise<Envelope> {
    const now = Date.now();
    if (draft.kind === "metric") {
      if (draft.subject) this.metrics.ingest(draft.subject, draft.data, draft.ts);
      return draft;
    }
    const dk = EventStore.dedupeOf(draft);
    const previous = draft.id ? await this.store.get(draft.id) : dk ? await this.store.byDedupe(dk) : null;
    // 系统发送者与 Agent 来源自动登记, 主人改过名的按别名发 (#128 #121)
    // 回合卡等带去重键的卡 id 由去重键定 (#1631): 只在内存的开张卡回收后再开张或首段落库, 还是客户端手里那张
    const named: Envelope = { ...draft, id: draft.id || previous?.id || (dk && isCard(draft) ? stableId(dk) : randomId("e_")) };
    const grp = groupOf(named);
    const to = grp && this.channelOf?.(grp);
    if (to && to !== grp) named.channel = to;
    // 机器人正文里手写的 @名字 认成真 @ (#1781, 切点 message.mention.text); 单测没挂 core 时原样
    const c = this.core?.();
    const said = c && wantsTextMentions(named) ? await botTextMentions(c, named) : named;
    const seen: Envelope = this.senders?.see(said, now, sourceInfo?.type === "agent") ?? said;
    // 切点 message.beforeSave (#1168): core 是旧扩展点 message.beforeSend 的插件 pipeline (改清单声明的字段), 结果 null 表示丢弃 (不入库, 不推送)
    const ev = this.sync("message.beforeSave", { ev: seen, ...(seen.by ? { uid: seen.by } : {}), ...(groupOf(seen) ? { channel: groupOf(seen)! } : {}) }, (x) => ({ ev: this.ext ? this.ext.before(x.ev) : x.ev })).ev;
    if (!ev) return { ...seen, route: { action: "drop", channels: [], reason: "插件丢弃" } };
    if (ev.kind === "event" && ev.data.status === "resolved") ev.resolved = true;
    if (ev.ttl) ev.expires = ev.ts + ev.ttl * 1000;
    const gc = groupContext(ev, await this.store.latest(RECENT_SCAN), now);
    if (gc.groupRoot) ev.root = gc.groupRoot.id;
    else if (ev.groupKey) ev.root = previous?.root ?? ev.id;
    const sets = await this.ruleSets(ev, sourceInfo);
    ev.route = fixed ?? (await this.decideRoute(ev, sets, gc, previous, now));
    const live = await this.store.hold(ev, previous);
    await this.files?.track(previous, live ?? ev);
    if (!live && opt.settle) return this.relayTouch(previous, await this.settle(ev, sets));
    // 动态开张还没正文的回合卡只在内存 (#1631): 不写 ev, 照常推帧与跑落库钩子; 插件回合存储 (fresh) 不走这里
    const pend = !live && !previous && !opt.durable && !opt.fresh ? await this.store.pendOpen(ev) : null;
    if (pend) return this.publish(pend, sets);
    if (!live || opt.durable) return this.relayTouch(previous, await this.commit(ev, sets, now, !!live, opt.fill && previous && sameRow(previous, ev) ? previous : null, !!opt.fresh && !previous));
    // 进度只发实时帧 (#1043 #1350): 不写库, 不排闹钟, 不进插件与外接令牌的落库钩子, 不排兜底推送; 只有开张与落定落库
    if (live.route?.channels.includes("ws")) this.sockets.deliverEv(live);
    return this.relayTouch(previous, live);
  }

  // 读副本 (#1794): 读时盖上的内存版, 原地写, 落定 (流按游标去重不再推这一条) 或换新 seq (旧号没了) 让外接读到的变了, 推 room+seq 作废装着它的页; 出站帧, 不读行
  private relayTouch(previous: Envelope | null, saved: Envelope): Envelope {
    const hit = saved.seq > 0 ? touchedOf(previous, saved) : null;
    if (hit) this.sockets.onTouched?.(groupOf(hit)!, hit);
    return saved;
  }

  // 切点 push.decide (#1168): core 是规则引擎加旧扩展点 push.route 的插件 pipeline; 固定路由 (fixed) 不走这里
  private async decideRoute(ev: Envelope, sets: RuleSets, gc: ReturnType<typeof groupContext>, previous: Envelope | null, now: number): Promise<RouteInfo> {
    const settings = await this.config.settings();
    const ctx = { now, tz: await this.config.tz(), ...gc, ...(previous ? { previous } : {}), ...(settings.quiet ? { quiet: settings.quiet } : {}) };
    const owner = this.core?.()?.users.ownerId() ?? "";
    return this.sync("push.decide", { ev, uid: owner, ...(groupOf(ev) ? { channel: groupOf(ev)! } : {}), kind: ev.source.type ?? ev.kind }, (x) => {
      x.ev.route = decide(x.ev, sets, ctx);
      return this.ext?.route(x.ev) ?? x.ev.route;
    });
  }

  /** 只算一条不落库的事件该怎么推 (#1594 邮件存插件后端, 推送挂在聚合卡上): 同 ingest 的规则与切点 push.decide; extra 是调用方记着的近期同类 (不在 ev 里)。 */
  async routeOf(ev: Envelope, sourceInfo: SourceInfo | null, extra: Envelope[] = []): Promise<RouteInfo> {
    const now = Date.now();
    const gc = groupContext(ev, [...(await this.store.latest(RECENT_SCAN)), ...extra], now);
    return this.decideRoute(ev, await this.ruleSets(ev, sourceInfo), gc, null, now);
  }

  private async commit(ev: Envelope, sets: RuleSets, now: number, durable = false, fill: Envelope | null = null, fresh = false): Promise<Envelope> {
    // 要持久的进行中一步原地改正文 (#1342 #1350), 不删不插; fill 原地补字段; 其余 (新消息, 落定) 照常 put 换新 seq; fresh 库里没有上一版, 只插
    const at = fill ? ({ ...ev, seq: fill.seq, ts: fill.ts } as Envelope) : null;
    const saved = (at && await this.store.rewrite(at, EventStore.dedupeOf(fill!) !== EventStore.dedupeOf(at)) ? at : null) ?? (durable ? await this.store.rewriteGoing(ev) : null) ?? await this.store.put(ev, now, fresh);
    return this.publish(saved, sets);
  }

  // 落库 (或开张卡入内存) 之后: 插件 saved, 落库钩子, 投递
  private async publish(saved: Envelope, sets: RuleSets): Promise<Envelope> {
    this.ext?.saved(saved);
    this.onSaved?.(saved);
    await this.deliver(saved, sets);
    return saved;
  }

  // 落定原地写 (#1463): 只有写库方式变, 之后的插件 saved, 落库钩子, 投递 (ws 帧与兜底推送判定) 同 commit
  private async settle(ev: Envelope, sets: RuleSets): Promise<Envelope> {
    const saved = await this.store.settleInPlace(ev);
    // 没落库 (seq 仍是 0), 不投递不进钩子
    if (!saved) return ev;
    return this.publish(saved, sets);
  }

  async ruleSets(ev: Envelope, info: SourceInfo | null): Promise<RuleSets> {
    const user = await this.config.rules();
    if (info?.rules?.length) return { user, source: info.rules };
    const t = typeInfo(info?.type ?? ev.source.type ?? "");
    const source: Rule[] = (t?.rules ?? []).map((r, i) => ({ ...r, id: `type:${t?.type}:${i}`, enabled: r.enabled !== false }));
    return { user, source };
  }

  private async deliver(ev: Envelope, sets: RuleSets): Promise<void> {
    const route = ev.route;
    if (!route || route.action === "drop") return;
    if (route.channels.includes("ws")) this.sockets.deliverEv(ev);
    // 要离线推送: 子号 (#532) 立刻发各自的 Web Push, 母号排兜底
    const fallback = ringing(route) && route.channels.some((c) => FALLBACK.includes(c));
    if (fallback) this.pushMembers(ev);
    // 兜底推送与聚合都发到主人的设备: 主人看不到的群 (#200 账号自己的通知群, 别人之间的单聊) 不走
    if (this.sockets.ownerHides(groupOf(ev))) return;
    if (fallback && (await this.notified(ev))) await this.armFallback(evCursor(ev));
    if (route.action === "aggregate") await this.bucket(ev, sets);
  }

  private async notified(ev: Envelope): Promise<boolean> {
    return this.notifies ? this.notifies(ev) : true;
  }

  // 兜底推送全在内存 (省 KV 写与 DO 闹钟): ack, 待推的最高 seq, 已了结 (ack 过或推过) 的最高 seq; 冷实例 doneMem 为空, 首次排时从这条前一条算起, 不扫旧历史
  private ackedMem = 0;
  private pendingMem = 0;
  private doneMem: number | undefined;
  private fallbackTimer: ReturnType<typeof setTimeout> | undefined;
  private lastPushAt = 0;

  async onAck(seq: number): Promise<void> {
    this.ackedMem = Math.max(this.ackedMem, seq);
    this.doneMem = Math.max(this.doneMem ?? 0, seq);
  }

  private async armFallback(seq: number): Promise<void> {
    if (!this.fallbackOn()) return;
    if (this.doneMem === undefined) this.doneMem = seq - 1;
    this.pendingMem = Math.max(this.pendingMem, seq);
    if (this.fallbackTimer) return;
    // 安卓连着: 等 1.5 秒 ack; 没连着: 不等, 但离上次推不到 1.5 秒的合并到窗口末尾一次推
    const now = Date.now();
    const wait = (this.sockets.androidOnline() ? now : this.lastPushAt) + FALLBACK_DELAY_MS - now;
    if (wait <= 0) return this.runFallback();
    this.fallbackTimer = setTimeout(() => void this.runFallback().catch((e) => console.error("兜底推送失败:", e)), wait);
  }

  // 安卓 1.5 秒内没有 ack (或没连着) 才走厂商推送, 多条合并成一次
  async runFallback(): Promise<void> {
    if (this.fallbackTimer) clearTimeout(this.fallbackTimer);
    this.fallbackTimer = undefined;
    const from = this.doneMem ?? 0;
    const to = this.pendingMem;
    if (to <= from) return;
    // 先记了结再 await, 并发进来的不会重推同一段
    this.doneMem = to;
    this.lastPushAt = Date.now();
    const missed: Envelope[] = [];
    for (const e of await this.store.since(from, HISTORY_MAX_LIMIT)) if (evCursor(e) <= to && ringing(e.route) && !this.sockets.ownerHides(groupOf(e)) && (await this.notified(e))) missed.push(e);
    const last = missed[missed.length - 1];
    if (!last) return;
    const channels = new Set(missed.flatMap((e) => e.route?.channels ?? []));
    const urgent = missed.some((e) => e.route?.action === "alert");
    await this.push(jobOf(last, missed.length, urgent, [...channels]), (x) => messageNote(last, x));
  }

  // 子号离线推送 (#532): 子号没有安卓 ack 与厂商通道, 只有 Web Push; 不等 ack 立刻发 (页面开着的设备由 WebPush 跳过), 同群旧通知按 Topic 被新的替换; 不阻塞入库
  private pushMembers(ev: Envelope): void {
    if (ev.seq <= 0 || !this.recipients) return;
    for (const uid of this.recipients(ev)) {
      if (ev.seq <= (this.memberSeq.get(uid) ?? 0)) continue;
      this.memberSeq.set(uid, ev.seq);
      const job = { uid, ...jobOf(ev, 1, ev.route?.action === "alert", ev.route?.channels ?? []) };
      void this.push(job, (x) => messageNote(ev, x)).catch((e: unknown) => console.error("子号离线推送失败:", uid, e));
    }
  }

  /**
   * 所有离线推送的唯一出口 (#1194): 消息兜底与 Agent GUI 审批都经切点 push.deliver; core 先给被选为 core.push.transport 的插件,
   * 送到了就不再走厂商通道 (浏览器的 Web Push 照发), 再按 notify.ts 的渠道注册表发内置通道。
   */
  async push(job: Omit<PushJob, "uid"> & { uid?: string }, note: (x: PushJob) => PushNote): Promise<{ via: string[] }> {
    const c = this.core?.();
    const owner = c?.users.ownerId() ?? "";
    const deliver = async (x: PushJob): Promise<{ via: string[] }> => {
      const left = new Set(x.channels);
      // 厂商通道与推送插件 (core.push.transport) 都是母号的: 子号 (#532) 只走 Web Push, 发到他自己的订阅
      const mine = x.uid === owner;
      const viaPlugin = mine && (await this.ext?.transport({ title: x.title, body: x.body, count: x.count, urgent: x.urgent, seq: x.seq }));
      if (viaPlugin || !mine) for (const v of VENDOR) left.delete(v);
      // 只有要发厂商通道时才读设备 token 与设置 (Agent GUI 审批只发 Web Push)
      const vendor = VENDOR.some((v) => left.has(v));
      const ctx = { env: this.env, web: this.webpush, ...(x.uid ? { uid: x.uid } : {}), ...(vendor ? { pushToken: await this.storage.get<string>(KEY_PUSH_TOKEN), wxUid: (await this.config.settings()).wxpusherUid } : {}) };
      await sendFallback(ctx, left, note(x));
      return { via: [...(viaPlugin ? ["plugin"] : []), ...left] };
    };
    const full: PushJob = { ...job, uid: job.uid ?? owner };
    return c ? aop.run(c, "push.deliver", full, deliver) : deliver(full);
  }

  /** 同步切点 (入库前, 推送判定): Hub 挂上 core 后经 aop.runSync, 单测里没挂就直接跑 core:。 */
  private sync<P extends "message.beforeSave" | "push.decide">(point: P, input: GrantPoints[P]["in"], inner: (x: GrantPoints[P]["in"]) => GrantPoints[P]["out"]): GrantPoints[P]["out"] {
    const c = this.core?.();
    return c ? aop.runSync(c, point, input, inner) : inner(input);
  }

  private aggKey(ev: Envelope): string {
    return `${ev.route?.rule ?? ""}|${ev.source.id}|${ev.subject ?? ""}`;
  }

  private async bucket(ev: Envelope, sets: RuleSets): Promise<void> {
    const key = this.aggKey(ev);
    const kv = KV_AGG_PREFIX + key;
    const cur = await this.storage.get<Bucket>(kv);
    if (cur) {
      cur.count += 1;
      await this.storage.put(kv, cur);
      return;
    }
    const rule = [...sets.user, ...sets.source].find((r) => r.id === ev.route?.rule);
    const b: Bucket = { count: 1, title: titleOf(ev), channels: rule?.channels?.length ? rule.channels : [...PUSH_CHANNELS] };
    if (ev.route?.rule) b.rule = ev.route.rule;
    if (ev.subject) b.subject = ev.subject;
    await this.storage.put(kv, b);
    await this.timers.set(TIMER_AGG_PREFIX + key, Date.now() + aggregateWindowSec(sets, ev.route?.rule) * 1000);
  }

  // 聚合窗口结束: 推一条 "N 条 xxx", 原始事件都已入库可追溯
  async flushBucket(key: string): Promise<void> {
    const kv = KV_AGG_PREFIX + key;
    const b = await this.storage.get<Bucket>(kv);
    await this.storage.delete(kv);
    if (!b) return;
    const settings = await this.config.settings();
    const quiet = settings.quiet && inWindow(settings.quiet, Date.now(), await this.config.tz());
    const route: RouteInfo = { action: quiet ? "silent" : "push", channels: quiet ? ["ws"] : b.channels, merged: b.count, reason: "聚合窗口结束" };
    if (b.rule) route.rule = b.rule;
    const draft = {
      id: "",
      seq: 0,
      ts: Date.now(),
      kind: "event",
      source: { id: SRC_SYSTEM, name: "聚合", icon: "inbox" },
      priority: "happening",
      data: { title: b.count > 1 ? `${b.count} 条: ${b.title}` : b.title, severity: "normal" },
    } as Envelope;
    if (b.subject) draft.subject = b.subject;
    await this.ingest(draft, null, route);
  }
}

const isCard = (ev: Envelope): boolean => ev.kind === "event" && !!(ev.data as { card?: unknown }).card;
