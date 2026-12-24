import { METRO_SENSE_CALL, METRO_VIEW, type MetroFix, type MetroPhase, type SenseFence } from "@hx-aioa/protocol";
import { CODE_BAD_REQUEST } from "../constants";
import { ApiFail } from "../http";
import { pushPData } from "../plugins/notify";
import type { PluginContext } from "../plugins/sdk/types";
import { localClock, providerOf, type ArrivalProvider } from "./arrivals";
import { AUTO_WINDOW_MS, BACK_AFTER_MIN, DAY_MS, END_FRESH_MS, FIX_FRESH_MS, MAX_WALK_MIN, METRO_COLL, OPTIONS, PENDING_MAX_MS, SENSE_R_M, SEC, MAX_ROUTES, MIN_MS, NOTICE_GAP_MS, NOTICE_KEY, PROVIDER_TIMETABLE, SETTING_PROVIDER, TIMER_SCHED, TIMER_TICK, TRIP_MAX_MS, WORKDAYS, METRO_SHARE_LIVE, METRO_SHARE_TRIP } from "./constants";
import { gcjToWgs } from "./coord";
import { initial, step, whichSide } from "./locate";
import { shenzhen, type Network, type Station } from "./network";
import { boarded, plans, type Planned } from "./router";
import type { CommuteRoute, MetroStore } from "./store";
import { WAITING, boardAt, byTime, leaveAt, liveOf, nextTick, observe, render, spots, type Trip } from "./trips";

const bad = (text: string) => new ApiFail(400, CODE_BAD_REQUEST, text);
const HM = /^([01]?\d|2[0-3]):([0-5]\d)$/;
const SEP = "|";
export type Side = "a" | "b";

/** 下一次 "当地 HH:MM, 在 days 里的某天" 的时刻; 一周内没有返回 null。 */
export function nextAt(at: string, days: string, now: number): number | null {
  const m = HM.exec(at);
  if (!m) return null;
  const min = Number(m[1]) * 60 + Number(m[2]);
  const { day0, dow } = localClock(now);
  for (let i = 0; i <= 7; i++) {
    const t = day0 + i * DAY_MS + min * MIN_MS;
    const d = ((dow - 1 + i) % 7) + 1;
    if (t > now && days.includes(String(d))) return t;
  }
  return null;
}

const walkMin = (v: unknown): number => {
  const n = Math.round(Number(String(v ?? "").trim() || 0));
  if (!Number.isFinite(n) || n < 0 || n > MAX_WALK_MIN) throw bad(`步行时间填 0 到 ${MAX_WALK_MIN} 分钟`);
  return n;
};

/** 几班里第一班作为行程的计划 (沿途车站与时刻跟它), 其余作为备选。 */
const pick = (ps: Planned[]): Pick<Trip, "plan" | "path" | "times" | "alts"> => ({ plan: ps[0]!.plan, path: ps[0]!.path, times: ps[0]!.times, alts: ps.slice(1).map((p) => p.plan) });

/** 地铁通勤: 常用路线, 行程 (开始, 位置上报, 定时推进, 结束), 用同一条消息持续更新。 */
export class MetroService {
  readonly net: Network = shenzhen();
  // 最近位置先放内存, 一分钟最多落库一次
  private readonly fixes = new Map<string, MetroFix>();

  constructor(
    private readonly ctx: PluginContext,
    readonly store: MetroStore,
  ) {}

  /** 行程或路线变了: 推 pdata_sync, 开着的插件页与总览卡片 (refresh.data) 重取, 不定时拉; 单测没给 core 时跳过。 */
  private changed(u: string): void {
    const core = this.ctx.core?.();
    if (!core) return;
    const at = Date.now();
    pushPData(core, u, this.ctx.id, METRO_COLL, at);
    // 共享了实时行程的成员 (#1192) 也推一次, 他们开着的页面跟着重取; 推送不轮询
    for (const m of this.ctx.members?.(u, METRO_SHARE_TRIP, METRO_SHARE_LIVE) ?? []) if (m.state === "active") pushPData(core, m.uid, this.ctx.id, METRO_COLL, at);
  }

  /** 别人共享给我的实时行程 (#1192): 所有者显示名与他现在的行程 (没有为 null)。 */
  sharedTrips(u: string): { owner: string; name: string; trip: Trip | null }[] {
    const core = this.ctx.core?.();
    return (this.ctx.shared?.(u, METRO_SHARE_TRIP) ?? []).filter((s) => s.rid === METRO_SHARE_LIVE).map((s) => {
      const p = core?.users.get(s.owner);
      return { owner: s.owner, name: p ? p.display || p.name : s.owner, trip: this.trip(s.owner) };
    });
  }

  provider(u: string): ArrivalProvider {
    return providerOf(String(this.ctx.settings(u)[SETTING_PROVIDER] ?? PROVIDER_TIMETABLE), this.net);
  }

  station(name: string): Station {
    const s = this.net.station(name);
    if (s) return s;
    const hint = this.net.suggest(name);
    throw bad(`没有 "${name}" 这个站${hint.length ? `, 是不是: ${hint.join(", ")}` : ""}`);
  }

  async plan(u: string, from: string, to: string, at: number): Promise<Planned> {
    return (await this.options(u, from, to, at, 1))[0]!;
  }

  /** 接下来能坐的几班 (含换乘与到终点时刻); at 是最早能到站台的时刻。 */
  async options(u: string, from: string, to: string, at: number, n = OPTIONS): Promise<Planned[]> {
    const a = this.station(from);
    const b = this.station(to);
    if (a.i === b.i) throw bad("起点和终点是同一站");
    const ps = await plans(this.net, this.provider(u), a, b, at, n);
    if (!ps.length) throw bad("这个时段没有车了 (末班已过或还没首班)");
    return ps;
  }

  async addRoute(u: string, raw: Record<string, unknown>, now = Date.now()): Promise<CommuteRoute> {
    const text = (k: string) => String(raw[k] ?? "").trim();
    const [a, b, at, days] = [text("a"), text("b"), text("at"), text("days") || WORKDAYS];
    if (this.store.routes(u).length >= MAX_ROUTES) throw bad(`常用路线最多 ${MAX_ROUTES} 条`);
    this.station(a);
    this.station(b);
    if (at && !HM.test(at)) throw bad("提醒时间写成 07:50 这样");
    if (!/^[1-7]{1,7}$/.test(days)) throw bad("哪几天写数字, 1 是周一, 如 12345");
    const r: CommuteRoute = { id: `r${now.toString(36)}`, name: text("name") || `${a} → ${b}`, a, b, at, days, on: Boolean(at), wa: walkMin(raw.wa), wb: walkMin(raw.wb) };
    this.store.putRoute(u, r);
    this.changed(u);
    await this.reschedule(u, r, now);
    await this.syncSense(u);
    return r;
  }

  /** 改步行时间 (从出发地走到 A 站 / B 站几分钟), 不动定时。 */
  editWalk(u: string, id: string, raw: Record<string, unknown>): CommuteRoute {
    const r = this.store.route(u, id);
    if (!r) throw bad("路线不存在");
    const next = { ...r, wa: walkMin(raw.wa ?? r.wa), wb: walkMin(raw.wb ?? r.wb) };
    this.store.putRoute(u, next);
    this.changed(u);
    return next;
  }

  async toggleRoute(u: string, id: string, now = Date.now()): Promise<void> {
    const r = this.store.route(u, id);
    if (!r) throw bad("路线不存在");
    if (!r.at) throw bad("这条路线没设出发时间");
    const next = { ...r, on: !r.on };
    this.store.putRoute(u, next);
    this.changed(u);
    await this.reschedule(u, next, now);
    await this.syncSense(u);
  }

  async removeRoute(u: string, id: string): Promise<void> {
    this.store.dropRoute(u, id);
    this.changed(u);
    await this.ctx.timers.clear(`${TIMER_SCHED}${u}${SEP}${id}`);
    await this.syncSense(u);
  }

  /**
   * 手机感知 (#223): 常用路线的起终点站各一个围栏 (定位缺的站跳过), 进出时手机读一次定位与气压调 sense 上报;
   * 没有路线就撤掉。用户没允许或手机没给权限时手机端自己不注册, 这里照常写。
   */
  async syncSense(u: string): Promise<void> {
    const fences = new Map<string, SenseFence>();
    for (const r of this.store.routes(u)) {
      for (const name of [r.a, r.b]) {
        const s = this.net.station(name);
        if (!s || s.lat === null || s.lon === null) continue;
        // 手机围栏按 GPS 原始坐标比, 线网是 GCJ-02
        const [lat, lon] = gcjToWgs(s.lat, s.lon);
        fences.set(s.id, { id: s.id, lat, lon, r: SENSE_R_M });
      }
    }
    const spec = fences.size ? { fences: [...fences.values()], pressure: true, view: METRO_VIEW, call: METRO_SENSE_CALL } : null;
    await this.ctx.sense(u, spec).catch((e) => console.error("地铁: 位置感知设置失败:", e));
  }

  /** 命令与桌面快捷方式: 定时出发前后一个半小时内的那条优先, 否则第一条常用路线; 在哪头由最近位置判断。 */
  async startAuto(u: string, now = Date.now()): Promise<Trip> {
    const routes = this.store.routes(u);
    if (!routes.length) throw bad("还没有常用路线, 先在插件页添加");
    const near = (r: CommuteRoute) => {
      const at = r.at ? nextAt(r.at, r.days, now - AUTO_WINDOW_MS) : null;
      return at === null ? Number.POSITIVE_INFINITY : Math.abs(at - now);
    };
    const best = [...routes].sort((x, y) => near(x) - near(y))[0]!;
    return this.start(u, { route: (near(best) <= AUTO_WINDOW_MS ? best : routes[0]!).id }, now);
  }

  async reschedule(u: string, r: CommuteRoute, now = Date.now()): Promise<void> {
    const name = `${TIMER_SCHED}${u}${SEP}${r.id}`;
    const at = r.on ? nextAt(r.at, r.days, now) : null;
    if (at === null) await this.ctx.timers.clear(name);
    else await this.ctx.timers.set(name, at);
  }

  private lastFix(u: string): MetroFix | null {
    return this.fixes.get(u) ?? this.store.fix(u);
  }

  /**
   * 常用路线这次从哪头出发 (上下班同一条路线来回用): 依次看
   * 1) 十五分钟内的定位离哪头近; 2) 上一趟停在哪头 (十四小时内); 3) 十四小时内较旧的定位;
   * 4) 设了定时的, 定时过后四小时起算回程 (早上去, 晚上回); 都判断不了从 A 出发。
   */
  sideOf(u: string, r: CommuteRoute, now: number): Side {
    const [a, b] = [this.station(r.a), this.station(r.b)];
    const f = this.lastFix(u);
    const age = f ? now - (f.ts ?? 0) : Infinity;
    const near = age <= FIX_FRESH_MS ? whichSide(f!, a, b) : null;
    if (near) return near;
    const end = this.store.lastEnd(u);
    if (end && now - end.at <= END_FRESH_MS) {
      if (end.station === b.name) return "b";
      if (end.station === a.name) return "a";
    }
    const old = age <= END_FRESH_MS ? whichSide(f!, a, b) : null;
    if (old) return old;
    const m = HM.exec(r.at);
    if (!m) return "a";
    const nowMin = localClock(now).min;
    return nowMin >= Number(m[1]) * 60 + Number(m[2]) + BACK_AFTER_MIN ? "b" : "a";
  }

  /**
   * 开始一趟: 给常用路线时 dir 指定方向 ("ab" 去 B, "ba" 回 A), 不给就按 sideOf 判断在哪头; 已有行程就换成新的。
   * 先进入出发前 (pending): 从现在加走到站的时间起, 列接下来能坐的几班与几点出门, 不假设人已经在站台。
   */
  async start(u: string, o: { route?: string; from?: string; to?: string; dir?: string; why?: Trip["why"] }, now = Date.now()): Promise<Trip> {
    let [from, to] = [o.from ?? "", o.to ?? ""];
    let walk = 0;
    if (o.route) {
      const r = this.store.route(u, o.route);
      if (!r) throw bad("路线不存在");
      const side = o.dir === "ab" ? "a" : o.dir === "ba" ? "b" : this.sideOf(u, r, now);
      [from, to, walk] = side === "a" ? [r.a, r.b, r.wa] : [r.b, r.a, r.wb];
    }
    if (!from || !to) throw bad("要给常用路线, 或起点和终点");
    const walkMs = walk * MIN_MS;
    const ps = await this.options(u, from, to, now + walkMs);
    await this.stop(u);
    const trip: Trip = { id: now.toString(36), ...(o.route ? { route: o.route } : {}), why: o.why ?? "manual", started: now, ...pick(ps), ...(walkMs ? { walk: walkMs } : {}), loc: initial(now), shift: 0, noticeAt: 0, text: "" };
    await this.push(u, trip, now, true);
    return trip;
  }

  /** 出发前或等车时重排接下来的几班: at 是最早能到站台的时刻。 */
  private async refresh(u: string, t: Trip, at: number): Promise<void> {
    const ps = await this.options(u, t.plan.from, t.plan.to, at).catch(() => null);
    if (ps) Object.assign(t, pick(ps), { shift: 0 });
  }

  /** 通知或页面上点了 "已上车": 按现在上车重排全程, 进入车上。 */
  async board(u: string, now = Date.now()): Promise<Trip | null> {
    const t = this.store.trip(u);
    if (!t || !WAITING.includes(t.loc.phase)) return t;
    const p = await boarded(this.net, this.provider(u), this.station(t.plan.from), this.station(t.plan.to), now);
    if (p) Object.assign(t, { plan: p.plan, path: p.path, times: p.times, shift: 0 });
    delete t.alts;
    t.loc = { ...t.loc, phase: "riding", since: now, idx: 0 };
    await this.push(u, t, now, true);
    return t;
  }

  /** 结束行程; 没到就结束的把常驻通知改成 "已结束" (不响), 否则它会一直挂着。 */
  async stop(u: string, notice = true, now = Date.now()): Promise<void> {
    const t = this.store.trip(u);
    this.store.putTrip(u, null);
    if (t) this.changed(u);
    await this.ctx.timers.clear(`${TIMER_TICK}${u}`);
    // 上了车才算去了那头: 下一趟据此判断从哪头出发
    if (t && !WAITING.includes(t.loc.phase)) this.store.putLastEnd(u, { station: t.plan.to, at: now });
    if (!t || !notice || t.loc.phase === "arrived") return;
    const text = `${t.plan.from} → ${t.plan.to} 已结束`;
    await this.ctx.notify(u, { title: "行程已结束", text, key: `${NOTICE_KEY}:${t.id}`, live: { ongoing: false, silent: true } });
  }

  trip(u: string): Trip | null {
    return this.store.trip(u);
  }

  /** 一次位置上报: 记下最近位置, 有行程就推进判断, 阶段变了或校正明显时更新消息。 */
  async report(u: string, f: MetroFix, now = Date.now()): Promise<{ phase: MetroPhase | null; eta: number | null }> {
    const fix = { ...f, ts: f.ts ?? now };
    const prev = this.fixes.get(u);
    this.fixes.set(u, fix);
    if (!prev || now - (prev.ts ?? 0) >= MIN_MS) this.store.putFix(u, fix);
    const t = this.store.trip(u);
    if (!t) return { phase: null, eta: null };
    const before = t.loc;
    t.loc = step(t.loc, fix, { path: spots(this.net, t), waitSec: Math.max(0, (t.plan.legs[0]!.board - t.started) / SEC) }, now);
    if (t.loc.idx > before.idx) observe(t, t.loc.idx, now);
    // 刚到起点站: 按现在重排接下来的几班 (出发前排的是按步行时间估的)
    if (before.phase === "pending" && (t.loc.phase === "near_origin" || t.loc.phase === "in_station")) await this.refresh(u, t, now);
    if (!WAITING.includes(t.loc.phase)) delete t.alts;
    await this.push(u, t, now, t.loc.phase !== before.phase, t.loc !== before);
    return { phase: t.loc.phase, eta: t.plan.arrive + t.shift };
  }

  /** 定时推进: 没有位置上报也按时刻走到 "上车", "快到", "到了"。 */
  async tick(u: string, now = Date.now()): Promise<void> {
    const t = this.store.trip(u);
    if (!t) return;
    if (now - t.started > TRIP_MAX_MS) return this.stop(u, true, now);
    if (t.loc.phase === "pending") return this.tickPending(u, t, now);
    const phase = byTime(t, now);
    const changed = phase !== t.loc.phase;
    if (changed) t.loc = { ...t.loc, phase, since: now };
    if (!WAITING.includes(t.loc.phase)) delete t.alts;
    // 在站里等: 这班已开走还没上车的迹象, 时刻表推进会当作上车; 这里不另外滚动
    // 闹钟只在阶段, 换乘, 到站时刻响: 每次都落库并排下一次, 界面经 pdata_sync 跟上 (#1189)
    await this.push(u, t, now, changed, true);
  }

  /**
   * 出发前: 到出门时刻响一次 "该出门了"; 第一班开走了 (人没进站也没点已上车) 就往后滚一班, 静默更新;
   * 挂太久 (PENDING_MAX_MS) 就结束, 免得常驻通知一直在。
   */
  private async tickPending(u: string, t: Trip, now: number): Promise<void> {
    if (now - t.started > PENDING_MAX_MS) return this.stop(u, true, now);
    if (now >= boardAt(t)) {
      await this.refresh(u, t, now + (t.walk ?? 0));
      return this.push(u, t, now, false, true);
    }
    const leave = leaveAt(t);
    const ring = leave !== null && now >= leave && t.rung !== boardAt(t);
    if (ring) t.rung = boardAt(t);
    await this.push(u, t, now, ring, true);
  }

  async onTimer(name: string, now = Date.now()): Promise<void> {
    if (name.startsWith(TIMER_TICK)) return this.tick(name.slice(TIMER_TICK.length), now);
    if (!name.startsWith(TIMER_SCHED)) return;
    const [u, id] = name.slice(TIMER_SCHED.length).split(SEP);
    const r = u && id ? this.store.route(u, id) : null;
    if (!u || !r || !r.on) return;
    await this.reschedule(u, r, now);
    // 定时是 "这时候提醒我": 在家看接下来几班与几点出门, 方向按 sideOf
    if (!this.store.trip(u)) await this.start(u, { route: r.id, why: "schedule" }, now).catch((e) => console.error("地铁定时行程开始失败:", e));
  }

  // 更新同一条消息 (key 不变); 文字没变不发, 非强制时一分钟最多一次且不响; 到达后结束行程; 状态没变不写库
  private async push(u: string, t: Trip, now: number, force: boolean, dirty = true): Promise<void> {
    const r = render(this.net, t, now);
    const due = force || (r.text !== t.text && now - t.noticeAt >= NOTICE_GAP_MS);
    if (due) {
      const live = { ...liveOf(t, now), silent: !force };
      const stop = { call: "stop", label: "结束行程", view: METRO_VIEW, style: "danger" as const };
      const board = { call: "board", label: "已上车", view: METRO_VIEW, style: "primary" as const };
      const actions = !live.ongoing ? [] : WAITING.includes(t.loc.phase) ? [board, stop] : [stop];
      await this.ctx.notify(u, { title: r.title, text: r.text, key: `${NOTICE_KEY}:${t.id}`, open: { to: "plugin", plugin: this.ctx.id }, live, actions });
      t.text = r.text;
      t.noticeAt = now;
    }
    if (t.loc.phase === "arrived") return this.stop(u, false, now);
    if (!due && !dirty) return;
    this.store.putTrip(u, t);
    this.changed(u);
    const at = nextTick(t, now);
    if (at === null) await this.ctx.timers.clear(`${TIMER_TICK}${u}`);
    else await this.ctx.timers.set(`${TIMER_TICK}${u}`, at);
  }
}
