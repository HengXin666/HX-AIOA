import { MENTION_AGENT_PREFIX, SOURCE_TYPE_USER, USER_SOURCE_PREFIX, ctxMention, isLedgerRoom, ledgerRoomOf, parseLedgerArchive, parseLedgerEvidence, parseLedgerRegister, parseLedgerReview, type Binding, type BindingEvent } from "@hx-aioa/protocol";
import { messageInput } from "../api-events";
import { canRead, ownAccount } from "../api-chats";
import { aop } from "../aop/run";
import { refOf } from "../chat";
import { CODE_BAD_REQUEST, CODE_FORBIDDEN, CODE_NOT_FOUND, OWNER_NAME } from "../constants";
import type { Core, ReqCtx } from "../core";
import { deployOwner } from "../deploy-caps";
import { ApiFail, json, readJson } from "../http";
import { reviewDue } from "../hxoa/push-dispatch";
import { hintRoute } from "../rules/engine";
import type { BindingStep } from "./binding-store";
import { ledgerRowOf } from "./ledger";

// 全局盘面的写接口 (#2622, docs/api/topics.md): 主人手工登记, 验收 (通过 / 打回), 补证据, 归档; 只在主人点的时候写, 不轮询
const ERR_OWNER = "只有主人能登记和验收";
const ERR_NO_ROW = "没有这句原话, 或你看不到它";
const ROUTE_ROOM = hintRoute("room", "群聊");
const ROUTE_SELF = hintRoute("quiet", "本人发送");

function owner(c: ReqCtx): string {
  const uid = deployOwner(c.who) ? ownAccount(c) : undefined;
  if (!uid) throw new ApiFail(403, CODE_FORBIDDEN, ERR_OWNER);
  return uid;
}

async function body<T>(c: ReqCtx, parse: (v: unknown) => T | string): Promise<T> {
  const v = parse(await readJson(c.req));
  if (typeof v === "string") throw new ApiFail(400, CODE_BAD_REQUEST, v);
  return v;
}

/** 主人的显示名 (登记与 hxoa 派活上报的原话署名)。 */
export const nameOf = (core: Core, uid: string) => {
  const u = core.users.get(uid);
  return u?.display || u?.name || OWNER_NAME;
};

// 登记的行只有登记的主人能动; 群里的行要读得到那个群
function existing(c: ReqCtx, uid: string, room: string, seq: number): Binding {
  const ok = isLedgerRoom(room) ? room === ledgerRoomOf(uid) : canRead(c.core, c.who, room);
  const b = ok ? c.core.chats.bindings.get(room, seq) : undefined;
  if (!b) throw new ApiFail(404, CODE_NOT_FOUND, ERR_NO_ROW);
  return b;
}

/** POST /api/v1/bindings: 主人手工登记一句 (hxoa 派的活不经群消息), 放在主人自己的虚拟群 ledger:<uid>, seq 取登记时刻 (撞了往后挪)。 */
export async function registerBinding(c: ReqCtx): Promise<Response> {
  const uid = owner(c);
  const x = await body(c, parseLedgerRegister);
  const room = ledgerRoomOf(uid);
  const now = Date.now();
  let seq = now;
  while (c.core.chats.bindings.get(room, seq)) seq += 1;
  const ev: BindingEvent = { kind: "register", text: x.text, name: nameOf(c.core, uid), agents: x.agents, issues: x.issues, prs: x.prs, ...(x.entry ? { entry: x.entry } : {}), shots: x.shots, at: now };
  return json(await ledgerRowOf(c.core, uid, c.core.chats.bindings.apply(room, seq, ev)));
}

/** POST /api/v1/bindings/review: 通过推进到验收格; 打回不退阶段, 留一句话并经切点 topic.ledger.review 回给执行者。 */
export async function reviewBinding(c: ReqCtx): Promise<Response> {
  const uid = owner(c);
  const x = await body(c, parseLedgerReview);
  existing(c, uid, x.room, x.seq);
  const steps: BindingStep[] = [];
  const b = c.core.chats.bindings.apply(x.room, x.seq, { kind: "review", verdict: x.verdict, ...(x.note ? { note: x.note } : {}), by: uid, at: Date.now() }, steps);
  if (steps.length && x.verdict === "reject") await reviewed(c.core, { binding: b, by: uid });
  if (steps.length && x.verdict === "reject" && b.dispatch) reviewDue(c.core, b.dispatch.conn);
  return json(await ledgerRowOf(c.core, uid, b));
}

/** POST /api/v1/bindings/evidence: 补入口或截图; 被打回的行有了新证据就回到待验收。 */
export async function evidenceBinding(c: ReqCtx): Promise<Response> {
  const uid = owner(c);
  const x = await body(c, parseLedgerEvidence);
  existing(c, uid, x.room, x.seq);
  const b = c.core.chats.bindings.apply(x.room, x.seq, { kind: "evidence", ...(x.entry ? { entry: x.entry } : {}), shots: x.shots, at: Date.now() });
  return json(await ledgerRowOf(c.core, uid, b));
}

/** POST /api/v1/bindings/archive: 归档或取消归档; 归档的行默认不在总账列表与计数里。 */
export async function archiveBinding(c: ReqCtx): Promise<Response> {
  const uid = owner(c);
  const x = await body(c, parseLedgerArchive);
  existing(c, uid, x.room, x.seq);
  const b = c.core.chats.bindings.apply(x.room, x.seq, { kind: "archive", archived: x.archived, at: Date.now() });
  return json(await ledgerRowOf(c.core, uid, b));
}

// 执行者名字换成 @ 目标: 主人的外接令牌按名字, 群里接入的 Agent 按名字
function mentionsOf(core: Core, b: Binding, uid: string): string[] {
  const now = Date.now();
  const grants = core.ctx.store.grants(uid).filter((g) => g.expires > now && b.agents.includes(g.name));
  const keyed = (core.chats.chat(b.room)?.agents ?? []).filter((a) => b.agents.includes(a.name));
  return [...new Set([...grants.map((g) => ctxMention(g.id)), ...keyed.map((a) => MENTION_AGENT_PREFIX + a.keyId)])];
}

/** 切点 topic.ledger.review 的 core: 群里派的活被打回时, 以主人身份在原话下回一条 "@执行者 打回: 一句话"; 登记的活与原话已不在的不发。 */
export async function rejectReply(core: Core, x: { binding: Binding; by: string }): Promise<{ posted: boolean }> {
  const b = x.binding;
  const note = b.review?.verdict === "reject" ? b.review.note : undefined;
  if (!note || isLedgerRoom(b.room) || !core.chats.chat(b.room)) return { posted: false };
  const said = await core.store.bySeq(b.seq);
  const input = messageInput({ text: `${b.agents.map((a) => `@${a} `).join("")}打回: ${note}` });
  if (typeof input === "string") return { posted: false };
  input.channel = b.room;
  if (said && !said.deleted && said.channel === b.room) input.reply = refOf(said);
  const mentions = mentionsOf(core, b, x.by);
  if (mentions.length) input.mentions = mentions;
  const source = { id: USER_SOURCE_PREFIX + x.by, name: nameOf(core, x.by), type: SOURCE_TYPE_USER };
  await core.pipeline.fromInput(input, { source, by: x.by }, core.rooms.shared(b.room) ? ROUTE_ROOM : ROUTE_SELF);
  return { posted: true };
}

const reviewed = (core: Core, x: { binding: Binding; by: string }) => aop.run(core, "topic.ledger.review", x, (y) => rejectReply(core, y));
