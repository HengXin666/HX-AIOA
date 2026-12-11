// 插件空间 (#167): 与安卓 SpacesState 同一份接口, GET /spaces 列表, space_update 帧实时更新, PUT /spaces/{id}/state 存显示状态。
// 主人读到全部空间; 子号只读到自己启用了的插件的组件空间 (#200 插件按账号独享), 显示状态只存在本机。
import {
  BUTTON_TASK_PREFIX,
  PATH_SPACE_DATA,
  PATH_SPACE_STATE,
  PATH_SPACES,
  type Space,
  type SpaceData,
  type SpaceState,
  type SpaceWithState,
} from "@hx-aioa/protocol";
import { useSyncExternalStore } from "react";
import { kitToast } from "../ui/kit/feedback";
import { api, currentUser, fill } from "./auth";
import { Emitter } from "./emitter";
import { feed } from "./feed";
import { link } from "./link";

export type SpaceSnap = { list: SpaceWithState[]; ready: boolean };

const CACHE = "aioa.spaces";
const PUT = "PUT";
let snap: SpaceSnap = { list: read(), ready: false };
let started = false;
const changed = new Emitter<void>();

function read(): SpaceWithState[] {
  try {
    const v = JSON.parse(localStorage.getItem(CACHE) ?? "[]");
    return Array.isArray(v) ? (v as SpaceWithState[]) : [];
  } catch {
    return [];
  }
}

function set(list: SpaceWithState[]): void {
  snap = { list, ready: true };
  localStorage.setItem(CACHE, JSON.stringify(list));
  changed.emit();
}

function upsert(s: SpaceWithState): void {
  const i = snap.list.findIndex((x) => x.id === s.id);
  set(i < 0 ? [...snap.list, s] : snap.list.map((x, j) => (j === i ? s : x)));
}

const isOwner = () => currentUser()?.role === "owner";

async function refresh(): Promise<void> {
  try {
    const r = await api<{ spaces: SpaceWithState[] }>(PATH_SPACES);
    set(r?.spaces ?? []);
  } catch {
    snap = { ...snap, ready: true };
    changed.emit();
  }
}

function start(): void {
  if (started || !currentUser()) return;
  started = true;
  void refresh();
  link.frames.on((f) => {
    if (f.t !== "space_update") return;
    if (f.deleted) set(snap.list.filter((x) => x.id !== f.id));
    else if (f.space) {
      const sp = f.space as Space;
      upsert({ ...sp, state: sp.state ?? {} });
    }
  });
}

/** 全部空间 (含隐藏); 侧栏与插件页自己按 state.hidden 过滤 */
export function useSpaces(): SpaceSnap {
  start();
  return useSyncExternalStore(
    (fn) => changed.on(fn),
    () => snap,
  );
}

export const spaceIcon = (s: SpaceWithState): string | undefined =>
  s.state?.icon ?? s.icon;

/** 改显示状态 (隐藏, 置顶, 图标); 本地先改, 失败回滚 */
export async function setSpaceState(
  id: string,
  patch: Partial<Record<keyof SpaceState, unknown>>,
): Promise<void> {
  const prev = snap.list.find((x) => x.id === id);
  if (!prev) return;
  upsert({ ...prev, state: { ...prev.state, ...(patch as SpaceState) } });
  // 显示状态是整个部署一份 (主人的); 子号只改本机
  if (!isOwner()) return;
  try {
    const r = await api<{ space: SpaceWithState }>(fill(PATH_SPACE_STATE, id), {
      method: PUT,
      body: JSON.stringify(patch),
    });
    if (r?.space) upsert(r.space);
  } catch (e) {
    upsert(prev);
    kitToast.error((e as Error).message);
  }
}

export const spaceData = (id: string) =>
  api<SpaceData>(fill(PATH_SPACE_DATA, id));

/** 工作台按钮: 与安卓一致, 以 button:<空间>:<组件> 为任务 id 回一个 reply */
export function pressButton(
  spaceId: string,
  itemId: string,
  command: string,
  danger: boolean,
): boolean {
  return feed.act(
    `${BUTTON_TASK_PREFIX}${spaceId}:${itemId}`,
    "reply",
    undefined,
    danger,
    command,
  );
}
