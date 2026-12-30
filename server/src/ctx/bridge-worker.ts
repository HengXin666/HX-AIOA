import { PATH_CTX_DISPATCH_BRIDGE, ctxSourceId, type CtxDispatchBridged } from "@hx-aioa/protocol";
import { aop } from "../aop/run";
import { gwJobRun, parseGwHits, withGwJob, withGwPosts, type GwJob } from "../cloud-agent/gw-prefetch";
import { CODE_BAD_REQUEST, CODE_CONFLICT, CODE_FORBIDDEN, CODE_NOT_FOUND, POST } from "../constants";
import { ApiFail, json, readJson } from "../http";
import { HEADER_GW_LATER, HEADER_GW_PLAN, type HubStub } from "./agents-route";
import { errCtxPermMissing } from "./constants";
import { bridgeCore, bridgeUndo, dedupeAgain, dedupeSend, parseBridge, type BridgeUndo } from "./dispatch";
import { passGate } from "./dispatch-gate";
import { deliver } from "./grants-api";
import { wsLanded } from "./pool";
import { guardedReader, roomDenied } from "./read";
import type { CtxReq } from "./route";

// 调度接入 (#893) 的新开对话投递 (#1681): Worker 交来的请求里 Hub 只做短读写, 等网关建对话与收第一条在 Worker 里等, 投完再短送回 Hub 记账
export const HEADER_GW_JOB = "X-Aioa-Gw-Job";
const ON = "1";
const PERM = "dispatch";
const JSON_TYPE = "application/json";
const ERR_JOB = "投递回执不对";
const ERR_GONE = "刚颁的桥接令牌已不在 (吊销或过期), 没有记送达";

type Job = GwJob & { by: string; grant: string; gateway: string; agentId: string; key?: string; undo: BridgeUndo; result: CtxDispatchBridged };

/** POST /ctx/dispatch-bridge: 不是 Worker 交来的照原路一次做完; Worker 交来的在收活作用域里跑, 投递交回 Worker; 回执一拍记送达或收回。 */
export async function dispatchBridge(c: CtxReq): Promise<Response> {
  if (c.req.headers.get(HEADER_GW_LATER) === ON) return settle(c);
  const { cid, ...req } = parseBridge(await readJson(c.req));
  if (!c.grant.perms.includes(PERM)) throw new ApiFail(403, CODE_FORBIDDEN, errCtxPermMissing(PERM));
  // 调度令牌自己读不到的群不能往里接人 (同读接口过 agent.read.guard)
  if (!(await guardedReader(c)).sees(req.room)) throw roomDenied();
  // 急停与预算熔断 (#2424): 拦下不接, 409 带原因
  const stop = await passGate(c.core, { uid: c.grant.uid, exit: "dispatch.bridge", by: ctxSourceId(c.grant.id), room: req.room, ...(req.topic ? { topic: req.topic } : {}), to: req.name });
  if (stop) throw new ApiFail(409, CODE_CONFLICT, stop);
  // 幂等 (#998): 同一令牌同一 cid 只接一次, 超时重跑不再颁令牌, 不再送接入说明; 一次接入里改令牌只改内存, 末了每把写一次行 (#1626)
  const key = cid ? `${c.grant.id}\nbridge\n${cid}` : undefined;
  const run = () => dedupeSend<CtxDispatchBridged>(key, () => c.core.ctx.store.batchGrants(() => aop.run(c.core, "ctx.dispatch.bridge", { grant: c.grant, req }, bridgeCore(c.core, c.url))).then((out) => wsLanded(c.core, req, out)));
  if (c.req.headers.get(HEADER_GW_PLAN) !== ON) return json(await run());
  const { out, job, undo } = await withGwJob(run);
  if (!job) return json(out);
  const res = json({ job: { ...job, by: c.grant.id, grant: out.grant.id, gateway: req.gateway, agentId: req.agentId, ...(key ? { key } : {}), undo: undo as BridgeUndo, result: out } satisfies Job });
  res.headers.set(HEADER_GW_JOB, ON);
  return res;
}

/** 回执: 投递原文在作用域里重放, 照原路记送达 (记对话, 发送登记, 盯梢); 没投成照原路收回令牌, 改回移组改名, 额度用完记下。 */
async function settle(c: CtxReq): Promise<Response> {
  const b = (await readJson(c.req)) as { job?: Job; hits?: unknown };
  const job = b.job;
  if (!job || job.by !== c.grant.id || typeof job.grant !== "string" || typeof job.text !== "string" || !job.undo || !job.result) throw new ApiFail(400, CODE_BAD_REQUEST, ERR_JOB);
  const g = c.core.ctx.store.grant(job.grant);
  if (!g || g.uid !== c.grant.uid) throw new ApiFail(404, CODE_NOT_FOUND, ERR_GONE);
  const posts = parseGwHits({ hits: b.hits });
  const fail = bridgeUndo(c.core, c.grant, job, job.undo);
  return json(
    await dedupeAgain(job.key, async () => {
      const grant = g.delivered ? g : await withGwPosts(posts, () => c.core.ctx.store.batchGrants(() => deliver({ core: c.core, url: c.url }, g, job.text))).catch(fail);
      return { ...job.result, grant };
    }),
  );
}

/** Worker 侧: 调度接入先交 Hub; 回了投递活就在 Worker 里投完 (等网关), 原文带回 Hub 记账, 回执原样给调用方。 */
export async function bridgeViaWorker(hub: HubStub, req: Request, url: URL, headers: Headers, net: typeof fetch = fetch): Promise<Response | null> {
  if (req.method !== POST || url.pathname !== PATH_CTX_DISPATCH_BRIDGE) return null;
  const ask = new Headers(headers);
  ask.set(HEADER_GW_PLAN, ON);
  const first = await hub.fetch(new Request(req, { headers: ask }));
  if (first.headers.get(HEADER_GW_JOB) !== ON) return first;
  const { job } = (await first.json()) as { job: GwJob };
  const hits = await gwJobRun(job, net);
  const h = new Headers(headers);
  h.delete("Content-Length");
  h.set(HEADER_GW_LATER, ON);
  h.set("Content-Type", JSON_TYPE);
  return hub.fetch(new Request(url, { method: POST, headers: h, body: JSON.stringify({ job, hits }) }));
}
