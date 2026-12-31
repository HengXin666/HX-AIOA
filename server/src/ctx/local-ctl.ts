import { AGENT_INBOX_MAX, FRAME_CTL, parseCtl, type AgentCtl, type AgentCtlFrame, type CtxCtlResult, type CtxGrant } from "@hx-aioa/protocol";
import { aop } from "../aop/run";
import { CODE_CONFLICT, CODE_FORBIDDEN, CODE_NOT_FOUND } from "../constants";
import type { Core } from "../core";
import { ApiFail, json, readJson } from "../http";
import { attOf, sendFrame } from "../sockets";
import { errCtxPermMissing } from "./constants";
import { listenTag } from "./listen";
import { localState, saveLocal } from "./local-status";
import { bad } from "./read";
import type { CtxReq } from "./route";

// 取消 / 续跑 (#2419): 指令进目标令牌的信箱 (令牌行, 一条指令一次写), 在线的 ctx listen 马上推, 离线的连上时补投; 回 ack (POST /ctx/status) 才出信箱
const DENY_KIND = "只能发给本地 Agent";
const DENY_OWNER = "只能发给同一接入人的本地 Agent";
const isLocal = (g: CtxGrant): boolean => g.kind === "local" && !g.target && !g.shadowOf;

/** 目标: 令牌 id, 或颁发人名下没过期的同名本地令牌 (同名多把时取最近接入的)。 */
export function ctlTarget(core: Core, uid: string, to: string, now = Date.now()): CtxGrant | null {
  const byId = core.ctx.store.grant(to);
  if (byId?.uid === uid) return byId;
  return core.ctx.store.grants(uid).filter((g) => g.name === to && g.expires > now && isLocal(g)).sort((a, b) => (b.joined ?? 0) - (a.joined ?? 0))[0] ?? null;
}

/** 切点 agent.local.ctl 的服务端 core: 只发给同一颁发人的本地令牌; 生成帧 (id 唯一, 带发令人)。 */
export function ctlCore(x: { by?: CtxGrant; to?: CtxGrant; ctl: AgentCtl }, now = Date.now()): { frame?: AgentCtlFrame; deny?: string } {
  if (!x.to || !isLocal(x.to)) return { deny: DENY_KIND };
  if (x.by && x.by.uid !== x.to.uid) return { deny: DENY_OWNER };
  return { frame: { t: FRAME_CTL, id: crypto.randomUUID(), ctl: x.ctl, at: now, by: x.by?.id ?? "" } };
}

// Agent 本人的 listen 长连: relay 副本与 Worker 代等长轮询的连接 (只认触发包) 不推
const listeners = (core: Core, gid: string): WebSocket[] => (core.ctx.host?.getWebSockets(listenTag(gid)) ?? []).filter((ws) => attOf(ws).relay !== true && attOf(ws).held !== true);

/**
 * 投进本地 Agent 的信箱并推给在线的 listen; 信箱满了 (AGENT_INBOX_MAX) 先丢最早的。返回推到了几条连接与信箱长度。
 * 给 L3 协作线程复用: 线程消息走同一个投递 (在线推, 离线补投, ack 前不出信箱)。
 */
export function localDeliver(core: Core, gid: string, frame: AgentCtlFrame): { delivered: number; inbox: number } {
  const g = core.ctx.store.grant(gid);
  if (!g) return { delivered: 0, inbox: 0 };
  const inbox = [...(g.local?.inbox ?? []), frame].slice(-AGENT_INBOX_MAX);
  saveLocal(core, gid, localState(core, g), inbox);
  const socks = listeners(core, gid);
  for (const ws of socks) sendFrame(ws, frame);
  return { delivered: socks.length, inbox: inbox.length };
}

/** listen 连上 (含 Worker 代等的那条) 时补投信箱里没回执的指令, 按下发先后。 */
export function replayInbox(core: Core, ws: WebSocket, g: CtxGrant): number {
  const inbox = core.ctx.store.grant(g.id)?.local?.inbox ?? [];
  for (const f of inbox) sendFrame(ws, f);
  return inbox.length;
}

/** POST /ctx/ctl {to, ctl}: 给同一接入人的本地 Agent 发取消 / 续跑; 要 dispatch 权限。 */
export async function ctlRoute(c: CtxReq): Promise<Response> {
  if (!c.grant.perms.includes("dispatch")) throw new ApiFail(403, CODE_FORBIDDEN, errCtxPermMissing("dispatch"));
  const req = parseCtl(await readJson(c.req));
  if (typeof req === "string") throw bad(req);
  const to = ctlTarget(c.core, c.grant.uid, req.to);
  if (!to) throw new ApiFail(404, CODE_NOT_FOUND, `找不到本地 Agent: ${req.to}`);
  const out = await aop.run(c.core, "agent.local.ctl", { by: c.grant, to, ctl: req.ctl }, async (x) => ctlCore(x));
  if (!out.frame) throw new ApiFail(409, CODE_CONFLICT, out.deny ?? DENY_KIND);
  const r = localDeliver(c.core, to.id, out.frame);
  return json({ id: out.frame.id, to: to.name, delivered: r.delivered > 0, inbox: r.inbox } satisfies CtxCtlResult);
}
