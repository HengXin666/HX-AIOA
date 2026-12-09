import { emptyAgTree, parseAgTree, PATH_SETTINGS, SETTING_AG_TREE_PREFIX, type AgTree } from "@hx-aioa/protocol";
import { useSyncExternalStore } from "react";
import { kitToast } from "../ui/kit/feedback";
import { api } from "../core/auth";
import { Emitter } from "../core/emitter";
import { link } from "../core/link";
import { STORAGE_AG_MOCK, STORAGE_AG_NEW_FOLDER, STORAGE_AG_TREE, TREE_SAVE_MS } from "./constants";
import { sessionNode } from "./tree-model";

// 左栏文件夹树的存储 (#126): 真源是账号设置 agTree:<主机> (多端同步, 别的设备改了经 settings 帧推过来), 本地缓存一份离线也能看
const trees = new Map<string, AgTree>();
const changed = new Emitter<void>();
const timers = new Map<string, ReturnType<typeof setTimeout>>();
let version = 0;
let started = false;
// 模拟主机 (dev ?agmock) 只存本地
const localOnly = (): boolean => localStorage.getItem(STORAGE_AG_MOCK) === "1" || location.search.includes("agmock");

function cache(): void {
  try {
    localStorage.setItem(STORAGE_AG_TREE, JSON.stringify(Object.fromEntries(trees)));
  } catch {
    // 存不下就只留在内存
  }
}

function adopt(settings: Record<string, unknown>): void {
  let any = false;
  for (const [k, v] of Object.entries(settings)) {
    if (!k.startsWith(SETTING_AG_TREE_PREFIX)) continue;
    const host = k.slice(SETTING_AG_TREE_PREFIX.length);
    // 本机还有没存上去的改动时不被旧值盖掉
    if (timers.has(host)) continue;
    const t = parseAgTree(v);
    if (typeof t === "string") continue;
    trees.set(host, t);
    any = true;
  }
  if (any) bump();
}

function bump(): void {
  version++;
  cache();
  changed.emit();
}

function start(): void {
  if (started) return;
  started = true;
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_AG_TREE) ?? "{}") as Record<string, unknown>;
    for (const [h, v] of Object.entries(raw)) {
      const t = parseAgTree(v);
      if (typeof t !== "string") trees.set(h, t);
    }
  } catch {
    // 缓存坏了就等服务端
  }
  if (localOnly()) return;
  void api<{ settings: Record<string, unknown> }>(PATH_SETTINGS)
    .then((r) => adopt(r?.settings ?? {}))
    .catch(() => undefined);
  link.frames.on((f) => {
    if (f.t === "settings" && f.settings && typeof f.settings === "object") adopt(f.settings as Record<string, unknown>);
  });
}

function upload(host: string): void {
  timers.delete(host);
  const t = trees.get(host);
  if (!t || localOnly()) return;
  void api(PATH_SETTINGS, { method: "PATCH", body: JSON.stringify({ [SETTING_AG_TREE_PREFIX + host]: t }) }).catch((e: Error) => kitToast.error(`文件夹结构没存上: ${e.message}`));
}

export const agTree = {
  get: (host: string): AgTree => trees.get(host) ?? emptyAgTree(),
  /** 改完立刻生效, 合并 TREE_SAVE_MS 内的连续改动后存服务端 */
  set: (host: string, t: AgTree): void => {
    trees.set(host, t);
    bump();
    clearTimeout(timers.get(host));
    timers.set(host, setTimeout(() => upload(host), TREE_SAVE_MS));
  },
};

export function useAgTree(host: string): AgTree {
  start();
  useSyncExternalStore(
    (fn) => changed.on(fn),
    () => version,
  );
  return agTree.get(host);
}

/** 在文件夹里点了新建会话: 建好后挂进那个文件夹 (排最前) */
export function newSessionIn(host: string, folder: string | null): void {
  if (folder === null) localStorage.removeItem(STORAGE_AG_NEW_FOLDER);
  else localStorage.setItem(STORAGE_AG_NEW_FOLDER, JSON.stringify([host, folder]));
}

export function placeNewSession(host: string, sid: string): void {
  const raw = localStorage.getItem(STORAGE_AG_NEW_FOLDER);
  localStorage.removeItem(STORAGE_AG_NEW_FOLDER);
  if (!raw) return;
  try {
    const [h, folder] = JSON.parse(raw) as [string, string];
    if (h !== host || typeof folder !== "string") return;
    const t = agTree.get(host);
    agTree.set(host, { ...t, at: { ...t.at, [sessionNode(sid)]: [folder, -1] } });
  } catch {
    // 记录坏了就留在缺省位置
  }
}
