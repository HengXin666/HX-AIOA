import { bridgeBusy, type CtxGrant } from "@hx-aioa/protocol";
import { json, readJson } from "../http";
import { sweepStale } from "./bridge-anchor";
import { serviceOf } from "./dispatch";
import { liveBridges } from "./pool";
import type { CtxReq } from "./route";

// 存量污染接入体检 (#2107): 不靠调度方记名单, 服务端逐把判颁发人的群范围桥接; GET 只列, POST 标需重接, 带 revoke 一并收回
async function sweep(c: CtxReq, mode: "list" | "mark" | "revoke"): Promise<Response> {
  serviceOf(c.core, c.grant);
  const now = Date.now();
  const busy = new Set(liveBridges(c.core, c.grant.uid, now).filter((x) => bridgeBusy(x.b)).map((x) => x.g.id));
  const stale = await sweepStale(c.core, c.grant.uid, mode, (g: CtxGrant) => busy.has(g.id), now);
  return json({ stale });
}

/** GET /ctx/agents/stale: 只列出不能再用的接入与原因, 不写。 */
export const staleList = (c: CtxReq): Promise<Response> => sweep(c, "list");

/** POST /ctx/agents/stale: 标需重接; 带 {"revoke": true} 一并收回 (回合真在跑的不动)。 */
export async function staleSweep(c: CtxReq): Promise<Response> {
  const b = (await readJson(c.req).catch(() => ({}))) as { revoke?: unknown };
  return sweep(c, b?.revoke === true ? "revoke" : "mark");
}
