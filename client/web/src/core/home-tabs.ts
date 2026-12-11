// 导航图标 (#167): 与安卓同一份配置, 账号设置 homeTabs.icons (页面 id → 图标引用), 多端同步。
// 图标引用: 组件库图标名 (lucide, 如 server), 或上传的图片 img:<头像 id> (原色) / svg:<头像 id> (单色, 跟主题着色)
import {
  ICON_IMG_PREFIX,
  ICON_MONO_PREFIX,
  parseHomeTabs,
  PATH_SETTINGS,
  SETTING_HOME_TABS,
  type HomeTabs,
} from "@hx-aioa/protocol";
import { useSyncExternalStore } from "react";
import { kitToast } from "../ui/kit/feedback";
import { api } from "./auth";
import { Emitter } from "./emitter";
import { link } from "./link";

const CACHE = "aioa.homeTabs";
const empty: HomeTabs = { order: [], pins: {} };
let value: HomeTabs = read();
let started = false;
const changed = new Emitter<void>();
const NONE: Record<string, string> = {};

function read(): HomeTabs {
  try {
    const v = parseHomeTabs(JSON.parse(localStorage.getItem(CACHE) ?? "null"));
    return typeof v === "string" ? empty : v;
  } catch {
    return empty;
  }
}

function adopt(settings: Record<string, unknown>): void {
  const raw = settings[SETTING_HOME_TABS];
  const v = raw === undefined || raw === null ? empty : parseHomeTabs(raw);
  if (typeof v === "string") return;
  value = v;
  localStorage.setItem(CACHE, JSON.stringify(v));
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
    if (f.t === "settings" && f.settings && typeof f.settings === "object")
      adopt(f.settings as Record<string, unknown>);
  });
}

/** 当前的自选图标: 页面 id → 图标引用 */
export function useNavIcons(): Record<string, string> {
  start();
  return useSyncExternalStore(
    (fn) => changed.on(fn),
    () => value.icons ?? NONE,
  );
}

/** 换图标; null 回到默认。只改 icons, 顺序与置顶原样带回 (安卓那边在用) */
export async function setNavIcon(
  id: string,
  icon: string | null,
): Promise<void> {
  const icons = { ...(value.icons ?? {}) };
  if (icon) icons[id] = icon;
  else delete icons[id];
  const next: HomeTabs = {
    order: value.order,
    pins: value.pins,
    ...(Object.keys(icons).length ? { icons } : {}),
  };
  const prev = value;
  value = next;
  changed.emit();
  try {
    await api(PATH_SETTINGS, {
      method: "PATCH",
      body: JSON.stringify({ [SETTING_HOME_TABS]: next }),
    });
    localStorage.setItem(CACHE, JSON.stringify(next));
  } catch (e) {
    value = prev;
    changed.emit();
    kitToast.error(`图标没存上: ${(e as Error).message}`);
  }
}

export const isUpload = (ref: string) =>
  ref.startsWith(ICON_IMG_PREFIX) || ref.startsWith(ICON_MONO_PREFIX);
