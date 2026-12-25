import { CTX_RELAY_TTL_S, HXOA_PLUGIN, type CtxGrant, type CtxRelayHost, type CtxRelayReply } from "@hx-aioa/protocol";
import { aop } from "../aop/run";
import type { Core } from "../core";
import type { HxoaHub } from "../hxoa/plugin";
import { HXOA_WS_TAG_PREFIX } from "../hxoa/push-live";
import type { Attachment } from "../sockets";
import { ApiFail, json } from "../http";
import { CODE_BAD_REQUEST, CODE_FORBIDDEN } from "../constants";
import { CTX_STREAM_Q } from "@hx-aioa/protocol";
import { HEADER_UPGRADE, UPGRADE_WS, errCtxPermMissing } from "./constants";
import { attachListen, listenSub, listenTag } from "./listen";
import { serveStream, stream, subFor } from "./stream";
import { CTX_RELAY_TAG } from "./stream-hub";
import type { CtxReq } from "./route";

// 直连谁 (#1409): CLI 启动问一次, 缓存 CTX_RELAY_TTL_S; 只读内存里的接入与推送登记, 不读行
const POINT = "ctx.relay.hosts";

/** 颁发人推送已登记总览公钥的 hxoad (同总览直连的主机口径); hxoa 插件没开给空。 */
function issuerHosts(core: Core, g: CtxGrant): CtxRelayHost[] {
  if (!core.l2a?.on(HXOA_PLUGIN)) return [];
  const hub = core.l2a.get(HXOA_PLUGIN) as HxoaHub;
  return hub
    .of(g.uid)
    .bases()
    .filter((c) => hub.push.get(c.id)?.ov === 1)
    .map((c) => ({ name: c.name, base: c.base.replace(/\/+$/, "") }));
}

/** 切点 ctx.relay.hosts 的 core: 颁发人的 hxoad 读副本主机。 */
export const relayHosts = (core: Core, grant: CtxGrant) => aop.run(core, POINT, { grant, hosts: issuerHosts(core, grant) }, async (x) => ({ hosts: x.hosts }));

/** GET /ctx/relay: 任何权限的令牌都能问; 回空就是全走 CF。 */
export async function relay(c: CtxReq): Promise<Response> {
  const out = await relayHosts(c.core, c.grant);
  return json({ hosts: out.hosts, ttlS: CTX_RELAY_TTL_S } satisfies CtxRelayReply);
}

const ERR_RELAY_WS = "relay 只走 WS";

/** 读副本连接带 hxoa=<接入 id> 且那条推送登记归颁发人时, 打标签与附件让 Hub 按这条 WS 判 hxoad 在线 (#1426); 不合就当没带, 不报错。 */
export function relayHxoa(core: Core, g: CtxGrant, conn: string | null): { tags: string[]; att?: Partial<Attachment> } {
  if (!conn || !core.l2a?.on(HXOA_PLUGIN, g.uid)) return { tags: [] };
  const hub = core.l2a.get(HXOA_PLUGIN) as HxoaHub;
  if (hub.push.get(conn)?.u !== g.uid) return { tags: [] };
  return { tags: [HXOA_WS_TAG_PREFIX + conn], att: { hxoa: conn } };
}

/**
 * GET /ctx/stream: 带 relay=1 是 hxoad 读副本的连接 (#1409), 同一条休眠 WS 上除了流还收 listen 预设的触发 (带全文) 与 dirty 帧;
 * 要 read 与 listen 权限, 订阅与送达照旧过 ctx.stream.subscribe / ctx.stream.match / agent.trigger.fire; 不带就是原来的流。
 */
export async function streamRoute(c: CtxReq): Promise<Response> {
  const q = c.url.searchParams.get(CTX_STREAM_Q.relay);
  if (q !== "1") return stream(c);
  for (const perm of ["read", "listen"] as const) if (!c.grant.perms.includes(perm)) throw new ApiFail(403, CODE_FORBIDDEN, errCtxPermMissing(perm));
  if (c.req.headers.get(HEADER_UPGRADE) !== UPGRADE_WS) throw new ApiFail(400, CODE_BAD_REQUEST, ERR_RELAY_WS);
  const lsub = await listenSub(c.core, c.grant, "ws");
  if (typeof lsub === "string") throw new ApiFail(403, CODE_FORBIDDEN, lsub);
  const core = c.core;
  const hx = relayHxoa(core, c.grant, c.url.searchParams.get(CTX_STREAM_Q.hxoa));
  return serveStream(core, c.req, c.url, {
    id: c.grant.id,
    open: (f, via) => subFor(core, c.grant, f, via),
    ...(hx.att ? { att: hx.att } : {}),
    relay: { tags: [listenTag(c.grant.id), CTX_RELAY_TAG, ...hx.tags], attach: (ws, cursor) => attachListen(core, ws, lsub, cursor, true) },
  });
}
