import { CLOUD_AGENT_PLUGIN } from "@hx-aioa/protocol";
import type { Env } from "../env";
import { defineServerPlugin, type PluginContext } from "../plugins/sdk/types";
import { cloudAgentRoutes } from "./api";
import { CloudAgentService } from "./service";
import { FOLLOW_MAX_MS, TIMER_FOLLOW, followAccount, type RunRow } from "./watch";

type Tables = { gateway: string; sent: string; delivery: string };

/** 每个账号一份 CloudAgentService (#200 起按账号独享), 第一次用到才建; 建第一份时把旧接入归到主人名下。 */
export class CloudAgentHub {
  private readonly accts = new Map<string, CloudAgentService>();

  constructor(
    private readonly env: Env,
    private readonly sql: SqlStorage,
    private readonly t: Tables,
    private readonly net: typeof fetch,
    private readonly owner: string,
    private readonly ctx?: PluginContext,
  ) {}

  of(uid: string): CloudAgentService {
    let s = this.accts.get(uid);
    if (!s) this.accts.set(uid, (s = new CloudAgentService(this.env, this.sql, this.t.gateway, this.net, this.t.sent, this.t.delivery, uid, this.owner)));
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
    const rows = this.sql.exec<{ gateway: string; message_id: string; u: string }>(`SELECT s.gateway, s.message_id, g.u FROM ${this.t.sent} s JOIN ${this.t.gateway} g ON g.id = s.gateway WHERE s.at >= ? AND g.notify = 1`, now - FOLLOW_MAX_MS - 60_000).toArray();
    for (const x of rows) {
      const r = this.of(x.u).sentOf(x.gateway, x.message_id);
      if (r) out.set(x.u, [...(out.get(x.u) ?? []), r]);
    }
    return out;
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
 * 清单在私有源, 不随部署打包; 网关地址由账号自己配置, 随代码声明 net:* (出网仍只走 ctx.fetch)。
 * 不挂长连接, 不长等: 发送只等受理; 回复由云端回调, 定时跟进兜住回调没覆盖的后续消息 (#685)。
 */
export const cloudAgentPlugin = defineServerPlugin({
  id: CLOUD_AGENT_PLUGIN,
  manifest: { permissions: ["net:*"] },
  create: (ctx) => new CloudAgentHub(ctx.env, ctx.sql, { gateway: ctx.table("gateway"), sent: ctx.table("sent"), delivery: ctx.table("delivery") }, ctx.fetch, ctx.core().users.ownerId(), ctx),
  routes: (ctx) => cloudAgentRoutes(ctx),
  boot: (hub) => void hub.resume(),
  timer: { names: [TIMER_FOLLOW], fire: (hub) => hub.fire() },
  purge: (hub, uid) => hub.of(uid).purge(),
});
