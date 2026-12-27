import { bridgeGrantOf, ctxBridgesOf, type CtxGrant } from "@hx-aioa/protocol";
import { CODE_FORBIDDEN } from "../constants";
import { ApiFail, json } from "../http";
import { errCtxPermMissing } from "./constants";
import type { CtxReq } from "./route";

// 桥接 Agent 监控 (#998 片5): 有 dispatch 的令牌列出颁发人调度出去的桥接 Agent (没过期的), 状态按 ctxBridgeState 判; 只读, 不碰网关
// 合成是协议 ctxBridgesOf (#2014), 读副本用人员池镜像的 bridges 照同一份代码答
const PERM = "dispatch";
const BRIDGE_KIND = "cloud-user";

const watched = (g: CtxGrant, now: number) => g.kind === BRIDGE_KIND && !!g.target && g.expires > now && g.scope.kind === "room";

export async function bridges(c: CtxReq): Promise<Response> {
  if (!c.grant.perms.includes(PERM)) throw new ApiFail(403, CODE_FORBIDDEN, errCtxPermMissing(PERM));
  const now = Date.now();
  const mine = c.core.ctx.store.grants(c.grant.uid).filter((g) => watched(g, now));
  // #1199: 一条语句取完各自最近一回合, 不再每把令牌一条
  const last = c.core.ctx.store.bridgeLatestMany(mine.map((g) => g.id));
  return json(ctxBridgesOf(mine.map((g) => bridgeGrantOf(g, last.get(g.id) ?? null)), now));
}
