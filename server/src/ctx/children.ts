import { CTX_PERMS, ERR_DELEGATE_KEYS, ERR_DELEGATE_PERMS, ERR_DELEGATE_SCOPE, ERR_DELEGATE_SELF, ERR_REGISTER_PERM, type CtxChildren, type CtxGrant, type CtxPerm, type CtxScope } from "@hx-aioa/protocol";
import { CODE_FORBIDDEN, CODE_NOT_FOUND } from "../constants";
import type { Core } from "../core";
import { ApiFail, json, readJson } from "../http";
import { aop } from "../aop/run";
import { domainOf, inScope, scopeArg } from "./access";
import { applyGrantPatch } from "./mention";
import type { GrantPoints } from "./grant-points";
import { bad } from "./read";
import type { CtxReq } from "./route";

// 接入人管子接入 (#1241): 带 register 的令牌只管自己接进来的 (child.parent === 自己), 改名字, 范围, 权限; 账号会话的 PATCH /ctx-grants/{id} 不变
const DELEGATE = "agent.grant.delegate" as const;
const KEYS = new Set(["name", "scope", "perms"]);
const ERR_NO_CHILD = "没有这把子接入: 只能管你自己接进来的";

type DelegateIn = GrantPoints[typeof DELEGATE]["in"];
type DelegateOut = GrantPoints[typeof DELEGATE]["out"];

const live = (g: CtxGrant, now: number) => g.expires > now;
const childOf = (caller: CtxGrant, g: CtxGrant | null, now: number): g is CtxGrant => !!g && g.parent === caller.id && g.uid === caller.uid && live(g, now);

/** 内层范围是否在外层之内: 同一层同 id; 外层更大时内层的项目 / 域 / 群要落在外层里; 议题范围只能原样给。 */
export function scopeWithin(core: Core, inner: CtxScope, outer: CtxScope): boolean {
  if (outer.kind === "room") return inner.kind === "room" && inner.channel === outer.channel && (outer.topic === undefined || inner.topic === outer.topic);
  if (inner.kind === "room") return inScope(core, outer, inner.channel);
  if (inner.kind === outer.kind) return inner.id === outer.id;
  if (outer.kind === "domain") return false;
  const projectOf = (s: Exclude<CtxScope, { kind: "room" }>) => (s.kind === "project" ? s.id : s.kind === "domain" ? core.projects.domain(domainOf(s))?.project : undefined);
  if (inner.kind === "workspace") return false;
  const project = projectOf(inner);
  if (!project) return false;
  if (outer.kind === "project") return inner.kind === "domain" && project === outer.id;
  return core.projects.project(project)?.workspace === outer.id;
}

/** 切点 agent.grant.delegate 的 core: 调用的令牌有 register, 被改的是它接进来的子接入而不是它自己, 新权限是它的子集, 新范围在它范围内。 */
export const delegateCore =
  (core: Core) =>
  async (x: DelegateIn): Promise<DelegateOut> => {
    if (x.grant.id === x.caller.id) return { allow: false, reason: ERR_DELEGATE_SELF };
    if (!x.caller.perms.includes("register")) return { allow: false, reason: ERR_REGISTER_PERM };
    if (x.grant.parent !== x.caller.id) return { allow: false, reason: ERR_NO_CHILD };
    if (x.perms && !x.perms.every((p) => x.caller.perms.includes(p))) return { allow: false, reason: ERR_DELEGATE_PERMS };
    if (x.scope && !scopeWithin(core, x.scope, x.caller.scope)) return { allow: false, reason: ERR_DELEGATE_SCOPE };
    return { allow: true };
  };

function permsOf(v: unknown): CtxPerm[] {
  if (!Array.isArray(v) || !v.length || !v.every((p) => typeof p === "string" && (CTX_PERMS as readonly string[]).includes(p))) throw bad("perms 要是非空的权限名数组");
  return [...new Set(v as CtxPerm[])];
}

/** GET /ctx/grants: 自己接进来的, 还没过期的子接入。 */
export function children(c: CtxReq): Response {
  if (!c.grant.perms.includes("register")) throw new ApiFail(403, CODE_FORBIDDEN, ERR_REGISTER_PERM);
  const now = Date.now();
  const grants = c.core.ctx.store.grants(c.grant.uid).filter((g) => childOf(c.grant, g, now));
  return json({ grants } satisfies CtxChildren);
}

/** PATCH /ctx/grants/{id}: 先过切点 agent.grant.delegate, 再走账号会话同一套改法 (重名, 权限收窄, 范围可见与审计)。 */
export async function setChild(c: CtxReq): Promise<Response> {
  const id = decodeURIComponent(c.params[0] ?? "");
  const now = Date.now();
  const raw = await readJson(c.req);
  const p = (typeof raw === "object" && raw !== null && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>;
  const keys = Object.keys(p);
  if (!keys.length || !keys.every((k) => KEYS.has(k))) throw bad(ERR_DELEGATE_KEYS);
  const found = c.core.ctx.store.grant(id);
  const g = found && (found.id === c.grant.id || childOf(c.grant, found, now)) ? found : null;
  if (!g) throw new ApiFail(404, CODE_NOT_FOUND, ERR_NO_CHILD);
  const scope = "scope" in p ? scopeArg(p.scope) : undefined;
  const perms = "perms" in p ? permsOf(p.perms) : undefined;
  const ok = await aop.run(c.core, DELEGATE, { caller: c.grant, grant: g, ...(scope ? { scope } : {}), ...(perms ? { perms } : {}) }, delegateCore(c.core));
  if (!ok.allow) throw new ApiFail(403, CODE_FORBIDDEN, ok.reason ?? ERR_DELEGATE_SELF);
  return json({ grant: await applyGrantPatch(c.core, g, c.grant.uid, p) });
}
