import { PATH_CTX_GRANT_RELINK, PATH_CTX_GRANT_RESEND, RESEND_NONE, RESEND_PAUSED, RELINK_PENDING, RELINK_WHY, relinkFailText, type CtxGrant, type CtxGrantRelinked, type CtxGrantRelinkReq } from "@hx-aioa/protocol";
import { senderUid } from "../bots";
import { CODE_CONFLICT, CODE_FORBIDDEN, CODE_NOT_FOUND, POST } from "../constants";
import { ROOM, type Core, type ReqCtx, type Route, route } from "../core";
import { eventText } from "../event-text";
import { ApiFail, json } from "../http";
import { bad, body, idParam, uidOf } from "../projects/access";
import { groupOf } from "../store";
import { anchorOf, anchored, keyOf, markStale, offAnchor, OffAnchor } from "./bridge-anchor";
import { initOrigin } from "./bridge-init";
import { forwardMention, resetBridge } from "./grant-points";
import { attachedFiles } from "./supplement";
import { dispatchPaused, dropHold, mentionHold } from "./dispatch-gate";

// @ 时自动重接 (#2415): 群范围桥接的接入说明对话丢了或标过需重接时, 人 @ 它不再丢消息让人去跑命令; 服务端照重置接入的路 (切点 agent.bridge.reset:
// 收回旧令牌换新令牌, 同一网关账号新开对话直送接入说明, 记新 anchor) 重接, 调用方再把这条 @ 送进新对话。令牌 id 不变, 这条 @ 的投递状态与成员行跟着走。
// 只有重接本身没成才给人看一句人话 (relinkFailText), 标需重接, 两端在投递状态上给 "重接" 按钮 (POST /ctx-grants/{id}/relink)。
const ERR_GONE = "外接令牌不存在";
const ERR_WHO = "只有发这条消息的人或接入它的人能重接";
const ERR_MSG = "这条消息不在这个群或没有 @ 它";
const ERR_WHO_RESEND = "只有主人, 发这条消息的人或接入它的人能重发";
const errText = (e: unknown): string => (e instanceof Error ? e.message : String(e));
const inflight = new Map<string, Promise<CtxGrant>>();

/** 送活进的上游对话 (同 CtxService.forward 非范围令牌的 to): 接了账号带账号, 记了对话带对话。 */
const toOf = (g: CtxGrant): { accountId?: string; projectId?: string } => ({ ...(g.target?.accountId ? { accountId: g.target.accountId } : {}), ...(g.target?.projectId ? { projectId: g.target.projectId } : {}) });

/** 这把令牌要不要先重接: 群范围桥接, 进的不是接入说明送到的对话 (丢了, 换过, 标过需重接); 要给原因, 不要给 ""。 */
export function relinkDue(g: CtxGrant): string {
  return anchored(g) ? offAnchor(g, keyOf(toOf(g))) : "";
}

/** 右栏与成员页 (#2415): 报到了的群范围桥接接入失效时给 relink 一句人话, 两端照 ctxOnlineOf 画成需重接, 不写在线待命。 */
export function relinkOf(g: CtxGrant): { relink?: string } {
  if (!g.joined || !anchored(g)) return {};
  const a = anchorOf(g);
  return g.stale || a === undefined || (g.target!.projectId !== undefined && g.target!.projectId !== a) ? { relink: RELINK_PENDING } : {};
}

// grants-api 与 dispatch 经 topic-release 又引回 service: 动态导入免得互相引用
async function relinkOnce(core: Core, g: CtxGrant, why: string): Promise<CtxGrant> {
  const [{ resetCore }, { storedBase }] = await Promise.all([import("./grants-api"), import("./dispatch")]);
  const base = initOrigin.base || (storedBase(core.ctx.store.sql) ?? "");
  try {
    if (!g.target?.accountId) throw new Error(RELINK_WHY.account);
    if (!base) throw new Error(RELINK_WHY.base);
    const now = Date.now();
    const out = await resetBridge(core, { grant: g, by: g.uid, base, now }, (x) => resetCore({ core, url: new URL(base) }, x.grant, x.now));
    console.info(`@ 时自动重接 ${g.id} (${g.name}): ${why}`);
    return out.grant;
  } catch (e) {
    markStale(core, g.id, why);
    throw new OffAnchor(why, relinkFailText(g.name, errText(e)));
  }
}

/**
 * 送活前 (切点 agent.mention.forward 的 core 调): 要重接就照重置接入的路重接并回重接后的令牌, 同一把同时只重接一次 (并发的 @ 等同一次);
 * 不用重接回现在的令牌; 重接没成抛 OffAnchor (人话原因), 调用方按送达失败落定。
 */
export async function relinkLost(core: Core, g: CtxGrant): Promise<CtxGrant> {
  const cur = core.ctx.store.grant(g.id) ?? g;
  const why = relinkDue(cur);
  if (!why) return cur;
  const had = inflight.get(g.id);
  if (had) return had;
  const run = relinkOnce(core, cur, why).finally(() => inflight.delete(g.id));
  inflight.set(g.id, run);
  return run;
}

/** POST /ctx-grants/{id}/relink: 投递状态上的 "重接" 按钮; 发这条 @ 的人或接入人点, 这条 @ 重走转发切点 (转发前自动重接), 回结果。 */
async function relinkRoute(c: ReqCtx): Promise<Response> {
  const uid = uidOf(c);
  const g = c.core.ctx.store.grant(idParam(c));
  if (!g) throw new ApiFail(404, CODE_NOT_FOUND, ERR_GONE);
  const req = (await body(c)) as Partial<CtxGrantRelinkReq>;
  if (typeof req.channel !== "string" || typeof req.seq !== "number") throw bad(ERR_MSG);
  const ev = await c.core.store.bySeq(req.seq);
  if (!ev || ev.deleted || groupOf(ev) !== req.channel) throw bad(ERR_MSG);
  const by = senderUid(c.core, ev) ?? "";
  if (uid !== g.uid && uid !== by) throw new ApiFail(403, CODE_FORBIDDEN, ERR_WHO);
  initOrigin.base ||= c.url.origin;
  const files = await attachedFiles(c.core, ev);
  await forwardMention(c.core, { grant: c.core.ctx.store.grant(g.id) ?? g, channel: req.channel, seq: req.seq, by, text: eventText(ev), ...(files.length ? { files } : {}) });
  const row = c.core.ctx.store.bridgeOf(g.id, req.seq);
  const out: CtxGrantRelinked = row?.state === "failed" ? { ok: false, reason: row.reason } : { ok: true };
  return json(out);
}

/** POST /ctx-grants/{id}/resend (#2605): 急停或预算拦下的 @ 上的 "重发"; 主人, 发这条的人或接入人点; 急停还开着 409, 没被拦下 409; 否则清掉内存那份, 重走转发切点 (再过门, 放行就转发并盖掉拦下行)。 */
async function resendRoute(c: ReqCtx): Promise<Response> {
  const uid = uidOf(c);
  const g = c.core.ctx.store.grant(idParam(c));
  if (!g) throw new ApiFail(404, CODE_NOT_FOUND, ERR_GONE);
  const req = (await body(c)) as Partial<CtxGrantRelinkReq>;
  if (typeof req.channel !== "string" || typeof req.seq !== "number") throw bad(ERR_MSG);
  const ev = await c.core.store.bySeq(req.seq);
  if (!ev || ev.deleted || groupOf(ev) !== req.channel) throw bad(ERR_MSG);
  const by = senderUid(c.core, ev) ?? "";
  if (uid !== g.uid && uid !== by && uid !== c.core.users.ownerId()) throw new ApiFail(403, CODE_FORBIDDEN, ERR_WHO_RESEND);
  if (await dispatchPaused(c.core)) throw new ApiFail(409, CODE_CONFLICT, RESEND_PAUSED);
  if (!c.core.ctx.store.bridgeOf(g.id, req.seq)?.hold && !mentionHold(g.id, req.seq)) throw new ApiFail(409, CODE_CONFLICT, RESEND_NONE);
  dropHold(g.id, req.seq);
  initOrigin.base ||= c.url.origin;
  const files = await attachedFiles(c.core, ev);
  await forwardMention(c.core, { grant: g, channel: req.channel, seq: req.seq, by, text: eventText(ev), ...(files.length ? { files } : {}) });
  c.core.ctx.told?.({ gid: g.id, room: req.channel, seq: req.seq });
  const row = c.core.ctx.store.bridgeOf(g.id, req.seq);
  const out: CtxGrantRelinked = row?.state === "failed" ? { ok: false, reason: row.reason } : { ok: true };
  return json(out);
}

export const CTX_RELINK_ROUTES: Route[] = [route(POST, PATH_CTX_GRANT_RELINK, ROOM, relinkRoute), route(POST, PATH_CTX_GRANT_RESEND, ROOM, resendRoute)];
