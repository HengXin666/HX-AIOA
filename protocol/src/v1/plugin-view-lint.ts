import type { PluginView, ViewAction, ViewNode, ViewRow } from "./plugin-view";
import { isUiIcon } from "./ui-kit";

// 插件界面的写法检查 (#214): 校验 (checkPluginView) 管 "合不合法", 这里管 "是不是在手搓":
// 能用专门节点表达的却拼成文字, 次要信息常驻, 动作堆在行上。运行时只告警; 插件单测经 expectView 当错误。
const MAX_ROW_ACTIONS = 3;
const MAX_OPEN_KV = 8;
const MAX_TEXT_RUN = 3;
const MAX_TABLE_COLS = 6;
const LOUD = new Set(["danger", "warning", "success"]);
// note 里用分隔符拼了两段以上带数字的内容: "历史最低 ¥12 · 目标 ¥10"
const PACKED = /\d[^·|/,;]*[·|/;][^·|/;]*\d/;

type Ctx = { out: string[] };
const warn = (c: Ctx, at: string, msg: string) => void c.out.push(`${at}: ${msg}`);

function icon(c: Ctx, at: string, a: ViewAction | undefined): void {
  if (a?.icon !== undefined && !isUiIcon(a.icon)) warn(c, at, `图标 ${a.icon} 不在 UI_ICONS 里, 两端可能画不出来`);
}

function row(c: Ctx, at: string, r: ViewRow): void {
  if (r.note && PACKED.test(r.note)) warn(c, at, "note 里拼了几段数字, 拆成 facts (每项一格)");
  if ((r.actions?.length ?? 0) > MAX_ROW_ACTIONS) warn(c, at, `一行超过 ${MAX_ROW_ACTIONS} 个操作, 少用的放进 detail`);
  r.actions?.forEach((a, i) => icon(c, `${at}.actions[${i}]`, a));
  if (r.detail) nodes(c, `${at}.detail`, r.detail, false);
}

function nodes(c: Ctx, at: string, list: readonly ViewNode[], top: boolean): void {
  let texts = 0;
  let stats = 0;
  list.forEach((n, i) => {
    const here = `${at}[${i}]`;
    texts = n.t === "text" ? texts + 1 : 0;
    if (texts === MAX_TEXT_RUN) warn(c, here, `连续 ${MAX_TEXT_RUN} 段 text, 这是列表就用 list`);
    switch (n.t) {
      case "text":
        if (top && n.tone && LOUD.has(n.tone)) warn(c, here, "顶层带色的 text 当提示用, 换成 banner");
        if (n.size === "l" && top) warn(c, here, "大号 text 当标题用, 标题交给 section 或插槽外框");
        return;
      case "stats":
        stats += 1;
        if (top && stats === 2) warn(c, here, "顶层多排 stats, 合成一排或放进 section");
        return;
      case "kv":
        if (n.items.length > MAX_OPEN_KV) warn(c, here, `kv 超过 ${MAX_OPEN_KV} 格, 放进 fold 的 section`);
        return;
      case "table":
        if (n.cols.length <= 2) warn(c, here, "一两列的 table, 用 list 或 kv");
        if (n.cols.length > MAX_TABLE_COLS) warn(c, here, `table 超过 ${MAX_TABLE_COLS} 列, 电脑宽度也放不下`);
        return;
      case "list":
        return n.rows.forEach((r, j) => row(c, `${here}.rows[${j}]`, r));
      case "tree":
        return;
      case "section":
        return nodes(c, `${here}.nodes`, n.nodes, false);
      case "tabs":
        return n.items.forEach((p, j) => nodes(c, `${here}.items[${j}].nodes`, p.nodes, true));
      case "actions":
        return n.items.forEach((a, j) => icon(c, `${here}.items[${j}]`, a));
      case "banner":
        return icon(c, here, n.action);
      default:
        return;
    }
  });
}

/** 手搓写法的告警; 空数组就是干净的。不改界面, 不挡下发。 */
export function lintPluginView(v: PluginView): string[] {
  const c: Ctx = { out: [] };
  nodes(c, "nodes", v.nodes, true);
  return c.out;
}
