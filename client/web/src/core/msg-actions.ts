import { BUNDLE_TEXT_PREFIX, MAX_BUNDLE, PATH_EVENT_BY_SEQ, PATH_EVENTS_BY_SEQS, PATH_FAVORITE, PATH_FAVORITES, QUERY_MODE, QUERY_SEQS, QUERY_VIA, type DeleteMode, type Envelope, type EventsBySeqs, type Favorite } from "@hx-aioa/protocol";
import { api, fill } from "./auth";
import { chats, textOf, type Message } from "./chats";
import { MEMO_GROUP } from "./constants";
import { link } from "./link";

const target = (channel: string) => (channel === MEMO_GROUP ? undefined : channel);

// 逐条转发: 每条一条新消息, 带原消息 seq, 服务端补 "转发自" (对照安卓 ChatGroups.forward)
export function forward(items: Message[], channel: string): boolean {
  let ok = true;
  for (const m of [...items].sort((a, b) => a.seq - b.seq)) {
    ok = link.send({ body: { kind: "text", text: textOf(m) }, channel: target(channel), fwd: m.seq }) !== null && ok;
  }
  return ok;
}

// 按正文逐条转发 (没有群消息 seq 的来源, 如云 Agent 对话): 每条一条新消息, 正文前标明来自谁, 服务端不补 "转发自"
export function forwardText(items: { from: string; text: string }[], channel: string): boolean {
  let ok = true;
  for (const x of items) ok = link.send({ body: { kind: "text", text: `转发自 ${x.from}:\n${x.text}` }, channel: target(channel) }) !== null && ok;
  return ok;
}

// 合并转发 (#132): 一条消息只带引用, 卡片由服务端生成
export function forwardBundle(items: Message[], from: string, channel: string): boolean {
  const seqs = items.map((m) => m.seq).sort((a, b) => a - b).slice(0, MAX_BUNDLE);
  return link.send({ body: { kind: "text", text: `${BUNDLE_TEXT_PREFIX} ${from}` }, channel: target(channel), bundle: { from, seqs } }) !== null;
}

// 撤回或从所有人的记录里删 (服务端校验身份), 墓碑由推送同步各端
export async function removeOnServer(m: Message, mode: DeleteMode): Promise<void> {
  await api(`${fill(PATH_EVENT_BY_SEQ, String(m.seq))}?${QUERY_MODE}=${mode}`, { method: "DELETE" });
}

// 删除: 群管理员删所有人的; 其他人只删本机 (对照安卓 ChatGroups.remove 的 LOCAL_MODE); 返回没删掉的条数
export async function removeMessages(channel: string, items: Message[], kind: "server" | "local"): Promise<number> {
  if (kind === "local") {
    chats.hideLocal(channel, items.map((m) => m.seq));
    return 0;
  }
  const results = await Promise.allSettled(items.map((m) => removeOnServer(m, "delete")));
  return results.filter((r) => r.status === "rejected").length;
}

export async function favorite(seq: number): Promise<void> {
  await api(fill(PATH_FAVORITE, String(seq)), { method: "PUT" });
}

export async function unfavorite(seq: number): Promise<void> {
  await api(fill(PATH_FAVORITE, String(seq)), { method: "DELETE" });
}

export async function favorites(): Promise<Favorite[]> {
  const r = await api<{ favorites: Favorite[] }>(PATH_FAVORITES);
  return r?.favorites ?? [];
}

// 合并转发详情: 按卡片里的 refs 批量取, via 为卡片 seq (能读卡片就能读里面的消息)
export async function bundleItems(refs: number[], via: number[]): Promise<Envelope[]> {
  const r = await api<EventsBySeqs>(`${PATH_EVENTS_BY_SEQS}?${QUERY_SEQS}=${refs.join(",")}&${QUERY_VIA}=${via.join(",")}`);
  return r?.events ?? [];
}
