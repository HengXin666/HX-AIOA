import { SETTING_DISPATCH_PAUSED, type CtxIdleRound } from "@hx-aioa/protocol";
import { CODE_BAD_REQUEST, CODE_FORBIDDEN, CODE_RATE_LIMITED, ERR_RATE } from "../constants";
import { ApiFail, json } from "../http";
import { errCtxPermMissing } from "./constants";
import { IDLE_LOG_KEY, idleRound } from "./idle-run";
import type { CtxReq } from "./route";

// 无人干活对账的送达簿与手动触发 (#1918): 读最近几轮送了什么发给谁; 当场跑一轮 (force 跳过 3 小时去重), 回这一轮
const PERM = "dispatch";
const RATE_KEY = "idle:";
const RUN_PER_MIN = 2;
const ERR_OWNER = "对账只看主人自己的群: 这把令牌不是主人颁发的";

function guard(c: CtxReq): void {
  if (!c.grant.perms.includes(PERM)) throw new ApiFail(403, CODE_FORBIDDEN, errCtxPermMissing(PERM));
  if (c.grant.uid !== c.core.users.ownerId()) throw new ApiFail(403, CODE_FORBIDDEN, ERR_OWNER);
}

/** GET /ctx/idle: 送达簿, 新的在前。 */
export async function idleLog(c: CtxReq): Promise<Response> {
  guard(c);
  return json({ rounds: (await c.core.config.storage.get<CtxIdleRound[]>(IDLE_LOG_KEY)) ?? [] });
}

/** POST /ctx/idle {force?}: 当场跑一轮对账, 以这把令牌的名字记进送达簿。 */
export async function idleRun(c: CtxReq): Promise<Response> {
  guard(c);
  if (!c.core.ctx.allow(RATE_KEY + c.grant.id, Date.now(), RUN_PER_MIN)) throw new ApiFail(429, CODE_RATE_LIMITED, ERR_RATE);
  const body = (await c.req.json().catch(() => ({}))) as { force?: unknown };
  return json({ round: await idleRound(c.core, c.core.config.storage, Date.now(), { by: c.grant.name, force: body.force === true }) });
}

/** POST /ctx/pause {paused}: 全局急停开关 (#2424), 同主人设置 dispatch.paused, 推 settings 帧同步两端; 回现在的状态。 */
export async function pauseSet(c: CtxReq): Promise<Response> {
  guard(c);
  const body = (await c.req.json().catch(() => ({}))) as { paused?: unknown };
  const r = await c.core.config.patchSettings({ [SETTING_DISPATCH_PAUSED]: body.paused === true ? true : null });
  if (typeof r === "string") throw new ApiFail(400, CODE_BAD_REQUEST, r);
  c.core.sockets.toV1Clients({ t: "settings", settings: r });
  return json({ paused: r[SETTING_DISPATCH_PAUSED] === true });
}
