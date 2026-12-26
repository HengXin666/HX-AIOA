import { CTX_REACH_FRESH_MS, CTX_REACH_PUSH_MS, REACH_REASON, reachOf, type CtxReach } from "@hx-aioa/protocol";
import type { GrantAdvices } from "../ctx/grant-points";
import type { CloudAgentHub } from "./plugin";

const PREFIX = "/api/v1";
const ACCOUNT_RE = /^\/accounts\/([^/?#]+)/;
const urlOf = (input: RequestInfo | URL): string => (typeof input === "string" ? input : input instanceof URL ? input.href : input.url);

/**
 * 网关连通 (#861): 包住插件出网的 fetch, 每次对网关的请求按地址记下拿没拿到回应 (只在内存, 不落库); 账号路径上的失败另按账号记 (出口被拦)。
 * 查的时候连通结论过了一半新鲜期就探一次 /health, 同一网关同时只探一次。
 */
export class GatewayReach {
  private readonly bases = new Map<string, CtxReach>();
  private readonly accounts = new Map<string, CtxReach>();
  private readonly probing = new Map<string, Promise<void>>();
  // 上次推给客户端的结论 (#1719): 通断或原因变了, 或新了半个新鲜期才再推
  private readonly pushed = new Map<string, CtxReach>();
  // 结论值得推时回调 (网关地址); 插件据此找令牌推 ctx_reach
  onChange?: (base: string) => void;

  constructor(private readonly now: () => number = Date.now) {}

  wrap(net: typeof fetch): typeof fetch {
    return async (input, init) => {
      const url = urlOf(input);
      try {
        const res = await net(input, init);
        this.note(url, reachOf(res.status, this.now()));
        return res;
      } catch (e) {
        this.note(url, reachOf(null, this.now(), e instanceof Error ? e.message : String(e)));
        throw e;
      }
    };
  }

  private note(url: string, r: CtxReach): void {
    const i = url.indexOf(PREFIX);
    if (i < 0) return;
    const base = url.slice(0, i);
    const acc = ACCOUNT_RE.exec(url.slice(i + PREFIX.length))?.[1];
    // 账号路径上的 403 是这个账号的出口被拦, 不代表整个网关; 其余结论记在网关上
    const key = acc && !r.ok && r.reason?.startsWith(REACH_REASON.blocked) ? `${base}|${decodeURIComponent(acc)}` : base;
    if (key !== base) this.accounts.set(key, r);
    else {
      this.bases.set(base, r);
      if (acc && r.ok) this.accounts.delete(`${base}|${decodeURIComponent(acc)}`);
    }
    const was = this.pushed.get(key);
    if (was && was.ok === r.ok && was.reason === r.reason && r.at - was.at < CTX_REACH_PUSH_MS) return;
    this.pushed.set(key, r);
    // 推送出错不能连累出网这次请求
    try {
      this.onChange?.(base);
    } catch (e) {
      console.error("推送网关连通失败:", e);
    }
  }

  /** 这个网关 (与账号) 现在连不连得上; 结论不新鲜就先 probe 一次 (失败也记下)。 */
  async check(base: string, accountId: string | undefined, probe: () => Promise<unknown>): Promise<CtxReach> {
    const fresh = (r?: CtxReach) => r && this.now() - r.at < CTX_REACH_FRESH_MS / 2;
    if (!fresh(this.bases.get(base))) {
      let p = this.probing.get(base);
      if (!p) {
        p = probe()
          .then(() => undefined, () => undefined)
          .finally(() => this.probing.delete(base));
        this.probing.set(base, p);
      }
      await p;
    }
    const g = this.bases.get(base) ?? reachOf(null, this.now());
    const a = accountId ? this.accounts.get(`${base}|${accountId}`) : undefined;
    return a && this.now() - a.at < CTX_REACH_FRESH_MS ? a : g;
  }
}

/** 切点 agent.gateway.online 上云 Agent 插件的一层: 只答本插件登记且归颁发人的网关, 别的交给下一层。 */
export const GATEWAY_ONLINE_ASPECTS: GrantAdvices<CloudAgentHub> = {
  "agent.gateway.online": async (hub, jp, next) => {
    const g = jp.input.grant;
    const t = g.target;
    const gw = t ? hub.gateway(t.gateway) : null;
    if (!t || !gw || gw.u !== g.uid || !gw.base) return next();
    const svc = hub.of(g.uid);
    const base = gw.base;
    return { reach: await hub.reach.check(base, t.accountId, () => svc.health(t.gateway)) };
  },
};
