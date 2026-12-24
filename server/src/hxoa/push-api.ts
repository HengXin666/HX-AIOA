import { HXOA_AUDIT_LIMIT, HXOA_AUDIT_MAX, HXOA_PLUGIN, HXOAD_AUDIT_PATH, PATH_HXOA_AUDIT, type HxoaAudit } from "@hx-aioa/protocol";
import { CODE_FORBIDDEN, CODE_NOT_FOUND, ERR_FORBIDDEN, GET } from "../constants";
import { ROOM, route, type ReqCtx, type Route } from "../core";
import { ApiFail, clampInt, json } from "../http";
import { personOf } from "../plugins/who";
import type { HxoaHub } from "./plugin";

const NO_CONN = "没有这条 hxoa 接入";

/** 切点 perm.check 动作 hxoa.audit.read 的 core: 实现: 只有接入主人本人 (令牌事件里有对方 IP)。 */
export const auditAllowed = (hub: HxoaHub, uid: string, conn: string): boolean => hub.of(uid).conns().some((c) => c.id === conn);

/** GET /api/v1/hxoa/{id}/audit?before=&limit=: 推送登记状态与 #1355 前的令牌事件 (冻结表), 新的在前; 之后的到 hxoad 直连读 (direct); 不含密钥与推送地址。 */
function audit(c: ReqCtx, now = Date.now()): Response {
  const uid = personOf(c.core, c.who);
  if (!uid) throw new ApiFail(403, CODE_FORBIDDEN, ERR_FORBIDDEN);
  const hub = c.core.l2a.get(HXOA_PLUGIN) as HxoaHub;
  const conn = decodeURIComponent(c.params[0] ?? "");
  if (!auditAllowed(hub, uid, conn)) throw new ApiFail(404, CODE_NOT_FOUND, NO_CONN);
  const limit = Math.max(1, clampInt(c.url.searchParams.get("limit"), HXOA_AUDIT_LIMIT, HXOA_AUDIT_MAX));
  const before = clampInt(c.url.searchParams.get("before"), 0, Number.MAX_SAFE_INTEGER);
  const row = hub.push.get(conn);
  const beatAt = hub.live.beatAt(conn);
  const push: HxoaAudit["push"] = {
    state: row?.state ?? "off",
    ...(row ? { tried: row.tried } : {}),
    ...(row?.error ? { error: row.error } : {}),
    ...(beatAt !== undefined ? { beatAt } : {}),
    presence: hub.live.presence(conn, now),
  };
  return json({ push, ...hub.push.events(conn, limit, before || undefined), frozen: true, direct: HXOAD_AUDIT_PATH } satisfies HxoaAudit);
}

export const PUSH_ROUTES: Route[] = [route(GET, PATH_HXOA_AUDIT, ROOM, (c) => audit(c))];
