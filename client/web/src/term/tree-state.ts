import { STORAGE_TREE } from "./constants";

// 每个标签的文件树状态 (根目录 + 展开的目录), 存 sessionStorage, 刷新页面后照原样恢复
export type TreeState = { root: string; expanded: string[] };
type All = Record<string, TreeState>;

function readAll(): All {
  try {
    const v = JSON.parse(sessionStorage.getItem(STORAGE_TREE) ?? "{}") as unknown;
    return v && typeof v === "object" ? (v as All) : {};
  } catch {
    return {};
  }
}

const writeAll = (all: All) => sessionStorage.setItem(STORAGE_TREE, JSON.stringify(all));

export function readTree(tabId: string): TreeState | null {
  const s = readAll()[tabId];
  return s && typeof s.root === "string" && Array.isArray(s.expanded) ? s : null;
}

export function saveTree(tabId: string, s: TreeState): void {
  writeAll({ ...readAll(), [tabId]: s });
}

export function dropTree(tabId: string): void {
  const all = readAll();
  if (!(tabId in all)) return;
  delete all[tabId];
  writeAll(all);
}
