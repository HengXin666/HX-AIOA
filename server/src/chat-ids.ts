import { DM_PREFIX, MAIL_CHANNEL, PLUGIN_CHANNEL_PREFIX, SELF_PREFIX, SYSTEM_CHANNEL, isGroupId, type ChatMeta } from "@hx-aioa/protocol";
import type { ChatStore } from "./chat-store";
import { MEMO_GROUP } from "./constants";

// 群 id (#201): 服务端分配的数字, 从 FIRST_ID 起递增, 删过的群墓碑还在, 号不复用; 群名只是 title, 改名不动 id
const FIRST_ID = 100001;
const FIXED = new Set([SYSTEM_CHANNEL, MAIL_CHANNEL, MEMO_GROUP]);
const FIXED_PREFIXES = [PLUGIN_CHANNEL_PREFIX, DM_PREFIX, SELF_PREFIX];

/** 内置会话或已是数字 id: 原样用, 不分配, 不迁移。 */
export const fixedChannel = (ch: string): boolean => FIXED.has(ch) || FIXED_PREFIXES.some((p) => ch.startsWith(p)) || isGroupId(ch);

type Names = { rev: number; map: Map<string, string> };
const cache = new WeakMap<ChatStore, Names>();

// 名字 -> 群 id: 先认旧名 (aliases), 再认当前群名 (只有一个群叫这个名字时); 删掉的群不认
function names(chats: ChatStore): Map<string, string> {
  const rev = chats.rev();
  const hit = cache.get(chats);
  if (hit && hit.rev === rev) return hit.map;
  const live = chats.chats().filter((m) => !m.deleted);
  const map = new Map<string, string>();
  const titled = new Map<string, string[]>();
  for (const m of live) {
    for (const a of m.aliases ?? []) map.set(a, m.channel);
    if (m.title) titled.set(m.title, [...(titled.get(m.title) ?? []), m.channel]);
  }
  for (const [t, ids] of titled) if (ids.length === 1 && !map.has(t)) map.set(t, ids[0]!);
  cache.set(chats, { rev, map });
  return map;
}

/** 请求或消息里的群: 内置, 数字 id, 已有资料行的原样; 旧名与群名换成群 id; 都对不上返回 null。 */
export function resolveChannel(chats: ChatStore, ch: string): string | null {
  if (!ch) return null;
  if (fixedChannel(ch) || chats.chat(ch)) return ch;
  return names(chats).get(ch) ?? null;
}

/** 下一个群 id: 现有数字 id 的最大值 + 1。 */
export function nextGroupId(chats: ChatStore): string {
  let max = FIRST_ID - 1;
  for (const m of chats.chats()) if (isGroupId(m.channel)) max = Math.max(max, Number(m.channel));
  return String(max + 1);
}

/** 新建群: 分配 id, 群名写进 title; alias 是按名字推送自动建群时的名字, 以后按这个名字还进这个群。 */
export function createGroup(chats: ChatStore, title: string, alias?: string, now = Date.now()): ChatMeta {
  const meta: ChatMeta = { channel: nextGroupId(chats), title, updated: now, ...(alias ? { aliases: [alias] } : {}) };
  chats.replaceChat(meta);
  chats.onNewGroup?.(meta.channel);
  return meta;
}

/** 消息进来时的群: 认得的换成群 id, 不认得的名字自动建群 (群名就是这个名字)。 */
export function ensureChannel(chats: ChatStore, ch: string, now = Date.now()): string {
  return resolveChannel(chats, ch) ?? createGroup(chats, ch, ch, now).channel;
}

const CHAT_SEGMENT = "/chats/{channel}";

/**
 * 路径里的群 (/chats/{channel}/...): 旧名与群名换成群 id, Agent 命令行里记着旧名也能用;
 * create: 主人改一个对不上的名字的资料 (旧版客户端拿名字建群) 时按这个名字建群。
 */
export function chatParams(chats: ChatStore, path: string, params: string[], create: boolean): string[] {
  const raw = params[0];
  if (!path.includes(CHAT_SEGMENT) || !raw) return params;
  const name = decodeURIComponent(raw);
  const id = resolveChannel(chats, name) ?? (create ? createGroup(chats, name, name).channel : null);
  return id && id !== name ? [encodeURIComponent(id), ...params.slice(1)] : params;
}
