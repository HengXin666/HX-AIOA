import { PATH_CHAT, PATH_CHATS, PATH_ROOM_JOIN, PATH_SETTINGS, type ChatCreate, type ChatMeta } from "@hx-aioa/protocol";
import { useSyncExternalStore } from "react";
import { toast } from "sonner";
import { api, fill } from "./auth";
import { chats } from "./chats";
import { Emitter } from "./emitter";
import { link } from "./link";

// 消息列表的整理 (对照安卓 ChatGroups 的域与 chat/ChatTags.kt, #135): 域 = 把几个群收成一行 (一个群只在一个域里),
// 标签 = 一个会话可打多个, 列表顶部按标签筛选。都存在账号设置里 (chatFolders / chatTags), 多端同步, 只影响显示。
export const SETTING_CHAT_FOLDERS = "chatFolders";
export const SETTING_CHAT_TAGS = "chatTags";
export type ChatFolder = { name: string; groups: string[] };
export type ChatTags = Record<string, string[]>;
export type ChatOrg = { folders: ChatFolder[]; tags: ChatTags };

const CACHE = "aioa.chatOrg";
const MAX_NAME = 40;
const INVITE_RE = /hxr_[A-Za-z0-9_-]+/;
const changed = new Emitter<void>();
let org: ChatOrg = read();
let started = false;

function read(): ChatOrg {
  try {
    const v = JSON.parse(localStorage.getItem(CACHE) ?? "null") as ChatOrg | null;
    if (v && Array.isArray(v.folders) && v.tags && typeof v.tags === "object") return v;
  } catch {
    // 坏缓存当没有
  }
  return { folders: [], tags: {} };
}

function parseFolders(raw: unknown): ChatFolder[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((o) => {
    const f = o as Partial<ChatFolder>;
    return typeof f.name === "string" && f.name ? [{ name: f.name, groups: Array.isArray(f.groups) ? f.groups.filter((g): g is string => typeof g === "string") : [] }] : [];
  });
}

function parseTags(raw: unknown): ChatTags {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  return Object.fromEntries(Object.entries(raw as Record<string, unknown>).map(([k, v]) => [k, Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []]));
}

function adopt(settings: Record<string, unknown>): void {
  set({ folders: parseFolders(settings[SETTING_CHAT_FOLDERS]), tags: parseTags(settings[SETTING_CHAT_TAGS]) });
}

function set(next: ChatOrg): void {
  org = next;
  localStorage.setItem(CACHE, JSON.stringify(next));
  changed.emit();
}

function start(): void {
  if (started) return;
  started = true;
  void api<{ settings: Record<string, unknown> }>(PATH_SETTINGS).then(
    (r) => adopt(r?.settings ?? {}),
    () => undefined,
  );
  link.frames.on((f) => {
    if (f.t === "settings" && f.settings && typeof f.settings === "object") adopt(f.settings as Record<string, unknown>);
  });
}

// 本地先改, 失败回滚
async function save(next: ChatOrg, key: typeof SETTING_CHAT_FOLDERS | typeof SETTING_CHAT_TAGS): Promise<void> {
  const prev = org;
  set(next);
  try {
    await api(PATH_SETTINGS, { method: "PATCH", body: JSON.stringify({ [key]: key === SETTING_CHAT_FOLDERS ? next.folders : next.tags }) });
  } catch (e) {
    set(prev);
    toast.error(e instanceof Error ? e.message : String(e));
  }
}

export function useChatOrg(): ChatOrg {
  start();
  return useSyncExternalStore((fn) => changed.on(fn), () => org);
}

export const folderOf = (channel: string): string | undefined => org.folders.find((f) => f.groups.includes(channel))?.name;
export const tagsOf = (channel: string): string[] => Object.entries(org.tags).flatMap(([t, cs]) => (cs.includes(channel) ? [t] : []));

/** 新建域; 重名或为空返回 false。 */
export function addFolder(name: string): boolean {
  const n = name.trim().slice(0, MAX_NAME);
  if (!n || org.folders.some((f) => f.name === n)) return false;
  void save({ ...org, folders: [...org.folders, { name: n, groups: [] }] }, SETTING_CHAT_FOLDERS);
  return true;
}

/** 删域不删群, 群回到列表。 */
export const removeFolder = (name: string) => void save({ ...org, folders: org.folders.filter((f) => f.name !== name) }, SETTING_CHAT_FOLDERS);

/** 把群移到某个域; folder 为空表示移出。 */
export function moveTo(channel: string, folder?: string): void {
  const folders = org.folders.map((f) => {
    const rest = f.groups.filter((g) => g !== channel);
    return f.name === folder ? { ...f, groups: [...rest, channel] } : { ...f, groups: rest };
  });
  void save({ ...org, folders }, SETTING_CHAT_FOLDERS);
}

/** 新建标签 (可同时打给一个会话); 重名或为空返回 false。 */
export function addTag(name: string, channel?: string): boolean {
  const n = name.trim().slice(0, MAX_NAME);
  if (!n || n in org.tags) return false;
  void save({ ...org, tags: { ...org.tags, [n]: channel ? [channel] : [] } }, SETTING_CHAT_TAGS);
  return true;
}

export const dropTag = (name: string) => {
  const { [name]: _gone, ...rest } = org.tags;
  void save({ ...org, tags: rest }, SETTING_CHAT_TAGS);
};

/** 给会话打上 / 去掉一个标签。 */
export function toggleTag(channel: string, tag: string, on?: boolean): void {
  const cur = org.tags[tag] ?? [];
  const has = cur.includes(channel);
  const want = on ?? !has;
  if (want === has) return;
  void save({ ...org, tags: { ...org.tags, [tag]: want ? [...cur, channel] : cur.filter((c) => c !== channel) } }, SETTING_CHAT_TAGS);
}

/** 新建群 (#201, 与安卓一致): 服务端分配数字 id, 名字只是群名; 与现有群重名或为空返回 null。 */
export async function createGroup(name: string): Promise<string | null> {
  const n = name.trim().slice(0, MAX_NAME);
  if (!n || chats.ordered().some((c) => c.title === n)) return null;
  const r = await api<{ chat?: ChatMeta }>(PATH_CHATS, { method: "POST", body: JSON.stringify({ title: n } satisfies ChatCreate) });
  await chats.loadChats().catch(() => undefined);
  return r?.chat?.channel ?? null;
}

/** 粘贴邀请链接或邀请码进群, 返回群 channel。 */
export async function joinGroup(input: string): Promise<string> {
  const code = INVITE_RE.exec(input)?.[0];
  if (!code) throw new Error("没找到邀请码 (形如 hxr_xxx)");
  const r = await api<{ chat?: { channel?: string } }>(PATH_ROOM_JOIN, { method: "POST", body: JSON.stringify({ code }) });
  const ch = r?.chat?.channel;
  if (!ch) throw new Error("加入失败");
  await chats.loadChats().catch(() => undefined);
  return ch;
}

/** 删除群 (只有群主): 记录, 文件, Agent, 成员都删; 顺手从域和标签里去掉。 */
export async function deleteGroup(channel: string): Promise<void> {
  await api(fill(PATH_CHAT, channel), { method: "DELETE" });
  if (folderOf(channel)) moveTo(channel);
  for (const t of tagsOf(channel)) toggleTag(channel, t, false);
  await chats.loadChats().catch(() => undefined);
}
