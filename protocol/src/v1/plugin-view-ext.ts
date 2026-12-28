// 插件界面的几样通用能力 (#2204), 从 plugin-view.ts 拆出来 (那份到 500 行上限); 都不点名哪种媒体, 老客户端不认就照旧画:
// - ViewAction.menu: 有它时点按不执行 call, 而是弹出下拉, 列出 menu 里的动作 (如收藏状态 "● 在看 ▾"); 至多 MAX_VIEW_MENU 项, 不再嵌套
// - grid.menu: 长按 (安卓) / 右键 (Web) 一格弹出的菜单 (如 "只标这一话 / 打开讨论"), 执行时 args 加上 cell: 那一格的 id; 未播这类 dim 且没 action 的格子不出
// - ViewAction.yes: 确认框确认键的文字 (不给就是 label; 如菜单项叫 "看过", 确认键叫 "全部标看过")
// - ViewAction.alt: 确认框里的第二个选项 (如 "全部标看过" 与 "只改状态"), 选它执行 alt, 不执行原动作; 只在写了 confirm 时有意义
// - ViewGridCell.next: 描边强调 (如下一话); count: 格子右下角小字 (如讨论数, 至多 MAX_GRID_COUNT 字); dim 的格子画虚线
// - 字段 type "stars": 星级, value 是 0 到 max (默认 10) 的整数, 0 是没打; options 可给每个分值的说法 ({value: "8", label: "力荐"})
// - form.sheet: 表单收成一个按钮 (文字就是 sheet), 点开在弹层里填 (手机从底部弹出), 提交后关上
// - PluginView.accent: 这个界面的主色 (#RRGGBB), 两端只在这棵界面里换掉强调色 (如番剧记录按博客粉 #ff88ff), 不动全局外观
// - 节点 key: 视图内唯一且稳定; ViewReply.patch 按 key 原地换掉 (node 为 null 删除), 宿主不整页重画, 不重置滚动, 折叠与页签; 找不到 key 时退回重取界面
// - ViewPoster.menu: 海报长按 (安卓) / 右键或卡角 ⋯ (Web) 的菜单, 执行时 args 加上 poster: 海报 id (同 grid.menu 带 cell)
// - ViewAction.pending: 点下立即显示的乐观文案 (如 "标记中"), 回包到了照常换成新界面

import type { ViewNode } from "./plugin-view";

export const MAX_VIEW_MENU = 8;
export const MAX_VIEW_KEY = 64;
export const MAX_VIEW_PATCH = 50;
export const MAX_VIEW_PENDING = 20;
// 动作请求带 ?patch=1 才表示这个客户端会按 key 换节点; 不带的 (旧端) 宿主照旧回整份界面
export const QUERY_VIEW_PATCH = "patch";
export const VIEW_PATCH_ON = "1";
export type ViewKeyed = { key?: string };
export type ViewPatch = { key: string; node: ViewNode | null };
export const MAX_GRID_COUNT = 5;
export const MAX_VIEW_STARS = 10;
const MAX_YES = 20;
const HEX_RE = /^#[0-9a-fA-F]{6}$/;

type O = Record<string, unknown>;
const isObj = (v: unknown): v is O => typeof v === "object" && v !== null && !Array.isArray(v);

/** 动作的 menu / alt: each 校验里面的每个动作 (不许再带 menu); 回错误文字或 null。 */
export function checkActionExt(a: O, each: (x: unknown, sub: string) => void): string | null {
  if (a.menu !== undefined) {
    if (!Array.isArray(a.menu) || !a.menu.length || a.menu.length > MAX_VIEW_MENU) return `menu 是 1 到 ${MAX_VIEW_MENU} 个动作`;
    if (a.menu.some((m) => isObj(m) && m.menu !== undefined)) return "menu 里的动作不能再带 menu";
    a.menu.forEach((m, i) => each(m, `menu[${i}]`));
  }
  if (a.pending !== undefined && (typeof a.pending !== "string" || !a.pending || a.pending.length > MAX_VIEW_PENDING)) return `pending 是 1 到 ${MAX_VIEW_PENDING} 字`;
  if (a.yes !== undefined && (typeof a.yes !== "string" || !a.yes || a.yes.length > MAX_YES || !a.confirm)) return `yes 是确认键文字 (至多 ${MAX_YES} 字), 只在写了 confirm 时用`;
  if (a.alt !== undefined) {
    if (!a.confirm) return "alt 只在写了 confirm 时用";
    if (isObj(a.alt) && (a.alt.menu !== undefined || a.alt.alt !== undefined)) return "alt 不能再带 menu / alt";
    each(a.alt, "alt");
  }
  return null;
}

/** 格子的 next / count。 */
export const gridExtOk = (v: O) => (v.next === undefined || typeof v.next === "boolean") && (v.count === undefined || (typeof v.count === "string" && [...v.count].length <= MAX_GRID_COUNT));

/** 星级字段: value 是 0 到 max 的整数, max 不超过 MAX_VIEW_STARS。 */
export function starsOk(f: O): boolean {
  const max = f.max === undefined ? MAX_VIEW_STARS : f.max;
  if (!Number.isInteger(max) || (max as number) < 1 || (max as number) > MAX_VIEW_STARS) return false;
  return f.value === undefined || (Number.isInteger(Number(f.value)) && Number(f.value) >= 0 && Number(f.value) <= (max as number));
}

export const accentOk = (v: unknown) => v === undefined || (typeof v === "string" && HEX_RE.test(v));

export const viewKeyOk = (k: unknown): k is string => typeof k === "string" && k.length > 0 && k.length <= MAX_VIEW_KEY;

/** 一棵节点树里带 key 的节点 (任何有 t 的对象都算, 包括行与卡片的 detail); each 收 key 与位置。 */
export function walkViewKeys(v: unknown, at: string, each: (key: unknown, at: string) => void): void {
  if (Array.isArray(v)) return v.forEach((x, i) => walkViewKeys(x, `${at}[${i}]`, each));
  if (!isObj(v)) return;
  if (typeof v.t === "string" && v.key !== undefined) each(v.key, at);
  for (const [k, x] of Object.entries(v)) if (typeof x === "object") walkViewKeys(x, `${at}.${k}`, each);
}

/** 节点 key: 1 到 MAX_VIEW_KEY 字, 整个界面里不重复。 */
export function checkViewKeys(nodes: unknown): string[] {
  const seen = new Set<string>();
  const errs: string[] = [];
  walkViewKeys(nodes, "nodes", (k, at) => {
    if (!viewKeyOk(k)) errs.push(`${at}: key 是 1 到 ${MAX_VIEW_KEY} 字`);
    else if (seen.has(k)) errs.push(`${at}: key "${k}" 重复`);
    else seen.add(k);
  });
  return errs;
}
