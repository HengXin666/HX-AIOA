import { HXOA_ACTIVITY_MOUNT, HXOA_ACTIVITY_VIEW, HXOA_KIND_ADMIN, HXOA_PLUGIN, HXOA_PUSH_KEEPALIVE_S, staleMsOf } from "@hx-aioa/protocol";
import type { Core } from "../core";
import { watcher } from "../bus/hub-bus";
import type { Env } from "../env";
import manifest from "./manifest.json";
import { defineServerPlugin, type PluginContext } from "../plugins/sdk/types";
import { ACTIVITY_POLL, renderActivity } from "./activity-view";
import { HXOA_ROUTES } from "./api";
import { CardStore } from "./card-store";
import { CARD_ASPECTS, noteStepTitles } from "./cards";
import { DISPATCH_ASPECTS } from "./dispatch";
import { GRANT_ASPECTS } from "./grant-link";
import { KB_ASPECTS } from "./kb";
import { GRANT_WS_ROUTES, GrantWsStore, WS_GRANT_ASPECTS } from "./grant-ws";
import { LOGICAL_ASPECTS, backfillTemp, sweepExposed } from "./logical";
import { hxoaNet } from "./net";
import { gwReplay } from "../cloud-agent/gw-prefetch";
import { ForwardGate, OVERVIEW_ASPECTS } from "./overview-forward";
import { MIRROR_ASPECTS } from "./gh-mirror";
import { MappingStore } from "./mapping";
import { MAPPING_ROUTES } from "./mapping-api";
import { HxoaOrderStore, ORDER_MOVE, ORDER_ROUTES, actOrder } from "./order";
import { StatusCache } from "./mapping-status";
import { PUSH_ROUTES } from "./push-api";
import { STORE_ASPECTS, WATCH_ASPECTS, hxoaWsClosed } from "./push";
import { RUNS_ASPECTS } from "./run-store";
import { OverviewKeys, OVERVIEW_TOKEN_ROUTES } from "./overview-token";
import { PROVISION_ASPECTS } from "./provision";
import { REPO_ASPECTS, backfillRepos } from "./repo";
import { PushLive, StateDown, TakenLabels } from "./push-live";
import { stable } from "../schema-ver";
import { PushStore } from "./push-store";
import { HxoaDown, HxoaService, setupHxoa } from "./service";
import { ARCHIVE_ASPECTS, SESSION_ASPECTS, Serial } from "./session";
import { HXOA_VIEW, renderHxoa } from "./view";
import { HXOA_CALLS, actHxoa } from "./view-act";
import { HxoaWatch, WATCH_EVERY_MS, WATCH_TIMER, type WatchConn, type WatchNotice, watchedConns } from "./watch";
import { emitNotice } from "../notice/emit";

const HXOA_VIA = { id: `system:${HXOA_PLUGIN}`, name: "hxoa", icon: "terminal" };
import { type WatchItem, type WatchOp } from "./watch-core";
import { HT } from "./tables";

/** 每个账号一份 HxoaService (#200), 第一次用到才建; 建表与迁移只跑一次。 */
// 上次同步给 HxoaWatcher 的清单指纹记在 p_hengxin666_hxoa_flag (只留最新一个)
const WATCH_SYNCED = "watch_synced:";
// 推送在线而不轮询的接入 (#1428), 每条一个标记: Hub 重启后内存里没有心跳, 3 分钟内凭它照旧不轮询
const WATCH_PARK = "watch_park:";
type WatchRow = { u: string; id: string; name: string; base: string; down_at: number; down_sent: number };

// 已挂过断开回调的连接表 (插件重建不重复挂)
const hooked = new WeakSet<object>();

export class HxoaHub {
  private readonly accts = new Map<string, HxoaService>();
  readonly watch: HxoaWatch;
  // 工作区映射 (#612): 记录归建映射的账号, 状态按映射缓存 5 秒
  readonly mappings: MappingStore;
  readonly status = new StatusCache();
  // 云 Agent 会话 (#612 P12): 同一把令牌的派活与重置排队
  readonly serial = new Serial();
  // hxoad 推送 (#612 P10): 登记与令牌事件审计落库, 心跳与在线只在内存
  readonly push: PushStore;
  readonly live = new PushLive();
  // 上次读 /state 没读到的机器 (#1980), 只在内存: 不在线时列工作区只短探, 不在 DO 里干等
  readonly down = new StateDown();
  readonly taken = new TakenLabels(); // 各台已有身份名 (#1613), 建连接令牌挑空名不读整份 /state
  // 总览只读令牌的签名密钥 (#1115 P2)
  readonly ovKeys: OverviewKeys;
  readonly ovGate = new ForwardGate();
  // 派活进度卡 (#612 P11); origin 是最近一次读群工作区时 AIOA 的地址 (派活时初始化提示的服务地址兜底)
  readonly cards: CardStore;
  // 全局机器顺序 (#749): 逻辑工作区在多台 hxoad 上时按它挑
  readonly order: HxoaOrderStore;
  // 按 Agent 单独授权的逻辑工作区 (#749 切片 2), 与映射取并集
  readonly grantWs: GrantWsStore;
  origin = "";
  // 本次 Hub 进程建起的时刻; 没心跳时凭标记算推送在线只认这之后 3 分钟
  readonly bootAt: number;

  constructor(
    private readonly env: Env,
    private readonly sql: SqlStorage,
    owner: string,
    private readonly net?: typeof fetch,
    private readonly ctx?: PluginContext,
    private readonly clock: () => number = Date.now,
  ) {
    this.bootAt = clock();
    setupHxoa(sql, owner);
    this.mappings = new MappingStore(sql);
    this.push = new PushStore(sql);
    this.ovKeys = new OverviewKeys(sql, (t) => this.of(owner).sealText(t), (t) => this.of(owner).openText(t));
    this.cards = new CardStore(sql);
    this.order = new HxoaOrderStore(sql);
    this.grantWs = new GrantWsStore(sql);
    // ctx/me 的工作区段取自这两处 (群议题 #22727): 写了让这把 (不知道哪把时全部) 读副本作废存的 ctx/me
    const me = (grant?: string) => ctx?.core().ctx?.stream?.dirty("me", grant ? { grant } : {});
    this.mappings.onWrite = this.grantWs.onWrite = me;
    // 在线先看读副本 WS (#1426); 测试里没有宿主就一律 false
    this.live.wsUp = (conn) => PushLive.wsProbe(ctx?.core().ctx?.host)(conn);
    const socks = ctx?.core().sockets;
    if (socks && !hooked.has(socks)) (hooked.add(socks), socks.onGone.push((ws, att) => hxoaWsClosed(ctx!.core(), ws, att)));
    const svc = (c: { u: string; id: string }) => this.of(c.u);
    this.watch = new HxoaWatch({
      conns: () => this.polled(this.clock()),
      enabled: (uid) => ctx?.core().kernel.isEnabled(uid, HXOA_PLUGIN) ?? true,
      activity: (uid, conn) => this.of(uid).activity(conn),
      notify: (uid, n) => this.notice(uid, n),
      isDown: (e) => e instanceof HxoaDown,
      down: (c, now) => svc(c).markDown(c.id, now),
      downSent: (c) => svc(c).markDownSent(c.id),
      up: (c) => svc(c).markUp(c.id),
    });
  }

  core(): Core | null {
    return this.ctx?.core() ?? null;
  }

  /** 断线提醒经 notice.emit (#1743): 连不上 10 分钟是要我知道 (need_me), 恢复时撤掉同一条。 */
  async notice(uid: string, n: WatchNotice): Promise<void> {
    const core = this.core();
    if (!core) return;
    const base = { uid, via: HXOA_VIA, kind: HXOA_PLUGIN, level: "need_me" as const, key: n.key };
    await emitNotice(core, n.retract ? { ...base, text: "", retract: true } : { ...base, title: n.title, text: n.text, open: { to: "plugin", plugin: HXOA_PLUGIN, path: [HXOA_ACTIVITY_MOUNT] } });
  }

  of(uid: string): HxoaService {
    let s = this.accts.get(uid);
    // 出网经 gwReplay (#1590): Worker 代取过的 GET 在那次请求的作用域里按地址重放, 作用域外照常出网
    if (!s) this.accts.set(uid, (s = new HxoaService(this.env, this.sql, uid, gwReplay(this.net ?? hxoaNet.fetch))));
    s.labels = this.taken;
    return s;
  }

  /**
   * 有开着提醒的接入就排下一轮 (已排了更早的不推迟)。
   * 绑了 HXOA_WATCH (#1080) 时轮询外包给 HxoaWatcher: 这里只把要盯的接入整份同步过去, Hub 不再每 30 秒被闹钟唤醒;
   * 之前排下的 Hub 闹钟清掉。没绑 (本地, 测试) 时照旧在 Hub 里轮询; ifMissing: 唤醒时只补排没排的, 不把空闲的 5 分钟拉回 30 秒, 也不写定时表 (#1043)。
   */
  async arm(ifMissing = false, now = this.clock()): Promise<void> {
    if (!this.ctx) return;
    const w = watcher(this.env);
    if (w) {
      // 清单指纹没变 (#1401): HxoaWatcher 存着同一份, 唤醒不再整份同步; 指纹只读缓存的接入行, 接入表被改就重算
      // 推送在线的接入不进清单 (#1428), 在线集合进指纹: 心跳来了或断了才重同步一次
      const park = this.parked(now);
      const sig = this.watchSig(park);
      if (ifMissing && this.mappings.flagged(sig)) return;
      await w.sync(this.watchList(park));
      await this.ctx.timers.clear(WATCH_TIMER);
      if (!this.mappings.flagged(sig)) (this.mappings.unflag(WATCH_SYNCED, sig), this.mappings.flag(sig));
      this.notePark(park);
      return;
    }
    if (!this.polled(now).length) return;
    if (ifMissing && (await this.ctx.timers.get(WATCH_TIMER)) !== undefined) return;
    await this.ctx.timers.set(WATCH_TIMER, Date.now() + WATCH_EVERY_MS, true);
  }

  /** 交给 HxoaWatcher 的清单: 开着提醒的管理令牌接入, 账号关了 hxoa 插件的不盯, 推送在线的不盯 (#1428); 令牌是密文, 断线状态带过去接上。 */
  watchList(park = this.parked(this.clock())): WatchItem[] {
    const rows = this.sql.exec<WatchConn & { base: string; token: string; down_at: number; down_sent: number }>(`SELECT u, id, name, base, token, down_at, down_sent FROM ${HT.conn} WHERE kind = ? AND watch = 1`, HXOA_KIND_ADMIN).toArray();
    const on = (uid: string) => this.ctx?.core().kernel.isEnabled(uid, HXOA_PLUGIN) ?? true;
    return rows.filter((r) => on(r.u) && !park.has(r.id)).map((r) => ({ u: r.u, id: r.id, name: r.name, base: r.base, token: r.token, ...(r.down_at ? { down: { since: r.down_at, sent: r.down_sent !== 0 } } : {}) }));
  }

  /** 交给 HxoaWatcher 的清单的指纹 (不含令牌): 接入, 断线状态, 账号开没开 hxoa 插件, 推送在线的接入 (没有时同旧指纹)。 */
  private watchSig(park: Set<string>): string {
    const on = (uid: string) => this.ctx?.core().kernel.isEnabled(uid, HXOA_PLUGIN) ?? true;
    const rows = this.watchRows().filter((r) => on(r.u));
    let h = 0x811c9dc5;
    for (const ch of JSON.stringify(park.size ? [rows, [...park].sort()] : rows)) h = Math.imul(h ^ ch.charCodeAt(0), 0x01000193);
    return `${WATCH_SYNCED}${(h >>> 0).toString(36)}`;
  }

  private watchRows(): WatchRow[] {
    return stable<WatchRow>(this.sql, `${HT.conn}`, `SELECT u, id, name, base, down_at, down_sent FROM ${HT.conn} WHERE kind = ? AND watch = 1 ORDER BY id`, HXOA_KIND_ADMIN);
  }

  /**
   * 推送在线的接入 (#1428): 登记是同一账号且 on, 按推送判在线 (#1426); Hub 重启后还没心跳的, 有标记且重启不到一个保活加 3 分钟也算。
   * 这些不轮询, 关键节点提醒跟着心跳走 (push.ts); 心跳断了, 下一次 arm (任一推送, 半小时 cron, 界面操作) 放回轮询, 最坏约 30 分钟。
   */
  parked(now: number): Set<string> {
    const out = new Set<string>();
    const rows = this.watchRows();
    if (!rows.length) return out;
    const on = new Map(stable<{ conn: string; u: string }>(this.sql, `${HT.push}`, `SELECT conn, u FROM ${HT.push} WHERE state = 'on'`).map((r) => [r.conn, r.u]));
    for (const r of rows) {
      if (on.get(r.id) !== r.u) continue;
      // 在线口径同 workspace.presence (#1426): 读副本 WS 或保活 + 3 分钟内有心跳
      const p = this.live.presence(r.id, now);
      if (p === "online" || (p === "unknown" && this.mappings.flagged(WATCH_PARK + r.id) && now - this.bootAt <= staleMsOf(HXOA_PUSH_KEEPALIVE_S))) out.add(r.id);
    }
    return out;
  }

  /** 推送在线且要盯的这条接入 (心跳里发提醒用); down: 接入表记着断线, 要走一次恢复。 */
  parkedConn(id: string, now: number): (WatchConn & { down: boolean }) | null {
    if (!this.parked(now).has(id)) return null;
    const r = this.watchRows().find((x) => x.id === id);
    return r ? { u: r.u, id: r.id, name: r.name, down: r.down_at !== 0 } : null;
  }

  /** 在 Hub 里轮询时要拉的接入: 开着提醒且推送不在线。 */
  private polled(now: number): WatchConn[] {
    const park = this.parked(now);
    return watchedConns(this.sql).filter((c) => !park.has(c.id));
  }

  /** 同步后记下推送在线的接入, 只在变了时写。 */
  private notePark(park: Set<string>): void {
    const had = stable<{ k: string }>(this.sql, `${HT.flag}`, `SELECT k FROM ${HT.flag} WHERE k >= ? AND k < ?`, WATCH_PARK, WATCH_PARK + "\uffff").map((r) => r.k.slice(WATCH_PARK.length));
    for (const id of park) if (!had.includes(id)) this.mappings.flag(WATCH_PARK + id);
    for (const id of had) if (!park.has(id)) this.mappings.unflagOne(WATCH_PARK + id);
  }

  /** HxoaWatcher 一轮攒下的事 (#1080): 断线状态落接入表 (界面要看), 提醒照旧发给账号本人。 */
  async applyWatch(ops: WatchOp[]): Promise<void> {
    for (const op of ops) {
      if (op.t === "notify") await this.notice(op.u, op.n).catch(() => undefined);
      else if (op.t === "down") this.of(op.u).markDown(op.id, op.at);
      else if (op.t === "sent") this.of(op.u).markDownSent(op.id);
      else this.of(op.u).markUp(op.id);
    }
  }

  /** 账号删了或停用清除: 他的管理令牌删掉以前, 先收回经映射发出去与待删的连接令牌, 否则 Agent 还能动代码; hxoad 离线收不回也照清, 不挡删账号。 */
  async purge(uid: string): Promise<number> {
    const svc = this.of(uid);
    await Promise.all(this.mappings.owned(uid).map((l) => svc.deleteToken(l.conn, l.tok).catch(() => undefined)));
    return (await svc.purge()) + this.mappings.purge(uid);
  }

  async fire(): Promise<void> {
    // 外包后上线前排下的最后一个闹钟: 同步一次清单给 HxoaWatcher, 不再续排
    if (this.env.HXOA_WATCH) return this.arm();
    if ((await this.watch.tick()) && this.ctx) await this.ctx.timers.set(WATCH_TIMER, Date.now() + this.watch.nextIn());
  }
}

/** hxoa 接入: 远程工作区的管理令牌只存服务端, 每个账号经这里转发自己的管理接口 (#200 起按账号独享)。 */
export const hxoaPlugin = defineServerPlugin({
  id: HXOA_PLUGIN,
  // 随部署清单 manifest.json 是私有源上架清单的同版本副本 (#1357; 不放 plugins/, 否则公开市场会遮住私有源): 连账号自己配置的任意 hxoa 地址, 声明 net:*
  // budget.viewPoll (#1189) 只随代码: 活动页只在 hxoad 没开推送时定时重取, 5 秒过不了市场 60 秒下限, 所以不进上架清单
  manifest: { ...manifest, budget: { ...manifest.budget, viewPoll: { ...ACTIVITY_POLL, why: "老版本 hxoad 没有推送接口, 活动页只能定时重取; 开了推送的不拉" } } },
  create: (ctx) => new HxoaHub(ctx.env, ctx.sql, ctx.core().users.ownerId(), ctx.fetch, ctx),
  schema: (_ctx, svc) => void svc(), // 构造里建表 (#1751), 放进 init
  routes: () => [...ORDER_ROUTES, ...GRANT_WS_ROUTES, ...HXOA_ROUTES, ...MAPPING_ROUTES, ...PUSH_ROUTES, ...OVERVIEW_TOKEN_ROUTES],
  // 经映射接入 (#612 P7): 外接令牌颁发, 吊销, 网页指引上各包一层, 一起建一起收; 会话 (P12): 派活与重置; 派活闭环 (P11): 群里 @ 派活, PR 事件收卡; 知识库 (#970): repo / pr 问授权工作区所在的 hxoad
  aspects: { ...GRANT_ASPECTS, ...LOGICAL_ASPECTS, ...OVERVIEW_ASPECTS, ...MIRROR_ASPECTS, ...SESSION_ASPECTS, ...ARCHIVE_ASPECTS, ...DISPATCH_ASPECTS, ...CARD_ASPECTS, ...REPO_ASPECTS, ...KB_ASPECTS, ...PROVISION_ASPECTS, ...WS_GRANT_ASPECTS, ...WATCH_ASPECTS, ...RUNS_ASPECTS, ...STORE_ASPECTS },
  // 关键节点与断线提醒 (#438): 约 30 秒一轮, 没有开着提醒的接入就停
  // 群的 Git 仓库 (#845): 上线前建的映射补算一次继承仓库
  boot: (hub, ctx) => {
    void hub.arm(true);
    void backfillRepos(ctx.core(), hub).catch((e) => console.warn("补算群的 Git 仓库失败:", e));
    // hxoa#87 之前颁发的连接令牌补标临时, 好让 hxoad 折叠与回收 (#1063)
    void backfillTemp(hub).catch((e) => console.warn("补标临时连接失败:", e));
    // 清单与网页指引曾给非直授令牌的连接令牌一律收回, 不等它再查 (#1327)
    void sweepExposed(hub).catch((e) => console.warn("收回已暴露的连接令牌失败:", e));
  },
  timer: { names: [WATCH_TIMER], fire: (hub) => hub.fire() },
  // 推送断了的接入放回轮询 (#1428): 没有别的推送与界面操作时靠它, 最坏半小时
  cron: { halfHourly: (hub) => hub.arm(true) },
  // 管理界面 (#216) 与活动页 (#438): 服务端拼 plugin-view, 挂 app.page; 两端不手写 hxoa 界面
  views: {
    [HXOA_VIEW]: {
      // AIOA 颁发给 Agent 的令牌 (含 hxoad 离线时待补删的) 收进 Agent 临时一段 (#1063)
      render: (hub, uid) => renderHxoa(hub.of(uid), hub.order.rank(uid), (conn) => new Set([...hub.mappings.links(conn).map((l) => l.tok), ...hub.mappings.unrevoked(conn)])),
      act: async (hub, uid, call, args) => {
        const r = actOrder(hub.order, uid, call, args) ?? (await actHxoa(hub.of(uid), call, args));
        await hub.arm();
        return r;
      },
      calls: [...HXOA_CALLS, ORDER_MOVE],
    },
    [HXOA_ACTIVITY_VIEW]: {
      render: (hub, uid) => renderActivity(hub.of(uid), Date.now(), (conn, act) => noteStepTitles(hub, conn, act), (conn) => hub.push.get(conn)?.state === "on"),
      act: async (hub, uid, call, args) => {
        const r = await actHxoa(hub.of(uid), call, args);
        await hub.arm();
        return r;
      },
      calls: HXOA_CALLS,
    },
  },
  purge: async (hub, uid) => (await hub.purge(uid)) + hub.push.purge(uid) + hub.cards.purge(uid) + hub.order.purge(uid) + hub.grantWs.purge(uid),
});
