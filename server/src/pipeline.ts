import type { FileStore } from "./files/store";
import type { GrantPoints } from "./ctx/grant-points";
import {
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
import type { Config } from "./config";
import {
  CARD_PERSIST_MS,
  FALLBACK_DELAY_MS,
  HISTORY_MAX_LIMIT,
  KEY_ACKED_SEQ,
  KEY_PENDING_SEQ,
  KEY_PUSH_TOKEN,
  KV_AGG_PREFIX,
  PUSH_TITLE,
  RECENT_SCAN,
  SRC_SYSTEM,
  TIMER_AGG_PREFIX,
  TIMER_CARD_PREFIX,
  TIMER_FALLBACK,
} from "./constants";
import type { Core } from "./core";
import type { Env } from "./env";
import { aop } from "./aop/run";
import { groupContext, titleOf } from "./group";
import type { MetricRouter } from "./metrics";
import { hasFallback, messageNote, sendFallback, type PushNote } from "./notify";
import { PUSH_CHANNELS, aggregateWindowSec, decide, type RuleSets } from "./rules/engine";
import { inWindow } from "./rules/window";
import type { SenderStore } from "./senders";
import type { Sockets } from "./sockets";
import { EventStore, groupOf } from "./store";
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

const FALLBACK: DeliveryChannel[] = ["mipush", "wxpusher", "webpush"];
const VENDOR: DeliveryChannel[] = ["mipush", "wxpusher"];
type PushJob = GrantPoints["push.deliver"]["in"];
const ringing = (r: RouteInfo | undefined) => r !== undefined && (r.action === "alert" || r.action === "push");

// 事件处理层: 补全信封 -> 去重覆盖 -> 根因与同类 -> 规则 -> 入库 -> 分发
export class Pipeline {
  constructor(
    private readonly env: Env,
    private readonly storage: DurableObjectStorage,
    private readonly store: EventStore,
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
  // 进行中的卡停在内存里时, 到点补落一次库 (#1043); 测试里换掉。
  // 走 DO 共用闹钟 (#1166), 不用 setTimeout: 挂着的 setTimeout 让 Hub 60 秒内不能休眠, 闹钟不挡休眠;
  // 休眠后内存里的卡没了就不补 (库里是最多 60 秒前的一版, 落定时照常写最终版)
  later: (fn: () => unknown, ms: number, id: string) => void = (fn, ms, id) => {
    this.held.set(id, fn);
    // 全卡共用一个补落闹钟 (#1342): 每卡一个时定时表每卡每分钟写 2 行, 共用后一批只写 2 行; 已有更早的不推迟, 到点把攒着的一起补落
    this.timers?.set?.(TIMER_CARD_PREFIX + "all", Date.now() + ms, true)?.catch((e: unknown) => console.error("进度卡补落闹钟没排上:", e));
  };
  private flushing = new Set<string>();
  private readonly held = new Map<string, () => unknown>();

  /** 闹钟到点 (#1166): 补落内存里的最新版; all 是全卡共用闹钟 (#1342), 一起补落; 单 id 是部署前排下的旧闹钟。 */
  async flushHeld(id: string): Promise<void> {
    if (id !== "all") {
      const fn = this.held.get(id);
      this.held.delete(id);
      this.flushing.delete(id);
      await fn?.();
      return;
    }
    const fns = [...this.held.values()];
    this.held.clear();
    for (const fn of fns) await fn();
  }

  private fallbackOn(): boolean {
    return hasFallback(this.env) || Boolean(this.webpush?.ready()) || Boolean(this.ext?.hasTransport());
  }

  // 外部写入: EventInput + 来源 -> 信封
  async fromInput(input: EventInput, origin: Origin, fixed?: RouteInfo): Promise<Envelope> {
    const info = origin.sourceInfo;
    const draft = {
      id: "",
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
    return this.ingest(draft, info ?? null, fixed);
  }

  async ingest(draft: Envelope, sourceInfo: SourceInfo | null, fixed?: RouteInfo): Promise<Envelope> {
    const now = Date.now();
    if (draft.kind === "metric") {
      if (draft.subject) this.metrics.ingest(draft.subject, draft.data, draft.ts);
      return draft;
    }
    const dk = EventStore.dedupeOf(draft);
    const previous = draft.id ? this.store.get(draft.id) : dk ? this.store.byDedupe(dk) : null;
    // 系统发送者与 Agent 来源自动登记, 主人改过名的按别名发 (#128 #121)
    const named: Envelope = { ...draft, id: draft.id || previous?.id || randomId("e_") };
    const grp = groupOf(named);
    const to = grp && this.channelOf?.(grp);
    if (to && to !== grp) named.channel = to;
    const seen: Envelope = this.senders?.see(named, now, sourceInfo?.type === "agent") ?? named;
    // 切点 message.beforeSave (#1168): core 是旧扩展点 message.beforeSend 的插件 pipeline (改清单声明的字段), 结果 null 表示丢弃 (不入库, 不推送)
    const ev = this.sync("message.beforeSave", { ev: seen, ...(seen.by ? { uid: seen.by } : {}), ...(groupOf(seen) ? { channel: groupOf(seen)! } : {}) }, (x) => ({ ev: this.ext ? this.ext.before(x.ev) : x.ev })).ev;
    if (!ev) return { ...seen, route: { action: "drop", channels: [], reason: "插件丢弃" } };
    if (ev.kind === "event" && ev.data.status === "resolved") ev.resolved = true;
    if (ev.ttl) ev.expires = ev.ts + ev.ttl * 1000;
    const gc = groupContext(ev, this.store.recent(RECENT_SCAN), now);
    if (gc.groupRoot) ev.root = gc.groupRoot.id;
    else if (ev.groupKey) ev.root = previous?.root ?? ev.id;
    const sets = await this.ruleSets(ev, sourceInfo);
    if (fixed) ev.route = fixed;
    else {
      const settings = await this.config.settings();
      const ctx = { now, tz: await this.config.tz(), ...gc, ...(previous ? { previous } : {}), ...(settings.quiet ? { quiet: settings.quiet } : {}) };
      // 切点 push.decide (#1168): core 是规则引擎加旧扩展点 push.route 的插件 pipeline; 固定路由 (fixed) 改成 hint 在下一块
      const owner = this.core?.()?.users.ownerId() ?? "";
      ev.route = this.sync("push.decide", { ev, uid: owner, ...(groupOf(ev) ? { channel: groupOf(ev)! } : {}), kind: ev.source.type ?? ev.kind }, (x) => {
        x.ev.route = decide(x.ev, sets, ctx);
        return this.ext?.route(x.ev) ?? x.ev.route;
      });
    }
    const live = this.store.hold(ev, previous, now);
    await this.files?.track(previous, live ?? ev);
    if (!live) return this.commit(ev, sets, now, !!previous);
    // 进度只发实时帧 (#1043): 不写库, 不进插件与外接令牌的落库钩子, 不排兜底推送; 停住不动时 CARD_PERSIST_MS 后补落最新版
    if (live.route?.channels.includes("ws")) this.sockets.deliverEv(live);
    if (!this.flushing.has(live.id)) {
      this.flushing.add(live.id);
      this.later(
        () => {
          this.flushing.delete(live.id);
          const h = this.store.heldOf(live.id);
          return h ? this.commit(h, sets, Date.now(), true) : undefined;
        },
        CARD_PERSIST_MS,
        live.id,
      );
    }
    return live;
  }

  private async commit(ev: Envelope, sets: RuleSets, now: number, hadPrev = false): Promise<Envelope> {
    // 进行中的卡中间版原地改正文 (#1342), 不删不插; 其余 (新消息, 落定) 照常 put 换新 seq
    const saved = (hadPrev ? this.store.rewriteGoing(ev, now) : null) ?? this.store.put(ev, now);
    this.ext?.saved(saved);
    this.onSaved?.(saved);
    await this.deliver(saved, sets);
    return saved;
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
    // 兜底推送与聚合都发到主人的设备: 主人看不到的群 (#200 账号自己的通知群, 别人之间的单聊) 不走
    if (this.sockets.ownerHides(groupOf(ev))) return;
    if (ringing(route) && route.channels.some((c) => FALLBACK.includes(c)) && (await this.notified(ev))) await this.armFallback(ev.seq);
    if (route.action === "aggregate") await this.bucket(ev, sets);
  }

  private async notified(ev: Envelope): Promise<boolean> {
    return this.notifies ? this.notifies(ev) : true;
  }

  // 安卓的 ack 只记在内存; 只有等着兜底推送时才落盘, 平时每条消息不必多写一次
  private ackedMem = 0;
  private waiting = false;

  async onAck(seq: number): Promise<void> {
    this.ackedMem = Math.max(this.ackedMem, seq);
    if (this.waiting) await this.storage.put(KEY_ACKED_SEQ, this.ackedMem);
  }

  private async armFallback(seq: number): Promise<void> {
    if (!this.fallbackOn()) return;
    this.waiting = true;
    if (this.ackedMem) await this.storage.put(KEY_ACKED_SEQ, this.ackedMem);
    await this.storage.put(KEY_PENDING_SEQ, seq);
    await this.timers.set(TIMER_FALLBACK, Date.now() + FALLBACK_DELAY_MS, true);
  }

  // 安卓 1.5 秒内没有 ack 才走厂商推送, 多条合并成一次
  async runFallback(): Promise<void> {
    const pending = (await this.storage.get<number>(KEY_PENDING_SEQ)) ?? 0;
    const acked = Math.max(this.ackedMem, (await this.storage.get<number>(KEY_ACKED_SEQ)) ?? 0);
    this.waiting = false;
    await this.storage.delete(KEY_PENDING_SEQ);
    if (pending <= acked) return;
    const missed: Envelope[] = [];
    for (const e of this.store.since(acked, HISTORY_MAX_LIMIT)) if (ringing(e.route) && !this.sockets.ownerHides(groupOf(e)) && (await this.notified(e))) missed.push(e);
    const last = missed[missed.length - 1];
    if (!last) return;
    const channels = new Set(missed.flatMap((e) => e.route?.channels ?? []));
    const urgent = missed.some((e) => e.route?.action === "alert");
    await this.push({ seq: last.seq, count: missed.length, title: PUSH_TITLE, body: titleOf(last), urgent, channels: [...channels] }, (x) => messageNote(last, x));
  }

  /**
   * 所有离线推送的唯一出口 (#1194): 消息兜底与 Agent GUI 审批都经切点 push.deliver; core 先给被选为 core.push.transport 的插件,
   * 送到了就不再走厂商通道 (浏览器的 Web Push 照发), 再按 notify.ts 的渠道注册表发内置通道。
   */
  async push(job: Omit<PushJob, "uid">, note: (x: PushJob) => PushNote): Promise<{ via: string[] }> {
    const deliver = async (x: PushJob): Promise<{ via: string[] }> => {
      const left = new Set(x.channels);
      const viaPlugin = await this.ext?.transport({ title: x.title, body: x.body, count: x.count, urgent: x.urgent, seq: x.seq });
      if (viaPlugin) for (const c of VENDOR) left.delete(c);
      // 只有要发厂商通道时才读设备 token 与设置 (Agent GUI 审批只发 Web Push)
      const vendor = VENDOR.some((v) => left.has(v));
      const ctx = { env: this.env, web: this.webpush, ...(vendor ? { pushToken: await this.storage.get<string>(KEY_PUSH_TOKEN), wxUid: (await this.config.settings()).wxpusherUid } : {}) };
      await sendFallback(ctx, left, note(x));
      return { via: [...(viaPlugin ? ["plugin"] : []), ...left] };
    };
    const c = this.core?.();
    const full: PushJob = { uid: c?.users.ownerId() ?? "", ...job };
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
