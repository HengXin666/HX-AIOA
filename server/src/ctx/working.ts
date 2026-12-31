import { CTX_WORKING_TTL_S, type CtxWorkingResult } from "@hx-aioa/protocol";
import { CODE_FORBIDDEN } from "../constants";
import { ApiFail, json, readJson } from "../http";
import { errCtxPermMissing } from "./constants";
import { bad, roomDenied } from "./read";
import type { CtxReq } from "./route";
import { CtxReader } from "./view";
import { workingCompat } from "./local-status";

/** POST /ctx/working {room, on?}: 续期或清除处理中, 要 read 权限且群可见。 */
export async function working(c: CtxReq): Promise<Response> {
  const b = ((await readJson(c.req)) ?? {}) as Record<string, unknown>;
  if (typeof b.room !== "string" || !b.room) throw bad("room 必填");
  if (b.on !== undefined && typeof b.on !== "boolean") throw bad("on 需为 true 或 false");
  if (!c.grant.perms.includes("read")) throw new ApiFail(403, CODE_FORBIDDEN, errCtxPermMissing("read"));
  if (!new CtxReader(c.core, c.grant).sees(b.room)) throw roomDenied();
  const on = b.on !== false;
  await c.core.ctx.working(c.grant, b.room, on);
  workingCompat(c.core, c.grant, on);
  return json({ ok: true, ttl: on ? CTX_WORKING_TTL_S : 0 } satisfies CtxWorkingResult);
}
