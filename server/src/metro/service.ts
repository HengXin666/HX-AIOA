import { METRO_SENSE_CALL, METRO_VIEW, type MetroFix, type MetroPhase, type SenseFence } from "@hx-aioa/protocol";
import { CODE_BAD_REQUEST } from "../constants";
import { ApiFail } from "../http";
import type { PluginContext } from "../plugins/sdk/types";
import { localClock, providerOf, type ArrivalProvider } from "./arrivals";
import { AUTO_WINDOW_MS, DAY_MS, FIX_FRESH_MS, SENSE_R_M, SEC, MAX_ROUTES, MIN_MS, NOTICE_GAP_MS, NOTICE_KEY, PROVIDER_TIMETABLE, SETTING_PROVIDER, TIMER_SCHED, TIMER_TICK, TRIP_MAX_MS, WORKDAYS } from "./constants";
import { gcjToWgs } from "./coord";
import { initial, step, whichSide } from "./locate";
import { shenzhen, type Network, type Station } from "./network";
import { plan, type Planned } from "./router";
import type { CommuteRoute, MetroStore } from "./store";
import { byTime, liveOf, nextTick, observe, render, spots, type Trip } from "./trips";

const bad = (text: string) => new ApiFail(400, CODE_BAD_REQUEST, text);
const HM = /^([01]?\d|2[0-3]):([0-5]\d)$/;
const SEP = "|";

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

/** 地铁通勤: 常用路线, 行程 (开始, 位置上报, 定时推进, 结束), 用同一条消息持续更新。 */
export class MetroService {
  readonly net: Network = shenzhen();
  // 最近位置先放内存, 一分钟最多落库一次
  private readonly fixes = new Map<string, MetroFix>();

  constructor(
    private readonly ctx: PluginContext,
    readonly store: MetroStore,
  ) {}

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
    const a = this.station(from);
    const b = this.station(to);
    if (a.i === b.i) throw bad("起点和终点是同一站");
    const p = await plan(this.net, this.provider(u), a, b, at);
    if (!p) throw bad("这个时段没有车了 (末班已过或还没首班)");
    return p;
  }

  async addRoute(u: string, raw: Record<string, unknown>, now = Date.now()): Promise<CommuteRoute> {
    const text = (k: string) => String(raw[k] ?? "").trim();
    const [a, b, at, days] = [text("a"), text("b"), text("at"), text("days") || WORKDAYS];
    if (this.store.routes(u).length >= MAX_ROUTES) throw bad(`常用路线最多 ${MAX_ROUTES} 条`);
    this.station(a);
    this.station(b);
    if (at && !HM.test(at)) throw bad("出发时间写成 07:50 这样");
    if (!/^[1-7]{1,7}$/.test(days)) throw bad("哪几天写数字, 1 是周一, 如 12345");
    const r: CommuteRoute = { id: `r${now.toString(36)}`, name: text("name") || `${a} → ${b}`, a, b, at, days, on: Boolean(at) };
    this.store.putRoute(u, r);
    await this.reschedule(u, r, now);
    await this.syncSense(u);
    return r;
  }

  async toggleRoute(u: string, id: string, now = Date.now()): Promise<void> {
    const r = this.store.route(u, id);
    if (!r) throw bad("路线不存在");
    if (!r.at) throw bad("这条路线没设出发时间");
    const next = { ...r, on: !r.on };
    this.store.putRoute(u, next);
    await this.reschedule(u, next, now);
    await this.syncSense(u);
  }

  async removeRoute(u: string, id: string): Promise<void> {
    this.store.dropRoute(u, id);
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

  /** 开始一趟: 给常用路线时按最近位置判断在哪头 (在 B 附近就反着走); 已有行程就换成新的。 */
  async start(u: string, o: { route?: string; from?: string; to?: string; why?: Trip["why"] }, now = Date.now()): Promise<Trip> {
    let [from, to] = [o.from ?? "", o.to ?? ""];
    if (o.route) {
      const r = this.store.route(u, o.route);
      if (!r) throw bad("路线不存在");
      [from, to] = [r.a, r.b];
      const f = this.lastFix(u);
      const fresh = f && now - (f.ts ?? 0) <= FIX_FRESH_MS ? f : undefined;
      if (whichSide(fresh, this.station(r.a), this.station(r.b)) === "b") [from, to] = [r.b, r.a];
    }
    if (!from || !to) throw bad("要给常用路线, 或起点和终点");
    const p = await this.plan(u, from, to, now);
    await this.stop(u);
    const trip: Trip = { id: now.toString(36), ...(o.route ? { route: o.route } : {}), why: o.why ?? "manual", started: now, plan: p.plan, path: p.path, times: p.times, loc: initial(now), shift: 0, noticeAt: 0, text: "" };
    await this.push(u, trip, now, true);
    return trip;
  }

  /** 结束行程; 没到就结束的把常驻通知改成 "已结束" (不响), 否则它会一直挂着。 */
  async stop(u: string, notice = true): Promise<void> {
    const t = this.store.trip(u);
    this.store.putTrip(u, null);
    await this.ctx.timers.clear(`${TIMER_TICK}${u}`);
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
    await this.push(u, t, now, t.loc.phase !== before.phase, t.loc !== before);
    return { phase: t.loc.phase, eta: t.plan.arrive + t.shift };
  }

  /** 定时推进: 没有位置上报也按时刻走到 "上车", "快到", "到了"。 */
  async tick(u: string, now = Date.now()): Promise<void> {
    const t = this.store.trip(u);
    if (!t) return;
    if (now - t.started > TRIP_MAX_MS) return this.stop(u);
    const phase = byTime(t, now);
    const changed = phase !== t.loc.phase;
    if (changed) t.loc = { ...t.loc, phase, since: now };
    await this.push(u, t, now, changed, changed);
  }

  async onTimer(name: string, now = Date.now()): Promise<void> {
    if (name.startsWith(TIMER_TICK)) return this.tick(name.slice(TIMER_TICK.length), now);
    if (!name.startsWith(TIMER_SCHED)) return;
    const [u, id] = name.slice(TIMER_SCHED.length).split(SEP);
    const r = u && id ? this.store.route(u, id) : null;
    if (!u || !r || !r.on) return;
    await this.reschedule(u, r, now);
    if (!this.store.trip(u)) await this.start(u, { route: r.id, why: "schedule" }, now).catch((e) => console.error("地铁定时行程开始失败:", e));
  }

  // 更新同一条消息 (key 不变); 文字没变不发, 非强制时一分钟最多一次且不响; 到达后结束行程; 状态没变不写库
  private async push(u: string, t: Trip, now: number, force: boolean, dirty = true): Promise<void> {
    const r = render(this.net, t, now);
    const due = force || (r.text !== t.text && now - t.noticeAt >= NOTICE_GAP_MS);
    if (due) {
      const live = { ...liveOf(t, now), silent: !force };
      const actions = live.ongoing ? [{ call: "stop", label: "结束行程", view: METRO_VIEW, style: "danger" as const }] : [];
      await this.ctx.notify(u, { title: r.title, text: r.text, key: `${NOTICE_KEY}:${t.id}`, open: { to: "plugin", plugin: this.ctx.id }, live, actions });
      t.text = r.text;
      t.noticeAt = now;
    }
    if (t.loc.phase === "arrived") return this.stop(u, false);
    if (!due && !dirty) return;
    this.store.putTrip(u, t);
    const at = nextTick(t, now);
    if (at === null) await this.ctx.timers.clear(`${TIMER_TICK}${u}`);
    else await this.ctx.timers.set(`${TIMER_TICK}${u}`, at);
  }
}
