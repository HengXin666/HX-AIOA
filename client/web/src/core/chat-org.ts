import { PATH_CHAT, PATH_CHAT_MEMBER, PATH_CHATS, PATH_ROOM_JOIN, PATH_SETTINGS, type ChatCreate, type ChatMeta } from "@hx-aioa/protocol";
import { useSyncExternalStore } from "react";
import { kitToast } from "../ui/kit/feedback";
import { api, fill } from "./auth";
import { chats } from "./chats";
import { Emitter } from "./emitter";
import { link } from "./link";

// 会话标签 (对照安卓 chat/ChatTags.kt, #135): 一个会话可打多个, 列表顶部按标签筛选 (只筛当前项目); 存在账号设置 chatTags, 多端同步, 只影响显示。
// 域与群的位置归项目模型 (core/projects.ts, #259), 这里不再管。
export const SETTING_CHAT_TAGS = "chatTags";
export type ChatTags = Record<string, string[]>;
export type ChatOrg = { tags: ChatTags };

const CACHE = "aioa.chatOrg";
const MAX_NAME = 40;
const INVITE_RE = /hxr_[A-Za-z0-9_-]+/;
const changed = new Emitter<void>();
let org: ChatOrg = read();
let started = false;

function read(): ChatOrg {
  try {
    const v = JSON.parse(localStorage.getItem(CACHE) ?? "null") as Partial<ChatOrg> | null;
    if (v?.tags && typeof v.tags === "object") return { tags: parseTags(v.tags) };
  } catch {
    // 坏缓存当没有
  }
  return { tags: {} };
}

function parseTags(raw: unknown): ChatTags {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  return Object.fromEntries(Object.entries(raw as Record<string, unknown>).map(([k, v]) => [k, Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []]));
}

function adopt(settings: Record<string, unknown>): void {
  if (SETTING_CHAT_TAGS in settings) set({ tags: parseTags(settings[SETTING_CHAT_TAGS]) });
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
async function save(next: ChatOrg): Promise<void> {
  const prev = org;
  set(next);
  try {
    await api(PATH_SETTINGS, { method: "PATCH", body: JSON.stringify({ [SETTING_CHAT_TAGS]: next.tags }) });
  } catch (e) {
    set(prev);
    kitToast.error(e instanceof Error ? e.message : String(e));
  }
}

export function useChatOrg(): ChatOrg {
  start();
  return useSyncExternalStore((fn) => changed.on(fn), () => org);
}

export const tagsOf = (channel: string): string[] => Object.entries(org.tags).flatMap(([t, cs]) => (cs.includes(channel) ? [t] : []));

/** 新建标签 (可同时打给一个会话); 重名或为空返回 false。 */
export function addTag(name: string, channel?: string): boolean {
  const n = name.trim().slice(0, MAX_NAME);
  if (!n || n in org.tags) return false;
  void save({ tags: { ...org.tags, [n]: channel ? [channel] : [] } });
  return true;
}

export const dropTag = (name: string) => {
  const { [name]: _gone, ...rest } = org.tags;
  void save({ tags: rest });
};

/** 标签改名, 打过的会话跟着走; 重名或为空返回 false。 */
export function renameTag(from: string, name: string): boolean {
  const n = name.trim().slice(0, MAX_NAME);
  if (n === from) return true;
  if (!n || n in org.tags || !(from in org.tags)) return false;
  void save({ tags: Object.fromEntries(Object.entries(org.tags).map(([t, cs]) => [t === from ? n : t, cs])) });
  return true;
}

/** 给会话打上 / 去掉一个标签。 */
export function toggleTag(channel: string, tag: string, on?: boolean): void {
  const cur = org.tags[tag] ?? [];
  const has = cur.includes(channel);
  const want = on ?? !has;
  if (want === has) return;
  void save({ tags: { ...org.tags, [tag]: want ? [...cur, channel] : cur.filter((c) => c !== channel) } });
}

/** 群建在哪: 当前项目, 可带域 (POST /chats 带 project 时要能管理该项目, #259)。 */
export type GroupPlace = { project: string; domain?: string };

/** 新建群 (#201): 服务端分配数字 id, 名字只是群名, 建好直接放进项目; 为空返回 null。 */
export async function createGroup(name: string, place: GroupPlace): Promise<string | null> {
  const n = name.trim().slice(0, MAX_NAME);
  if (!n) return null;
  const body: ChatCreate & GroupPlace = { title: n, ...place };
  const r = await api<{ chat?: ChatMeta }>(PATH_CHATS, { method: "POST", body: JSON.stringify(body) });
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

/** 退出群 (群成员与管理员): 删自己的成员身份; 顺手从标签里去掉。 */
export async function leaveGroup(channel: string, me: string): Promise<void> {
  await api(fill(PATH_CHAT_MEMBER, channel, me), { method: "DELETE" });
  for (const t of tagsOf(channel)) toggleTag(channel, t, false);
  await chats.loadChats().catch(() => undefined);
}

/** 删除群 (只有群主): 记录, 文件, Agent, 成员都删; 顺手从标签里去掉。 */
export async function deleteGroup(channel: string): Promise<void> {
  await api(fill(PATH_CHAT, channel), { method: "DELETE" });
  for (const t of tagsOf(channel)) toggleTag(channel, t, false);
  await chats.loadChats().catch(() => undefined);
}
