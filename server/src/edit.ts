import { ctxSourceId, editedNext, type Envelope, type EventData, globMatch, PATH_CTX_EVENT_EDIT, PATH_EVENT_EDIT, POINT_MESSAGE_EDIT, type Scope, SOURCE_TYPE_USER } from "@hx-aioa/protocol";
import { canReadEv } from "./api-chats";
import { originOf } from "./api-events";
import { CODE_BAD_REQUEST, CODE_FORBIDDEN, CODE_NOT_FOUND, ERR_NO_RESOURCE, ERR_TOO_LONG, MAX_TEXT_LENGTH, PUT } from "./constants";
import { type Core, type Principal, ROOM, type ReqCtx, type Route, route } from "./core";
import { botTextMentions, wantsTextMentions } from "./bot-mentions";
import { aop } from "./aop/run";
import { errCtxPermMissing } from "./ctx/constants";
import { gone, roomDenied } from "./ctx/read";
import type { CtxReq } from "./ctx/route";
import { CtxReader } from "./ctx/view";
import { topicReach } from "./ctx/topic-scope";
import { ApiFail, json, readJson } from "./http";
import { eventText, textToEventData } from "./event-text";
import { groupOf } from "./store";

// 消息编辑 (#1033 片6): 只改正文, 原地改不换 seq (引用, 议题, 表情都还认它), 不重新 @ 也不再响铃; 改不改过切点 message.edit
const ERR_EDIT_DENIED = "只能编辑自己发的消息";
const ERR_EDIT_KIND = "这条消息不能编辑";
const ERR_EDIT_TEXT = "需要 text";
const SEND_SCOPE: Scope = "messages:send";

/** 切点 message.edit 的 core: 只放行作者, 正文原样。 */
export const editCore = async (x: { author: boolean; text: string }): Promise<{ allow: boolean; text?: string }> => ({ allow: x.author, text: x.text });

type Editor = { id: string; author: boolean };

function textIn(body: unknown): string {
  const t = body && typeof body === "object" ? (body as { text?: unknown }).text : undefined;
  if (typeof t !== "string" || !t.trim()) throw new ApiFail(400, CODE_BAD_REQUEST, ERR_EDIT_TEXT);
  if (t.length > MAX_TEXT_LENGTH) throw new ApiFail(400, CODE_BAD_REQUEST, ERR_TOO_LONG);
  return t;
}

// 改后的数据: 换标题与全文, 丢掉旧的 HTML 卡片, 级别, 附件等其余字段不动
function withText(data: EventData, text: string): EventData {
  const { html: _html, summary: _summary, title: _title, ...keep } = data;
  return { ...keep, ...textToEventData(text), severity: data.severity };
}

// 已判过能读; 先验消息与正文, 再过切点, 最后原地写回并推给收这条的连接
async function editAs(core: Core, ev: Envelope, grp: string, raw: unknown, editor: Editor, now: number): Promise<Envelope> {
  if (ev.deleted || ev.kind !== "event") throw new ApiFail(400, CODE_BAD_REQUEST, ERR_EDIT_KIND);
  const text = textIn(raw);
  const old = eventText(ev);
  const out = await aop.run(core, POINT_MESSAGE_EDIT, { room: grp, seq: ev.seq, editor: editor.id, author: editor.author, old, text }, editCore);
  if (!out.allow) throw new ApiFail(403, CODE_FORBIDDEN, ERR_EDIT_DENIED);
  const final = textIn({ text: out.text ?? text });
  if (final === old) return ev;
  const changed = { ...ev, data: withText(ev.data, final), edited: editedNext(ev.edited, old, now) } as Envelope;
  // Agent 改出的 "@名字" 同发送那一路认成真 @ (#1781, 切点 message.mention.text)
  const next = wantsTextMentions(changed) ? await botTextMentions(core, changed) : changed;
  await core.store.rewrite(next);
  core.sockets.toEvAudience(next, { t: "ev", ev: next }, true);
  return next;
}

// 作者比撤回严: 主人只认自己 (人) 发的, 不因为带 cid 就把 Agent 回帖算成自己的; 子号按账号, 群密钥按来源
function editorOf(core: Core, who: Principal, ev: Envelope): Editor {
  if (who.owner) {
    const id = core.users.ownerId() ?? "";
    return { id, author: ev.source.type === SOURCE_TYPE_USER && (ev.by ? ev.by === id : !!ev.cid) };
  }
  if (who.member) return { id: who.member.user.id, author: !!ev.by && ev.by === who.member.user.id };
  const id = originOf(core, who).source.id;
  return { id, author: who.key.scopes.includes(SEND_SCOPE) && ev.source.id === id };
}

// 群密钥不带 events:read 也能改自己群里的: 同发消息, 要 send 且群在它的范围里
function sees(core: Core, who: Principal, ev: Envelope, grp: string): boolean {
  if (canReadEv(core, who, ev)) return true;
  return !who.owner && !who.member && who.key.scopes.includes(SEND_SCOPE) && who.key.channels.some((p) => globMatch(p, grp));
}

const seqOf = (c: { params: string[] }): number => {
  const seq = Number.parseInt(decodeURIComponent(c.params[0] ?? ""), 10);
  if (!Number.isFinite(seq) || seq <= 0) throw new ApiFail(400, CODE_BAD_REQUEST, "seq 不合法");
  return seq;
};

/** 账号与群密钥: 读得到才算存在, 作者同撤回的口径。 */
export async function editMessage(core: Core, who: Principal, seq: number, raw: unknown, now = Date.now()): Promise<Envelope> {
  const ev = await core.store.bySeq(seq);
  const grp = ev ? groupOf(ev) : null;
  if (!ev || !grp || !sees(core, who, ev, grp)) throw new ApiFail(404, CODE_NOT_FOUND, ERR_NO_RESOURCE);
  return editAs(core, ev, grp, raw, editorOf(core, who, ev), now);
}

async function putEdit(c: ReqCtx): Promise<Response> {
  return json(await editMessage(c.core, c.who, seqOf(c), await readJson(c.req)));
}

export const EDIT_ROUTES: Route[] = [route(PUT, PATH_EVENT_EDIT, ROOM, putEdit)];

// 外接令牌版: 要 send 权限且群在令牌范围里 (同 ctx send), 作者是它的机器人身份 ctx:<令牌 id>
async function ctxEdit(c: CtxReq): Promise<Response> {
  const { core, grant: g } = c;
  if (!g.perms.includes("send")) throw new ApiFail(403, CODE_FORBIDDEN, errCtxPermMissing("send"));
  const seq = seqOf(c);
  const rd = new CtxReader(core, g, undefined, await topicReach(core, g));
  const ev = await core.store.bySeq(seq);
  const grp = ev ? groupOf(ev) : null;
  if (!ev || !grp) throw gone();
  if (!rd.sees(grp)) throw roomDenied();
  if (!await rd.msg(ev)) throw gone();
  const me = ctxSourceId(g.id);
  return json(await editAs(core, ev, grp, await readJson(c.req), { id: me, author: ev.source.id === me }, Date.now()));
}

export const CTX_EDIT_ROUTES: { method: string; path: string; op: string; run: (c: CtxReq) => Promise<Response> }[] = [{ method: PUT, path: PATH_CTX_EVENT_EDIT, op: "msg.edit", run: ctxEdit }];
