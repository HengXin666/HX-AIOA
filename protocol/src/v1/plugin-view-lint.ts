import type { PluginView, ViewAction, ViewNode, ViewRow, ViewTreeNode } from "./plugin-view";
import { isUiIcon } from "./ui-kit";

// 插件界面的写法检查 (#214): 校验 (checkPluginView) 管 "合不合法", 这里管 "是不是在手搓":
// 能用专门节点表达的却拼成文字, 次要信息常驻, 操作过多, 用按钮假装导航。运行时只告警; 插件单测经 expectView 当错误,
// 确有理由时按规则 id 豁免 (要写理由)。每条告警形如 "[规则 id] 位置: 说明"。
export const LINT_RULES = {
  "loud-text": "带色 text 当提示, 换成 banner",
  "big-title": "大号 text 当标题, 标题交给 section 或插槽外框",
  "packed-note": "note 里拼了几段数字, 拆成 facts",
  "row-actions": "一行点开后操作太多, 少用的放进编辑界面",
  "many-stats": "同一层多排 stats, 合成一排或放进 section",
  "wide-kv": "kv 格子太多, 放进 fold 的 section",
  "table-cols": "table 列数不对, 一两列用 list 或 kv, 超过 6 列放不下",
  "text-list": "连续多段 text 当列表, 用 list",
  "fake-nav": "一排导航按钮, 页内导航用 tabs",
  icon: "图标不在 UI_ICONS 里, 两端可能画不出来",
  "hero-top": "hero 是页头, 只放在界面顶层最前 (前面只许有 banner)",
  "thin-sheet": "sheet 里只有一两段文字, 直接放出来或用 fold 的 section",
  "optimistic-pending": "动作有 optimistic 就会立刻变, 不用再写 pending",
} as const;
export type LintRule = keyof typeof LINT_RULES;

const MAX_ROW_ACTIONS = 5;
const MAX_OPEN_KV = 8;
const MAX_TEXT_RUN = 3;
const MAX_TABLE_COLS = 6;
const MIN_NAV = 3;
const LOUD = new Set(["danger", "warning", "success"]);
// note 里用分隔符拼了两段以上带数字的内容: "历史最低 ¥12 · 目标 ¥10"
const PACKED = /\d[^·|/,;]*[·|/;][^·|/;]*\d/;
// 动作名像在切页面: tab / view / page / nav / go 开头
const NAV_CALL = /^(tab|view|page|nav|go)([A-Z_.-]|$)/;

type Ctx = { out: string[] };
const warn = (c: Ctx, rule: LintRule, at: string, extra = "") => void c.out.push(`[${rule}] ${at}: ${LINT_RULES[rule]}${extra}`);

function icon(c: Ctx, at: string, a: ViewAction | undefined): void {
  if (a?.icon !== undefined && !isUiIcon(a.icon)) warn(c, "icon", at, ` (${a.icon})`);
  if (a?.optimistic && a.pending) warn(c, "optimistic-pending", at);
}

function row(c: Ctx, at: string, r: ViewRow): void {
  if (r.note && PACKED.test(r.note)) warn(c, "packed-note", at);
  if ((r.actions?.length ?? 0) > MAX_ROW_ACTIONS) warn(c, "row-actions", at, ` (超过 ${MAX_ROW_ACTIONS} 个)`);
  r.actions?.forEach((a, i) => icon(c, `${at}.actions[${i}]`, a));
  // 行的详情里出错说明可以带色, 只查结构
  if (r.detail) nodes(c, `${at}.detail`, r.detail, false);
}

function tree(c: Ctx, at: string, gs: readonly ViewTreeNode[]): void {
  gs.forEach((g, i) => {
    const here = `${at}[${i}]`;
    g.rows?.forEach((r, j) => row(c, `${here}.rows[${j}]`, r));
    if (g.children) tree(c, `${here}.children`, g.children);
  });
}

/** loud: 这一层的带色 text 算不算 "当提示用" (顶层, section, tabs 里算; 行的详情里不算)。 */
function nodes(c: Ctx, at: string, list: readonly ViewNode[], loud: boolean, top = false): void {
  let texts = 0;
  let stats = 0;
  list.forEach((n, i) => {
    const here = `${at}[${i}]`;
    if (n.t === "hero" && (!top || list.slice(0, i).some((x) => x.t !== "banner"))) warn(c, "hero-top", here);
    texts = n.t === "text" ? texts + 1 : 0;
    if (texts === MAX_TEXT_RUN) warn(c, "text-list", here);
    switch (n.t) {
      case "text":
        if (loud && n.tone && LOUD.has(n.tone)) warn(c, "loud-text", here);
        if (loud && n.size === "l") warn(c, "big-title", here);
        return;
      case "stats":
        stats += 1;
        if (stats === 2) warn(c, "many-stats", here);
        return;
      case "kv":
        if (n.items.length > MAX_OPEN_KV) warn(c, "wide-kv", here);
        return;
      case "table":
        if (n.cols.length <= 2 || n.cols.length > MAX_TABLE_COLS) warn(c, "table-cols", here);
        return;
      case "list":
        return n.rows.forEach((r, j) => row(c, `${here}.rows[${j}]`, r));
      case "tree":
        return tree(c, `${here}.nodes`, n.nodes);
      case "section":
        return nodes(c, `${here}.nodes`, n.nodes, loud);
      case "tabs":
        return n.items.forEach((p, j) => nodes(c, `${here}.items[${j}].nodes`, p.nodes, true));
      case "actions":
        if (n.items.length >= MIN_NAV && n.items.every((a) => NAV_CALL.test(a.call))) warn(c, "fake-nav", here);
        return n.items.forEach((a, j) => icon(c, `${here}.items[${j}]`, a));
      case "banner":
        return icon(c, here, n.action);
      case "group":
        if (n.icon !== undefined && !isUiIcon(n.icon)) warn(c, "icon", here, ` (${n.icon})`);
        return nodes(c, `${here}.nodes`, n.nodes, loud);
      case "cards":
        return n.items.forEach((x, j) => x.detail && nodes(c, `${here}.items[${j}].detail`, x.detail, false));
      case "posters":
        return n.items.forEach((x, j) => (icon(c, `${here}.items[${j}]`, x.action), icon(c, `${here}.items[${j}].quick`, x.quick), icon(c, `${here}.items[${j}].aux`, x.aux), x.menu?.forEach((m, k) => icon(c, `${here}.items[${j}].menu[${k}]`, m))));
      case "hero":
        return (n.actions ?? []).concat(n.rating?.action ?? []).forEach((a, j) => icon(c, `${here}.actions[${j}]`, a));
      case "rating":
        return icon(c, here, n.action);
      case "chips":
        return n.items.forEach((x, j) => typeof x !== "string" && icon(c, `${here}.items[${j}]`, x.action));
      case "sheet":
        if (n.icon !== undefined && !isUiIcon(n.icon)) warn(c, "icon", here, ` (${n.icon})`);
        if (n.nodes.length <= 2 && n.nodes.every((x) => x.t === "text")) warn(c, "thin-sheet", here);
        return nodes(c, `${here}.nodes`, n.nodes, loud);
      case "grid":
        return n.items.forEach((x, j) => icon(c, `${here}.items[${j}]`, x.action));
      case "flow":
        return (["check", "open", "link", "unlink"] as const).forEach((k) => icon(c, `${here}.${k}`, n[k]));
      default:
        return;
    }
  });
}

/** 手搓写法的告警; 空数组就是干净的。不改界面, 不挡下发。 */
export function lintPluginView(v: PluginView): string[] {
  const c: Ctx = { out: [] };
  nodes(c, "nodes", v.nodes, true, true);
  return c.out;
}

/** 告警的规则 id (豁免按它精确匹配)。 */
export const lintRuleOf = (w: string): string => /^\[([\w-]+)\]/.exec(w)?.[1] ?? "";
