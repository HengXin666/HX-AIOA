import { CLOUD_AGENT_PLUGIN, CLOUD_AGENT_RUN_LIMIT } from "@hx-aioa/protocol";
import { PRUNE_BATCH } from "../constants";
import type { Env } from "../env";
import manifest from "./manifest.json";
import { defineServerPlugin, type PluginContext } from "../plugins/sdk/types";
import { cloudAgentRoutes } from "./api";
import { TIMER_BRIDGE, bridgeSeed, fireBridge, unstartedRecheck, type BridgeOrigin, type BridgeWatch } from "./bridge-watch";
import { bridgeLate } from "./webhook";
import type { Core } from "../core";
import { forbiddenRetry, runsStore } from "../ctx/grant-points";
import { GATEWAY_ONLINE_ASPECTS, GatewayReach } from "./reach";
import { pushReach } from "../ctx/mention";
import { gwReplay } from "./gw-prefetch";
import { rotateCore } from "./rotate";
import { KEEP_MS } from "./run-hub";
import { CloudAgentService } from "./service";
import { SESSION_SEND_ASPECTS } from "./session-send";
import { SESSION_TARGET_ASPECTS } from "./session-target";
import { LiveTurns, TURN_LIVE_ASPECTS } from "./turn-live";
import { whoOfUid } from "../sql-meter-who";
import { FOLLOW_MAX_MS, TIMER_FOLLOW, WatchStore, alignWake, followAccount, followNext, type RunRow } from "./watch";

type Tables = { gateway: string; sent: string; delivery: string; bridge?: string };

/** 每个账号一份 CloudAgentService (#200 起按账号独享), 第一次用到才建; 建第一份时把旧接入归到主人名下。 */
export class CloudAgentHub {
  private readonly accts = new Map<string, CloudAgentService>();
  // 桥接回合的盯梢 (#681): 回调首段发回后接着取会话里的后续回复
  readonly bridges: WatchStore<BridgeWatch> | null;
  // 网关连通 (#861): 出网都经它记下拿没拿到回应
  readonly reach = new GatewayReach();
  // 进行中的回合卡 (#22166): DO 内存副本, 真源在插件后端
  readonly turns = new LiveTurns();
  private readonly netOf: typeof fetch;
  // 接入归属与地址 (#1489): 群里的 Agent 列表每把令牌都问, 按接入 id 留一份 (没有也留), 增删清时作废; 改名不影响这两项
  private readonly gws = new Map<string, { u: string; base: string } | null>();

  constructor(
    private readonly env: Env,
    private readonly sql: SqlStorage,
    private readonly t: Tables,
    private readonly net: typeof fetch,
    private readonly owner: string,
    readonly ctx?: PluginContext,
  ) {
    // 盯梢行只在内存 (#1367), 回收后第一次读时按开着的回合推出来; 原来的盯梢表不再用
    this.bridges = t.bridge ? new WatchStore<BridgeWatch>(() => this.seedBridges()) : null;
    if (t.bridge) sql.exec(`DROP TABLE IF EXISTS ${t.bridge}`);
    // 网关 GET 先看 Worker 代取的 (#1569), 连通照样按回应记
    this.netOf = this.reach.wrap(gwReplay(this.net));
    this.reach.onChange = (base) => this.reachChanged(base);
  }

  /** 网关连通值得推 (#1719): 指向这个地址的接入下, 已接入的令牌各推一次 ctx_reach; 推送出错不影响出网。 */
  private reachChanged(base: string): void {
    const core = this.ctx?.core();
    if (!core?.ctx) return;
    const ids = new Set(this.sql.exec<{ id: string }>(`SELECT id FROM ${this.t.gateway} WHERE base = ?`, base).toArray().map((r) => r.id));
    const gids = new Set(core.ctx.store.live().filter((g) => g.target && ids.has(g.target.gateway)).map((g) => g.id));
    if (gids.size) void pushReach(core, gids).catch((e: unknown) => console.error("推送网关连通失败:", e));
  }

  private seedBridges(): BridgeWatch[] {
    const core = this.ctx?.core();
    if (!core?.ctx) return [];
    // 存量复核 (#25885): 部署前判没开工的旧行在这次唤醒里核一次会话, 每个存储只推一次
    return bridgeSeed(core.ctx.store.openTurns(), (gateway, mid, gid) => this.origin(gateway, mid, core.ctx.store.grant(gid)?.target ?? undefined), Date.now(), unstartedRecheck(core.ctx.store.sql));
  }

  /** 这次转发归哪个账号, 发给哪个网关 Agent, 会话在哪 (发送记录优先, 没有退回令牌的目标); 不是本插件的接入返回 null。 */
  private origin(gateway: string, mid: string, target?: { agentId?: string; accountId?: string; projectId?: string }): BridgeOrigin | null {
    const uid = this.ownerOf(gateway);
    if (!uid) return null;
    const svc = this.of(uid);
    // 同步推盯梢行只看内存 (#1439); 桥接转发本就不记发送 (#1360), 回收后退回令牌的目标
    const s = svc.store.cached(gateway, mid);
    const accountId = s?.accountId || target?.accountId;
    const projectId = s?.projectId || target?.projectId;
    return { uid, agentId: s?.agentId || target?.agentId || "", ...(accountId && projectId ? { accountId, projectId } : {}), ...(svc.runEvents(gateway) ? { push: true } : {}) };
  }

  of(uid: string): CloudAgentService {
    let s = this.accts.get(uid);
    if (!s) this.accts.set(uid, (s = this.make(uid)));
    return s;
  }

  // 被拒换 IP 经切点 cloud-agent.forbidden.retry (#861): core 换这个账号的代理, 宿主上的插件切面包在外面
  private make(uid: string): CloudAgentService {
    const s = new CloudAgentService(this.env, this.sql, this.t.gateway, this.netOf, this.t.sent, this.t.delivery, uid, this.owner);
    s.retry = (x) => {
      const core = this.ctx?.core();
      return core ? forbiddenRetry(core, x, rotateCore(s)) : rotateCore(s)(x);
    };
    // 回合派生态落后端经切点 cloud-agent.runs.store (#1439): core 是 Hub 发送表, hxoa 插件交给在线的 hxoad
    s.runsVia = (x) => {
      const core = this.ctx?.core();
      return core ? runsStore(core, x, s.hub.via) : s.hub.via(x);
    };
    // 换完 IP 等新出口时 (#1053): 这个账号上正在转发的桥接推 op_state switching
    s.switching = (x) => this.ctx?.core().ctx.switching(uid, x);
    s.changed = () => this.gws.clear();
    return s;
  }

  /** 这条接入归哪个账号 (回调不带账号, 按接入 id 找); 没有返回 null。 */
  ownerOf(gateway: string): string | null {
    return this.gateway(gateway)?.u ?? null;
  }

  /** 接入的归属账号与地址; 同一次唤醒里同一 id 只读一次库。 */
  gateway(id: string): { u: string; base: string } | null {
    if (this.gws.has(id)) return this.gws.get(id)!;
    this.of(this.owner);
    const r = this.sql.exec<{ u: string; base: string }>(`SELECT u, base FROM ${this.t.gateway} WHERE id = ?`, id).toArray()[0];
    const v = r ? { u: r.u, base: r.base } : null;
    this.gws.set(id, v);
    return v;
  }

  /** 在跟的发送 (#685): 30 分钟内发出, 接入开着后台提醒, 按账号分组; 内存里的 (含存在 hxoad 的, #1439) 加 Hub 表里的。 */
  private async following(now: number): Promise<Map<string, RunRow[]>> {
    this.of(this.owner);
    const since = now - FOLLOW_MAX_MS - 60_000;
    const out = new Map<string, RunRow[]>();
    const seen = new Set<string>();
    const ctx = this.ctx?.core().ctx;
    // 桥接回合的发送不跟 (#1350): 群里已有回合卡, 由桥接盯梢接着取
    const skip = (gateway: string, mid: string) => seen.has(`${gateway}\n${mid}`) || !!ctx?.store.bridgeByMid(gateway, mid);
    const add = (u: string, r: RunRow | undefined) => {
      if (!r) return;
      // 没有到期跟进的不算在跟 (#1700): 逐条回调的落定了 (后续回复会回调), 或落定超过 10 分钟; 还在跑的照旧 5 分钟兜底
      if (followNext(r, now) === undefined && r.status !== "running") return;
      seen.add(`${r.gateway}\n${r.messageId}`);
      out.set(u, [...(out.get(u) ?? []), r]);
    };
    const mem = [...this.accts].flatMap(([u, s]) => s.store.recent(since).map((r) => [u, r] as const));
    if (mem.length) {
      const on = new Set(this.sql.exec<{ id: string }>(`SELECT id FROM ${this.t.gateway} WHERE notify = 1`).toArray().map((g) => g.id));
      for (const [u, r] of mem) if (on.has(r.gateway) && !skip(r.gateway, r.messageId)) add(u, r);
    }
    // 先按时间索引取近 31 分钟发的, 再按主键找接入看开没开提醒 (#1416): 每次唤醒 (boot 的 resume) 与每分钟的跟进都跑, 空闲时一行不读, 不再逐个接入探索引
    const rows = this.sql.exec<{ gateway: string; message_id: string; u: string }>(`SELECT s.gateway, s.message_id, g.u FROM ${this.t.sent} s INDEXED BY ${this.t.sent}_at JOIN ${this.t.gateway} g ON g.id = s.gateway WHERE s.at >= ? AND g.notify = 1`, since).toArray();
    for (const x of rows) if (!skip(x.gateway, x.message_id)) add(x.u, await this.of(x.u).sentOf(x.gateway, x.message_id));
    return out;
  }

  // DO 回收后第一次跟进 (#1439): 存在 hxoad 的近期发送不在 Hub 表, 按开着提醒的接入读进内存一次
  private warm = false;
  private async warmUp(now: number): Promise<void> {
    if (this.warm) return;
    this.warm = true;
    const by = new Map<string, string[]>();
    for (const g of this.sql.exec<{ u: string; id: string }>(`SELECT u, id FROM ${this.t.gateway} WHERE notify = 1`).toArray()) by.set(g.u, [...(by.get(g.u) ?? []), g.id]);
    for (const [u, ids] of by) await this.of(u).store.hydrate(ids, now - FOLLOW_MAX_MS - 60_000, CLOUD_AGENT_RUN_LIMIT).catch((e: unknown) => console.warn("读回近期发送失败:", e instanceof Error ? e.message : String(e)));
  }

  /** 半小时一次的清理: 删掉 Hub 表里一周前的发送记录 (全部账号一起; hxoad 按 ttl 自己过期), 每轮最多 PRUNE_BATCH 行, 剩下的下一轮接着删 (#1470); 返回删了几行。 */
  prune(now = Date.now()): number {
    const cut = now - KEEP_MS;
    for (const s of this.accts.values()) s.store.trim(cut);
    return this.of(this.owner).hub.prune(cut, PRUNE_BATCH);
  }

  /** 每 30 分钟: 先补迁 (每个账号最多一批), 再分批清理; 删了才回行数 (进日志)。 */
  async halfHourly(now = Date.now()): Promise<number | undefined> {
    await this.settle(now);
    return this.prune(now) || undefined;
  }

  /** 半小时一次补迁回合派生态 (#1439): 每个账号取第一个接入探 hxoad, 在线就把 Hub 表存量搬过去, 不发送。 */
  async settle(now = Date.now()): Promise<void> {
    this.of(this.owner);
    // Hub 表里近一周没有行 (都已搬走或从没落过 Hub) 就没东西可迁 (#1472): 探一行, 不再每半小时读整张接入表并逐个账号问后端
    if (!this.sql.exec(`SELECT 1 FROM ${this.t.sent} INDEXED BY ${this.t.sent}_at WHERE at >= ? LIMIT 1`, now - KEEP_MS).toArray().length) return;
    const first = new Map<string, string>();
    for (const g of this.sql.exec<{ u: string; id: string }>(`SELECT u, id FROM ${this.t.gateway}`).toArray()) if (!first.has(g.u)) first.set(g.u, g.id);
    for (const [u, id] of first) await this.of(u).store.settle(id, now).catch((e: unknown) => console.warn("补迁回合派生态失败:", e instanceof Error ? e.message : String(e)));
  }

  /** 排下一次跟进 (已排了更早的不推迟)。 */
  async arm(now = Date.now(), due = now + 10_000): Promise<void> {
    await this.ctx?.timers.set(TIMER_FOLLOW, due, true);
  }

  /** 重启后还有在跟的发送就接着跟。 */
  async resume(now = Date.now()): Promise<void> {
    if ((await this.following(now)).size) await this.arm(now);
  }

  /** 闹钟到点: 逐个账号跟进, 账号停用的不跟; 还有要跟的就排下一次。 */
  async fire(now = Date.now()): Promise<void> {
    const core = this.ctx?.core();
    if (!core) return;
    await this.warmUp(now);
    let next: number | undefined;
    for (const [uid, rows] of await this.following(now)) {
      if (!core.l2a.on(CLOUD_AGENT_PLUGIN, uid)) continue;
      // 计量 (#1639): 跟进逐个账号走, 读写归这个账号
      core.meter?.as(whoOfUid(uid, core.users.ownerId()));
      const at = await followAccount(this.of(uid), core, rows, now);
      if (at !== undefined) next = next === undefined ? at : Math.min(next, at);
    }
    // 有回合在盯时下次对齐到盯梢同一个 60 秒刻度, 两个闹钟名共用一次唤醒 (DO 时长)
    if (next !== undefined) await this.ctx?.timers.set(TIMER_FOLLOW, this.bridges?.list().length ? alignWake(next, now) : next);
  }
}

/**
 * 云 Agent 网关: 访问令牌只存服务端, 每个账号经这里管理自己的接入, 分组, 对话与额度 (#200 起按账号独享)。
 * 随部署清单 manifest.json 是私有源上架清单的同版本副本 (#1357; 不放 plugins/, 否则公开市场会遮住私有源): 网关地址由账号自己配置, 清单声明 net:* (出网仍只走 ctx.fetch)。
 * 不挂长连接, 不长等: 发送只等受理; 回复由云端回调, 定时跟进兜住回调没覆盖的后续消息 (#685)。
 */
export const cloudAgentPlugin = defineServerPlugin({
  id: CLOUD_AGENT_PLUGIN,
  manifest,
  create: (ctx) => new CloudAgentHub(ctx.env, ctx.sql, { gateway: ctx.table("gateway"), sent: ctx.table("sent"), delivery: ctx.table("delivery"), bridge: ctx.table("bridge") }, ctx.fetch, ctx.core().users.ownerId(), ctx),
  schema: (ctx, svc) => void svc().of(ctx.core().users.ownerId()), // 各账号共用这几张表, 主人这份构造在 init 里建好 (#1751)
  routes: (ctx) => cloudAgentRoutes(ctx),
  // 云 Agent 会话 (#612 P12): 派活经切点 agent.session.send 发到本插件登记的网关; 第一次派活经 agent.session.target 找它在哪 (P11)
  // 回合过程状态 (#22166): 进行中的卡存插件后端 (主人 VPS), 首段插一行 ev 定位置, 落定原地写它; 没有 VPS 时交给 core
  aspects: { ...SESSION_SEND_ASPECTS, ...SESSION_TARGET_ASPECTS, ...GATEWAY_ONLINE_ASPECTS, ...TURN_LIVE_ASPECTS },
  purge: (hub, uid) => hub.of(uid).purge(),
  boot: (hub) => void hub.resume(),
  cron: { halfHourly: (hub) => hub.halfHourly() },
  // 桥接盯梢 (#681) 与完成推送的跟进 (#685) 各用一个闹钟名
  // 盯梢闹钟是软定时 (#1367): 不写定时表, 回收后闹钟到点探一次, 按开着的回合推出到期任务
  timer: { names: [TIMER_BRIDGE, TIMER_FOLLOW], soft: [TIMER_BRIDGE, TIMER_FOLLOW], fire: (hub, name, ctx) => (name === TIMER_FOLLOW ? hub.fire() : hub.bridges ? fireBridge((uid) => hub.of(uid), hub.bridges, ctx, Date.now(), (w) => bridgeLate(hub, ctx.core() as Core, w)) : undefined) },
});
