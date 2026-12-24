import { CLOUD_AGENT_PLUGIN } from "@hx-aioa/protocol";
import type { Env } from "../env";
import manifest from "./manifest.json";
import { defineServerPlugin, type PluginContext } from "../plugins/sdk/types";
import { cloudAgentRoutes } from "./api";
import { TIMER_BRIDGE, bridgeSeed, fireBridge, type BridgeOrigin, type BridgeWatch } from "./bridge-watch";
import { forbiddenRetry } from "../ctx/grant-points";
import { GATEWAY_ONLINE_ASPECTS, GatewayReach } from "./reach";
import { rotateCore } from "./rotate";
import { CloudAgentService, KEEP_MS, sentAtIndex } from "./service";
import { SESSION_SEND_ASPECTS } from "./session-send";
import { SESSION_TARGET_ASPECTS } from "./session-target";
import { FOLLOW_MAX_MS, TIMER_FOLLOW, WatchStore, followAccount, type RunRow } from "./watch";

type Tables = { gateway: string; sent: string; delivery: string; bridge?: string };

/** 每个账号一份 CloudAgentService (#200 起按账号独享), 第一次用到才建; 建第一份时把旧接入归到主人名下。 */
export class CloudAgentHub {
  private readonly accts = new Map<string, CloudAgentService>();
  // 桥接回合的盯梢 (#681): 回调首段发回后接着取会话里的后续回复
  readonly bridges: WatchStore<BridgeWatch> | null;
  // 网关连通 (#861): 出网都经它记下拿没拿到回应
  readonly reach = new GatewayReach();
  private readonly netOf: typeof fetch;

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
    this.netOf = this.reach.wrap(this.net);
  }

  private seedBridges(): BridgeWatch[] {
    const core = this.ctx?.core();
    if (!core?.ctx) return [];
    return bridgeSeed(core.ctx.store.openTurns(), (gateway, mid, gid) => this.origin(gateway, mid, core.ctx.store.grant(gid)?.target ?? undefined));
  }

  /** 这次转发归哪个账号, 发给哪个网关 Agent, 会话在哪 (发送记录优先, 没有退回令牌的目标); 不是本插件的接入返回 null。 */
  private origin(gateway: string, mid: string, target?: { agentId?: string; accountId?: string; projectId?: string }): BridgeOrigin | null {
    const uid = this.ownerOf(gateway);
    if (!uid) return null;
    const svc = this.of(uid);
    const s = svc.sentOf(gateway, mid);
    const accountId = s?.account_id || target?.accountId;
    const projectId = s?.project_id || target?.projectId;
    return { uid, agentId: s?.agent_id || target?.agentId || "", ...(accountId && projectId ? { accountId, projectId } : {}), ...(svc.runEvents(gateway) ? { push: true } : {}) };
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
    // 换完 IP 等新出口时 (#1053): 这个账号上正在转发的桥接推 op_state switching
    s.switching = (x) => this.ctx?.core().ctx.switching(uid, x);
    return s;
  }

  /** 这条接入归哪个账号 (回调不带账号, 按接入 id 找); 没有返回 null。 */
  ownerOf(gateway: string): string | null {
    this.of(this.owner);
    return this.sql.exec<{ u: string }>(`SELECT u FROM ${this.t.gateway} WHERE id = ?`, gateway).toArray()[0]?.u ?? null;
  }

  /** 在跟的发送 (#685): 30 分钟内发出, 接入开着后台提醒, 按账号分组。 */
  private following(now: number): Map<string, RunRow[]> {
    this.of(this.owner);
    const out = new Map<string, RunRow[]>();
    // 先取开着提醒的接入, 再按 (接入, 时间) 索引只读近 31 分钟发的 (#1043): 每次唤醒 (boot 的 resume) 与每分钟的跟进都跑, 不能整表扫一周的发送
    const rows = this.sql.exec<{ gateway: string; message_id: string; u: string }>(`SELECT s.gateway, s.message_id, g.u FROM ${this.t.gateway} g JOIN ${this.t.sent} s INDEXED BY ${sentAtIndex(this.t.sent)} ON s.gateway = g.id AND s.at >= ? WHERE g.notify = 1`, now - FOLLOW_MAX_MS - 60_000).toArray();
    const ctx = this.ctx?.core().ctx;
    for (const x of rows) {
      // 桥接回合的发送不跟 (#1350): 群里已有回合卡, 由桥接盯梢接着取
      const r = ctx?.store.bridgeByMid(x.gateway, x.message_id) ? null : this.of(x.u).sentOf(x.gateway, x.message_id);
      if (r) out.set(x.u, [...(out.get(x.u) ?? []), r]);
    }
    return out;
  }

  /** 每天的清理: 删掉一周前的发送与投递记录 (全部账号一起), 返回删了几行。 */
  prune(now = Date.now()): number {
    this.of(this.owner);
    return this.sql.exec(`DELETE FROM ${this.t.sent} WHERE at < ?`, now - KEEP_MS).rowsWritten + this.sql.exec(`DELETE FROM ${this.t.delivery} WHERE at < ?`, now - KEEP_MS).rowsWritten;
  }

  /** 排下一次跟进 (已排了更早的不推迟)。 */
  async arm(now = Date.now(), due = now + 10_000): Promise<void> {
    await this.ctx?.timers.set(TIMER_FOLLOW, due, true);
  }

  /** 重启后还有在跟的发送就接着跟。 */
  async resume(now = Date.now()): Promise<void> {
    if (this.following(now).size) await this.arm(now);
  }

  /** 闹钟到点: 逐个账号跟进, 账号停用的不跟; 还有要跟的就排下一次。 */
  async fire(now = Date.now()): Promise<void> {
    const core = this.ctx?.core();
    if (!core) return;
    let next: number | undefined;
    for (const [uid, rows] of this.following(now)) {
      if (!core.l2a.on(CLOUD_AGENT_PLUGIN, uid)) continue;
      const at = await followAccount(this.of(uid), core, rows, now);
      if (at !== undefined) next = next === undefined ? at : Math.min(next, at);
    }
    if (next !== undefined) await this.ctx?.timers.set(TIMER_FOLLOW, next);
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
  routes: (ctx) => cloudAgentRoutes(ctx),
  // 云 Agent 会话 (#612 P12): 派活经切点 agent.session.send 发到本插件登记的网关; 第一次派活经 agent.session.target 找它在哪 (P11)
  aspects: { ...SESSION_SEND_ASPECTS, ...SESSION_TARGET_ASPECTS, ...GATEWAY_ONLINE_ASPECTS },
  purge: (hub, uid) => hub.of(uid).purge(),
  boot: (hub) => void hub.resume(),
  cron: { daily: (hub) => hub.prune() },
  // 桥接盯梢 (#681) 与完成推送的跟进 (#685) 各用一个闹钟名
  // 盯梢闹钟是软定时 (#1367): 不写定时表, 回收后闹钟到点探一次, 按开着的回合推出到期任务
  timer: { names: [TIMER_BRIDGE, TIMER_FOLLOW], soft: [TIMER_BRIDGE], fire: (hub, name, ctx) => (name === TIMER_FOLLOW ? hub.fire() : hub.bridges ? fireBridge((uid) => hub.of(uid), hub.bridges, ctx) : undefined) },
});
