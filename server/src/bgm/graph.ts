import { MAX_VIEW_LIST, type ViewNode, type ViewRow } from "@hx-aioa/protocol";
import { ui } from "../plugins/sdk/view";
import type { BgmRelated } from "./related";

// 关系图谱第一片 (#978): 关联条目按关系分组排成可读的列表, 不引图库;
// 系列线 (前传 → 本作 → 续集) 在最前, 其余按 主线与番外 / 原作与改编 / 衍生 / 音乐 / 游戏 / 其他 分组, 每行点开进详情;
// 数据与 "关联作品" 段同一份 (related.ts 的缓存), 不多打 bgm
const BOOK = 1;
const MUSIC = 3;
const GAME = 4;
const TYPE_LABEL: Record<number, string> = { 1: "书籍", 2: "动画", 3: "音乐", 4: "游戏", 6: "三次元" };
const BEFORE = ["前传"];
const AFTER = ["续集"];
const GROUPS: { title: string; has: (r: BgmRelated) => boolean }[] = [
  { title: "主线与番外", has: (r) => ["主线故事", "番外篇", "总集篇", "全集", "不同演绎"].includes(r.relation) },
  { title: "原作与改编", has: (r) => ["原作", "改编"].includes(r.relation) || r.type === BOOK },
  { title: "衍生", has: (r) => ["衍生", "不同世界观", "相同世界观", "角色出演", "前作相关"].includes(r.relation) },
  { title: "音乐", has: (r) => r.type === MUSIC },
  { title: "游戏", has: (r) => r.type === GAME },
];
const OTHER = "其他";

function row(r: BgmRelated, arrow = ""): ViewRow {
  const kind = r.type !== undefined ? TYPE_LABEL[r.type] : undefined;
  return {
    id: String(r.id),
    title: r.nameCn || r.name || `#${r.id}`,
    subtitle: [arrow + (r.relation || "关联"), kind].filter(Boolean).join(" · "),
    value: "",
    actions: [ui.action("detail", "看详情", { args: { subject: r.id } })],
    pin: true,
  };
}

// 每组最多几行 (#2271): 长寿番 (柯南) 关联几百部, 超协议列表上限 (MAX_VIEW_LIST) 或整页节点上限就报界面不合法
const GROUP_MAX = Math.min(60, MAX_VIEW_LIST);
const capped = (rows: ViewRow[], total: number): ViewRow[] =>
  total <= GROUP_MAX ? rows : [...rows.slice(0, GROUP_MAX - 1), { id: "more", title: `还有 ${total - GROUP_MAX + 1} 部没列出`, subtitle: "去 bgm.tv 条目页看全部关联", value: "", dim: true }];

/** 分组: 每个条目只进一组 (系列线优先, 再按 GROUPS 顺序, 都不是进 "其他"); 组内保持传入顺序。 */
export function graphGroups(list: BgmRelated[]): { title: string; rows: ViewRow[]; total: number }[] {
  const left = [...list];
  const take = (has: (r: BgmRelated) => boolean) => {
    const got = left.filter(has);
    for (const g of got) left.splice(left.indexOf(g), 1);
    return got;
  };
  const before = take((r) => BEFORE.includes(r.relation));
  const after = take((r) => AFTER.includes(r.relation));
  const out: { title: string; rows: ViewRow[]; total: number }[] = [];
  if (before.length || after.length) {
    const self: ViewRow = { id: "self", title: "本作", subtitle: "你正在看的这部", value: "", dim: true };
    const rows = [...before.map((r) => row(r, "↑ ")), self, ...after.map((r) => row(r, "↓ "))];
    out.push({ title: "系列", rows: capped(rows, rows.length), total: before.length + after.length });
  }
  for (const g of GROUPS) {
    const got = take(g.has);
    if (got.length) out.push({ title: g.title, rows: capped(got.map((r) => row(r)), got.length), total: got.length });
  }
  if (left.length) out.push({ title: OTHER, rows: capped(left.map((r) => row(r)), left.length), total: left.length });
  return out;
}

/** 详情里的 "关系图谱" 段: 默认收起, 摘要写各组条数; 没有关联不出这一段 ("关联作品" 已说清)。 */
export function graphNodes(list: BgmRelated[]): ViewNode[] {
  const groups = graphGroups(list);
  if (!groups.length) return [];
  const summary = groups.map((g) => `${g.title} ${g.total}`).join(" · ");
  return [ui.section("关系图谱", groups.map((g) => ui.group(g.title, [ui.list(g.rows)], { count: `${g.total} 部` })), { fold: true, summary })];
}
