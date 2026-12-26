import { NOTICE_SOURCE_ICON, NOTICE_SOURCE_ID, NOTICE_SOURCE_NAME, SYSTEM_CHANNEL, SYSTEM_CHANNEL_TITLE, navHref, noticeTitle, selfChannel, type EventAction, type EventData, type EventInput, type LiveInfo, type MsgCard, type NavTarget, type NoticeLevel, type RouteInfo, type SourceRef } from "@hx-aioa/protocol";
import { aop } from "../aop/run";
import { messageInput } from "../api-events";
import type { Core } from "../core";
import { tombstoneOf } from "../recall";
import { hintRoute } from "../rules/engine";

// 系统提醒三档 (#1743): 各服务只说 "什么事, 哪一档", 发不发, 发到哪, 响不响都在切点 notice.emit 定
export type NoticeIn = {
  // 收件账号
  uid: string;
  // 原来源 (hxoa, GitHub 授权 ...): 只作标题前的标签, 发送者永远是 "通知"
  via: SourceRef;
  // 事件种类, 与 key 一起做去重键, 同一件事原地更新
  kind: string;
  level: NoticeLevel;
  text: string;
  title?: string;
  // 所属群; 不给就是收件人的收件箱
  room?: string;
  key?: string;
  // 撤掉同 kind + key 的那条 (处理完了, 恢复了)
  retract?: boolean;
  // 调用方建议的路由 (云 Agent 落定响一次, 实时通知); 不给按档
  route?: RouteInfo;
  open?: NavTarget;
  actions?: EventAction[];
  live?: LiveInfo;
  card?: MsgCard;
  at?: number;
  resolved?: boolean;
  by?: string;
};
export type NoticeOut = { posted: boolean; id?: string };
export type NoticePoints = {
  "notice.emit": { in: NoticeIn; out: NoticeOut };
};

export const NOTICE_SOURCE: SourceRef = { id: NOTICE_SOURCE_ID, name: NOTICE_SOURCE_NAME, icon: NOTICE_SOURCE_ICON };
const WS = "ws";
const LOUD = hintRoute("loud", "要我处理");
const QUIET = hintRoute("quiet", "有结果");

/** 收件箱: 主人是 "系统通知" 群, 子号是它自己的 self: 群, 只有它是成员。 */
export const inboxOf = (core: Core, uid: string): string => (uid === core.users.ownerId() ? SYSTEM_CHANNEL : selfChannel(uid, SYSTEM_CHANNEL));

const dedupeOf = (x: Pick<NoticeIn, "kind" | "uid" | "key">) => (x.key ? `${x.kind}:${x.uid}:${x.key}` : undefined);

/** 同 kind + key 现在的那条 (没删的)。 */
export async function currentNoticeEv(core: Core, x: Pick<NoticeIn, "kind" | "uid" | "key">) {
  const k = dedupeOf(x);
  const ev = k ? await core.store.byDedupe(`${NOTICE_SOURCE_ID}|${k}`) : null;
  return ev && !ev.deleted ? ev : undefined;
}

async function retract(core: Core, x: NoticeIn): Promise<NoticeOut> {
  const ev = await currentNoticeEv(core, x);
  if (!ev) return { posted: false };
  const saved = await core.store.put(tombstoneOf(ev, "delete", Date.now()));
  await core.files.track(ev, saved);
  core.sockets.deliverEv(saved);
  if (ev.channel) core.ctx?.stream?.dirty("room", { room: ev.channel! }); // 读副本 (#1794): 撤通知换墓碑不走 pipeline
  return { posted: true, id: ev.id };
}

/** 切点 notice.emit 的 core: (core:notice-levels): log 不生成消息; need_me 进收件箱并推送; result 静默进所属群, 没有就收件箱。 */
export async function coreEmit(core: Core, x: NoticeIn): Promise<NoticeOut> {
  if (x.retract) return retract(core, x);
  if (x.level === "log") return { posted: false };
  const owner = x.uid === core.users.ownerId();
  const channel = x.room ?? inboxOf(core, x.uid);
  if (!x.room) {
    if (!core.chats.chat(channel)) core.chats.patchChat(channel, { title: SYSTEM_CHANNEL_TITLE });
    if (!owner && !core.rooms.member(channel, x.uid)) core.rooms.add(channel, x.uid, "member");
  }
  // 来源只作标题前的标签, 正文原样 (没给标题时标题取正文首行)
  const input = messageInput({ text: x.text, title: noticeTitle(x.via.name, x.title ?? x.text.split("\n")[0] ?? "") });
  if (typeof input === "string") return { posted: false };
  // messageInput 只产 event
  const data = input.kind === "event" ? (input.data as EventData) : undefined;
  if (data) {
    if (x.open) Object.assign(data, { open: x.open, url: navHref(x.open) });
    if (x.live) data.live = x.live;
    if (x.card) data.card = x.card;
    if (x.at !== undefined) data.remind = { at: x.at };
    if (x.resolved) data.status = "resolved";
  }
  if (x.actions?.length) input.actions = x.actions;
  if (x.resolved) input.resolved = true;
  const k = dedupeOf(x);
  if (k) input.dedupeKey = k;
  if (x.level === "need_me" && !x.resolved) input.priority = "need_me";
  const base = x.route ?? (x.level === "need_me" && !x.resolved ? LOUD : QUIET);
  // 子号, 静默的实时更新与定时提醒只走长连, 免得离线推送现在就响
  const quiet = !owner || x.live?.silent || x.at !== undefined;
  const via: RouteInfo = quiet ? { ...base, channels: base.channels.filter((c) => c === WS) } : base;
  await core.pipeline.fromInput({ ...input, channel } as EventInput, { source: NOTICE_SOURCE, sourceInfo: null, ...(x.by ? { by: x.by } : {}) }, via);
  return { posted: true };
}

/** 发一条系统提醒: 所有服务都经这里, 不直接 fromInput。 */
export const emitNotice = (core: Core, x: NoticeIn): Promise<NoticeOut> => aop.run(core, "notice.emit", x, (y) => coreEmit(core, y));
