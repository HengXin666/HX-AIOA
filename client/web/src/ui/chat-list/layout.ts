import type { ChatMeta } from "@hx-aioa/protocol";
import type { ChatFolder } from "../../core/chat-org";

// 消息列表的一项 (对照安卓 ChatListLayout.kt): 会话, 域 (一组群), 置顶折叠条
export type Entry =
  | { kind: "conv"; c: ChatMeta; pinned: boolean; inFolder?: string }
  | { kind: "domain"; name: string; rows: ChatMeta[]; order: number }
  | { kind: "fold"; hidden: number; open: boolean };

export const PINS_SHOWN = 3;
export type Filter = { channels?: Set<string>; unread: boolean; q: string };

/**
 * 排列: 置顶在上 (超过 3 个折叠), 其余会话与域按最近时间混排; 一个群只在一个域里, 域里置顶的群只在置顶区出现。
 * 有筛选 (标签 / 未读 / 搜索) 时不分域, 命中的会话直接列出。
 */
export function layoutList(rows: ChatMeta[], folders: ChatFolder[], f: Filter, order: (c: ChatMeta) => number, unread: (c: ChatMeta) => boolean, match: (c: ChatMeta) => boolean, pinsOpen: boolean): Entry[] {
  const byOrder = (a: ChatMeta, b: ChatMeta) => order(b) - order(a);
  if (f.channels || f.unread || f.q) {
    const hit = rows.filter((c) => (!f.channels || f.channels.has(c.channel)) && (!f.unread || unread(c)) && (!f.q || match(c)));
    return [...hit.filter((c) => c.pinned).sort(byOrder), ...hit.filter((c) => !c.pinned).sort(byOrder)].map((c) => ({ kind: "conv", c, pinned: Boolean(c.pinned) }));
  }
  const out: Entry[] = [];
  const pinned = rows.filter((c) => c.pinned).sort(byOrder);
  const shown = pinsOpen || pinned.length <= PINS_SHOWN ? pinned : pinned.slice(0, PINS_SHOWN);
  for (const c of shown) out.push({ kind: "conv", c, pinned: true });
  if (pinned.length > PINS_SHOWN) out.push({ kind: "fold", hidden: pinned.length - PINS_SHOWN, open: pinsOpen });
  const byKey = new Map(rows.map((c) => [c.channel, c]));
  const inFolder = new Set(folders.flatMap((x) => x.groups));
  const domains: Entry[] = folders.map((x) => {
    const rs = x.groups.flatMap((g) => byKey.get(g) ?? []).filter((c) => !c.pinned).sort(byOrder);
    return { kind: "domain", name: x.name, rows: rs, order: rs[0] ? order(rs[0]) : 0 };
  });
  const loose: Entry[] = rows.filter((c) => !c.pinned && !inFolder.has(c.channel)).map((c) => ({ kind: "conv", c, pinned: false }));
  const at = (e: Entry) => (e.kind === "conv" ? order(e.c) : e.kind === "domain" ? e.order : 0);
  out.push(...[...loose, ...domains].sort((a, b) => at(b) - at(a)));
  return out;
}

/** 点开域看到的群: 置顶的在前, 再按最近时间。 */
export function domainRows(rows: ChatMeta[], folder: ChatFolder | undefined, order: (c: ChatMeta) => number): ChatMeta[] {
  const byKey = new Map(rows.map((c) => [c.channel, c]));
  return (folder?.groups ?? []).flatMap((g) => byKey.get(g) ?? []).sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)) || order(b) - order(a));
}

// 拖拽会话用的数据类型
export const DRAG_TYPE = "text/x-aioa-chat";
