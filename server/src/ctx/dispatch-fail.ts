import { DISPATCH_SAID_MAX, PATH_DISPATCH_FAILS, dispatchFailCounts, dispatchFailOf, dispatchRefused, type CtxAgentRefused, type CtxGrant, type DispatchFailKind, type DispatchFailRow, type DispatchFails } from "@hx-aioa/protocol";
import { GET } from "../constants";
import { type Core, ROOM, type Route, route } from "../core";
import { json } from "../http";
import { roleIn } from "../room-access";
import { aop } from "../aop/run";

// 派活没接成 (#1294): 回合落定出错时经切点分四类, 一人一类一行记次数与最后一次原话; 一次失败写 1 行, 读按颁发人走主键前缀
const POINT = "dispatch.fail.classify";
const TABLE = "CREATE TABLE IF NOT EXISTS ctx_fail (uid TEXT NOT NULL, gateway TEXT NOT NULL, agent TEXT NOT NULL, kind TEXT NOT NULL, body TEXT NOT NULL, PRIMARY KEY (uid, gateway, agent, kind)) WITHOUT ROWID";
const UPSERT = "INSERT INTO ctx_fail (uid, gateway, agent, kind, body) VALUES (?, ?, ?, ?, ?) ON CONFLICT (uid, gateway, agent, kind) DO UPDATE SET body = json_set(excluded.body, '$.count', coalesce(json_extract(ctx_fail.body, '$.count'), 0) + 1)";
const ready = new WeakSet<SqlStorage>();
const keyOf = (gateway: string, agentId: string) => `${gateway}\u0000${agentId}`;

function sqlOf(core: Core): SqlStorage {
  const sql = core.ctx.store.sql;
  if (!ready.has(sql)) (sql.exec(TABLE), ready.add(sql));
  return sql;
}

/** 颁发人名下的全部记录, 最近的在前。 */
export function failRows(core: Core, uid: string): DispatchFailRow[] {
  const rows = sqlOf(core).exec<{ body: string }>("SELECT body FROM ctx_fail WHERE uid = ?", uid).toArray();
  return rows.map((r) => JSON.parse(r.body) as DispatchFailRow).sort((a, b) => b.at - a.at);
}

/** 拒接过的人 (网关 + Agent → 最近一次拒接); 人员池标记与选人闸门用。 */
export function refusedOf(core: Core, uid: string): Map<string, CtxAgentRefused> {
  const out = new Map<string, CtxAgentRefused>();
  for (const r of failRows(core, uid)) {
    const k = keyOf(r.gateway, r.agentId);
    if (dispatchRefused(r.kind) && !out.has(k)) out.set(k, { kind: r.kind, at: r.at, said: r.said });
  }
  return out;
}
export const refusedAt = (map: Map<string, CtxAgentRefused>, gateway: string, agentId: string) => map.get(keyOf(gateway, agentId));

export type FailNote = { room: string; seq: number; topic?: number; reason: string; decline?: DispatchFailKind; said: string };

/** 回合落定出错时调: 过切点分类, 四类之一才写; seq / topic 是原话那条消息 (超时没有原话就是派活那条 @)。 */
export async function noteFail(core: Core, g: CtxGrant, x: FailNote, now = Date.now()): Promise<DispatchFailKind | undefined> {
  if (!g.target) return undefined;
  const input = { grant: g, room: x.room, seq: x.seq, reason: x.reason, ...(x.decline ? { decline: x.decline } : {}), said: x.said };
  const out = await aop.run(core, POINT, input, async (y) => ({ kind: dispatchFailOf(y), said: y.said || y.reason }));
  if (!out.kind) return undefined;
  const t = g.target;
  const row: DispatchFailRow = { gateway: t.gateway, agentId: t.agentId, ...(t.accountId ? { accountId: t.accountId } : {}), name: g.name, kind: out.kind, count: 1, at: now, said: out.said.slice(0, DISPATCH_SAID_MAX), room: x.room, seq: x.seq, ...(x.topic ? { topic: x.topic } : {}) };
  sqlOf(core).exec(UPSERT, g.uid, t.gateway, t.agentId, out.kind, JSON.stringify(row));
  return out.kind;
}

/** 看的人能看到的群里的记录与四类次数。 */
export function failsFor(core: Core, uid: string, sees: (room: string) => boolean, now = Date.now()): DispatchFails {
  const rows = failRows(core, uid).filter((r) => sees(r.room));
  return { rows, counts: dispatchFailCounts(rows), now };
}

/** GET /api/v1/dispatch/fails: 主人看自己派出的活, 只给看得到的群。 */
export const DISPATCH_FAIL_ROUTES: Route[] = [
  route(GET, PATH_DISPATCH_FAILS, ROOM, async ({ core, who }) => json(failsFor(core, who.owner ? core.users.ownerId() : (who.member?.user.id ?? ""), (room) => roleIn(core, who, room) !== null))),
];
