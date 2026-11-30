import { useSyncExternalStore } from "react";
import { Emitter } from "../core/emitter";
import { ICON_BASE, ICON_MAP } from "./constants";

// vscode-icons 的映射 (public/term/icons/map.json, tools/gen_term_assets.py 生成): 值都是同目录下的 svg 文件名
type IconMap = { file: string; folder: string; folderOpen: string; ext: Record<string, string>; names: Record<string, string>; folders: Record<string, string>; foldersOpen: Record<string, string> };

let map: IconMap | null = null;
let loading = false;
const loaded = new Emitter<void>();

function load(): void {
  if (map || loading) return;
  loading = true;
  void fetch(ICON_MAP)
    .then((r) => r.json() as Promise<IconMap>)
    .then((m) => {
      map = m;
      loaded.emit();
    })
    .catch(() => (loading = false));
}

// 映射载完前返回 null, 调用方先画占位
export function useIconMap(): IconMap | null {
  load();
  return useSyncExternalStore((fn) => loaded.on(fn), () => map);
}

// 与 VS Code 相同的查法: 文件名全名 > 最长的多段扩展名 (如 d.ts, tar.gz) > 单段扩展名 > 默认
export function iconFor(m: IconMap, name: string, dir: boolean, open = false): string {
  const n = name.toLowerCase();
  if (dir) return ICON_BASE + ((open ? m.foldersOpen[n] : m.folders[n]) ?? (open ? m.folderOpen : m.folder));
  const hit = m.names[n];
  if (hit) return ICON_BASE + hit;
  const parts = n.split(".");
  for (let i = 1; i < parts.length; i++) {
    const ext = parts.slice(i).join(".");
    const e = m.ext[ext];
    if (e) return ICON_BASE + e;
  }
  return ICON_BASE + m.file;
}
