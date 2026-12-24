import type { ViewAction, ViewBadge, ViewTone } from "./plugin-view";

// ---- 1.11 (#1308, #1196 todo 看板前置): 看板; 通用节点, 不点名哪个插件 ----
/** 最多几列, 每列最多几张卡; 两端同值。 */
export const MAX_KANBAN_COLS = 8;
export const MAX_KANBAN_CARDS = 100;
/**
 * 一张卡: title 一行, meta 是次行一样次要信息 (截止, 仓库), tone 给次行上色 (逾期 danger);
 * ring 是勾选圈的颜色 (待办拿它表示优先级), done 为真时圈打勾、标题划线变淡; badge 是右上角一个小标签。
 */
export type ViewKanbanCard = { id: string; title: string; meta?: string; tone?: ViewTone; ring?: ViewTone; done?: boolean; badge?: ViewBadge };
/** 一列: title 是列头, count 写在列头右边 (不写就是卡片数), tone 是列头小圆点的颜色, empty 是这一列没卡时的一句。 */
export type ViewKanbanColumn = { id: string; title: string; count?: string; tone?: ViewTone; cards: ViewKanbanCard[]; empty?: string };
/**
 * 看板节点 (KitKanban): 一列一种状态, 横向排开 (手机横滑, 列宽占屏宽大半露出下一列的边; 电脑并排)。
 * 动作都回到本插件的 act, 客户端补上参数: check / open 加 id, move 加 id 与 to (目标列 id)。
 * check 给了卡片才有勾选圈; open 给了卡片能点; move 给了 Web 能把卡拖到别的列, 两端卡片菜单里有 "移到 <列>"。
 */
export type ViewKanbanNode = { t: "kanban"; columns: ViewKanbanColumn[]; title?: string; check?: ViewAction; open?: ViewAction; move?: ViewAction; empty?: string };

type Checker = { text: (v: unknown, opt?: boolean) => boolean; tone: (v: unknown) => boolean; badge: (at: string, v: unknown) => void; fail: (at: string, msg: string) => void; action: (at: string, v: unknown) => void; count: (n: number) => void };

const obj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const id = (k: Checker, v: unknown) => typeof v === "string" && v.length > 0 && k.text(v);

/** 看板节点的校验, 由 plugin-view.ts 的 checkPluginView 调。卡片 id 全板唯一 (move 只带卡片 id)。 */
export function checkKanbanNode(k: Checker, at: string, n: Record<string, unknown>): void {
  if (!k.text(n.title, true) || !k.text(n.empty, true)) k.fail(at, "title / empty 太长");
  for (const a of ["check", "open", "move"] as const) if (n[a] !== undefined) k.action(`${at}.${a}`, n[a]);
  const cols = n.columns;
  if (!Array.isArray(cols) || cols.length > MAX_KANBAN_COLS) return k.fail(`${at}.columns`, `columns 是至多 ${MAX_KANBAN_COLS} 列`);
  const colIds = new Set<string>();
  const cardIds = new Set<string>();
  cols.forEach((c, i) => {
    const here = `${at}.columns[${i}]`;
    if (!obj(c) || !id(k, c.id) || !k.text(c.title)) return k.fail(here, "一列要有 id 与 title");
    if (colIds.has(c.id as string)) k.fail(here, `列 id 重复: ${String(c.id)}`);
    colIds.add(c.id as string);
    if (!k.text(c.count, true) || !k.text(c.empty, true) || !k.tone(c.tone)) k.fail(here, "count / empty / tone 不合法");
    if (!Array.isArray(c.cards) || c.cards.length > MAX_KANBAN_CARDS) return k.fail(`${here}.cards`, `cards 是至多 ${MAX_KANBAN_CARDS} 张`);
    k.count(c.cards.length + 1);
    c.cards.forEach((x, j) => {
      const at2 = `${here}.cards[${j}]`;
      if (!obj(x) || !id(k, x.id) || !k.text(x.title)) return k.fail(at2, "一张卡要有 id 与 title");
      if (cardIds.has(x.id as string)) k.fail(at2, `卡片 id 重复: ${String(x.id)}`);
      cardIds.add(x.id as string);
      if (!k.text(x.meta, true) || !k.tone(x.tone) || !k.tone(x.ring) || !(x.done === undefined || typeof x.done === "boolean")) k.fail(at2, "meta / tone / ring / done 不合法");
      if (x.badge !== undefined) k.badge(`${at2}.badge`, x.badge);
    });
  });
}
