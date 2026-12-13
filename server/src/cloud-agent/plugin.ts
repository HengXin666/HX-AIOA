import { CLOUD_AGENT_PLUGIN } from "@hx-aioa/protocol";
import type { Env } from "../env";
import { defineServerPlugin, type PluginContext } from "../plugins/sdk/types";
import { cloudAgentRoutes } from "./api";
import { TIMER_BRIDGE, fireBridge, type BridgeWatch } from "./bridge-watch";
import { CloudAgentService } from "./service";
import { SESSION_SEND_ASPECTS } from "./session-send";
import { SESSION_TARGET_ASPECTS } from "./session-target";
import { WatchStore } from "./watch";

type Tables = { gateway: string; sent: string; delivery: string; bridge?: string };

/** 每个账号一份 CloudAgentService (#200 起按账号独享), 第一次用到才建; 建第一份时把旧接入归到主人名下。 */
export class CloudAgentHub {
  private readonly accts = new Map<string, CloudAgentService>();
  // 桥接回合的盯梢 (#681): 回调首段发回后接着取会话里的后续回复
  readonly bridges: WatchStore<BridgeWatch> | null;

  constructor(
    private readonly env: Env,
    private readonly sql: SqlStorage,
    private readonly t: Tables,
    private readonly net: typeof fetch,
    private readonly owner: string,
    readonly ctx?: PluginContext,
  ) {
    this.bridges = t.bridge ? new WatchStore<BridgeWatch>(sql, t.bridge) : null;
  }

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
}

/**
 * 云 Agent 网关: 访问令牌只存服务端, 每个账号经这里管理自己的接入, 分组, 对话与额度 (#200 起按账号独享)。
 * 清单在私有源, 不随部署打包; 网关地址由账号自己配置, 随代码声明 net:* (出网仍只走 ctx.fetch)。
 * 不挂长连接, 不长等: 发送只等受理, 回复由云端在落定后回调, 不再排插件闹钟。
 */
export const cloudAgentPlugin = defineServerPlugin({
  id: CLOUD_AGENT_PLUGIN,
  manifest: { permissions: ["net:*"] },
  create: (ctx) => new CloudAgentHub(ctx.env, ctx.sql, { gateway: ctx.table("gateway"), sent: ctx.table("sent"), delivery: ctx.table("delivery"), bridge: ctx.table("bridge") }, ctx.fetch, ctx.core().users.ownerId(), ctx),
  routes: (ctx) => cloudAgentRoutes(ctx),
  // 云 Agent 会话 (#612 P12): 派活经切点 agent.session.send 发到本插件登记的网关; 第一次派活经 agent.session.target 找它在哪 (P11)
  aspects: { ...SESSION_SEND_ASPECTS, ...SESSION_TARGET_ASPECTS },
  purge: (hub, uid) => hub.of(uid).purge(),
  timer: { names: [TIMER_BRIDGE], fire: (hub, _name, ctx) => (hub.bridges ? fireBridge((uid) => hub.of(uid), hub.bridges, ctx) : undefined) },
});
