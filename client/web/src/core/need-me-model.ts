import { NEED_ME_ID_PREFIX, type NeedMeItem, type OverviewItem, type PresenceEntry, type TaskSnapshot } from "@hx-aioa/protocol";
import { link } from "../app/router";
import type { CollabItem } from "./bell-model";

// "需要我" 两端同源 (#2502, 对照安卓 bus/NeedMe.kt): 服务端 GET /need-me 定哪几件与顺序, 行用本机快照画 (任务带按钮, 事件带跳转); 自测 need-me.check.ts

const keyOf = (c: CollabItem): string => (c.kind === "task" ? NEED_ME_ID_PREFIX.task : c.kind === "event" ? NEED_ME_ID_PREFIX.event : NEED_ME_ID_PREFIX.mention) + (c.kind === "chat" ? (c.channel ?? c.id) : c.id);
const rawId = (id: string): string => id.slice(id.indexOf(":") + 1);

/** 服务端有, 本机快照还没到的一件: 只画标题; 任务与提问没有群时去 Agent 页 (本地 Agent 要人没带 --room), 关卡点开进议题, 其余去它的群。 */
function remoteRow(it: NeedMeItem): CollabItem {
  const ch = it.channel;
  if (it.kind === "task") return { id: rawId(it.id), kind: "task", title: it.title, meta: "", ts: it.at, channel: ch, href: ch ? link("chat", ch) : link("agent"), go: "task" };
  // 关卡与提问不是事件: go "open" 让点开时不记事件已读 (分诊只给事件记)
  if (it.kind === "gate" && ch && it.topic) return { id: rawId(it.id), kind: "event", title: `待评审: ${it.title}`, meta: "", ts: it.at, channel: ch, href: link("chat", ch, "topic", String(it.topic)), go: "open" };
  if (it.kind === "ask") return { id: rawId(it.id), kind: "event", title: it.title, meta: "", ts: it.at, channel: ch, href: ch ? link("chat", ch) : link("agent"), go: "open" };
  return { id: rawId(it.id), kind: "event", title: it.title, meta: "", ts: it.at, channel: ch, href: ch ? link("chat", ch) : "", go: "chat" };
}

/** server 为 null (没拉到, 老服务端没有这个接口) 时回落本机算的; @我未读由本机按服务端同步的已读位置补在最后; dismissed: 本机刚处理掉, 分诊还在路上的事件先藏起来。 */
export function needMeRows(server: readonly NeedMeItem[] | null, local: readonly CollabItem[], dismissed: (eventId: string) => boolean = () => false): CollabItem[] {
  if (!server) return [...local];
  const byKey = new Map(local.map((c) => [keyOf(c), c] as const));
  const rows = server.filter((it) => !(it.kind === "event" && dismissed(rawId(it.id)))).map((it) => byKey.get(it.id) ?? remoteRow(it));
  const shown = new Set(server.map((it) => it.id));
  return [...rows, ...local.filter((c) => c.kind === "chat" && !shown.has(keyOf(c)))];
}

/** 在线状态里回合 blocked 的 Agent (群:id), 本地 Agent ctx status --blocked 上报后服务端在那个群推一帧; 并进签名, 要人时 "需要我" 立即重拉。 */
export const blockedKeys = (rooms: readonly { channel: string; typing: readonly PresenceEntry[] }[]): string[] =>
  rooms.flatMap((r) => r.typing.filter((e) => e.work?.turn === "blocked").map((e) => `${r.channel}:${e.id}`));

/** 什么时候重拉: 等我回答的任务, 需要我层的事件, 分诊, 回合 blocked 的 Agent 有变才变; 不轮询。 */
export const needMeSig = (tasks: readonly TaskSnapshot[], layer: readonly OverviewItem[], triage: number, blocked: readonly string[] = []): string =>
  [
    ...tasks.filter((t) => t.state === "waiting").map((t) => `t${t.id}@${t.updated}`),
    ...layer.map((it) => `e${it.ev.id}@${it.ev.ts}`),
    ...blocked.map((k) => `b${k}`),
    `s${triage}`,
  ].sort().join("|");
