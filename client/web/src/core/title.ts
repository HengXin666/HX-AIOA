import { baseTitle, countTitle } from "./page-alert-model";

// 标签页标题前的 (n): 聊天提醒与 Agent GUI 等你各报一个数, 合起来写一次, 互不覆盖
const counts = new Map<string, number>();
let base: string | null = null;

export function setTitleCount(key: string, n: number): void {
  if (typeof document === "undefined") return;
  base ??= baseTitle(document.title);
  if (n > 0) counts.set(key, n);
  else counts.delete(key);
  let total = 0;
  for (const v of counts.values()) total += v;
  document.title = countTitle(base, total);
}
