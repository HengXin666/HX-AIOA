import type { ViewAction, ViewTone } from "./plugin-view";

// ---- 1.7 (#1104): 依赖流 (事项 + 前置), 照 NextTodo 的轨道列表与关系图; 通用节点, 不点名待办 ----
/** 一项的状态: 可做, 等待中 (前置没完), 已完成, 已放弃, 挂起; 两端画法同 NextTodo 的勾选圈。 */
export const VIEW_FLOW_STATES = ["next", "wait", "done", "drop", "hold"] as const;
export type ViewFlowState = (typeof VIEW_FLOW_STATES)[number];
/** 一项最多几个前置; 同待办的 MAX_TODO_AFTER。 */
export const MAX_FLOW_AFTER = 20;
/**
 * 一项: after 是前置的 id (指向不在这一组的忽略); meta 是次行一样次要信息 (截止, "等 2 项"), tone 给它上色 (逾期 danger, 今天 warning);
 * unlocks: 做完马上能开始的后续数, 次行写 "解锁 N 项"; place: 不在这一组里的事项所在的分组名 (关系图里虚线框)。
 * ring (1.8, #1160): 可做的勾选圈换这个颜色 (待办拿它表示优先级, 同 NextTodo 事项行的彩色圈); 别的状态照旧。
 */
export type ViewFlowItem = { id: string; title: string; state: ViewFlowState; after?: string[]; meta?: string; tone?: ViewTone; unlocks?: number; place?: string; ring?: ViewTone };
/**
 * 依赖流节点: 列表 (左侧轨道画依赖) 与关系图 (分层画布) 两种看法, graph 为真时顶部给 列表 | 关系图 分段, show 是默认看法。
 * 动作都回到本插件的 act, 客户端补上参数: check / open 加 id, link / unlink 加 from (前置) 与 to (后续)。
 * open 给了行就能点 (点圈以外的地方); 宿主可以接管 (待办页打开自己的详情, #1160), 不接管才回到 act。
 * link 给了关系图才有 "连线"; 连出环在客户端先拦 (flowCycle), 服务端照样再查。
 */
export type ViewFlowNode = {
  t: "flow";
  items: ViewFlowItem[];
  title?: string;
  count?: string;
  graph?: boolean;
  show?: "list" | "graph";
  check?: ViewAction;
  open?: ViewAction;
  link?: ViewAction;
  unlink?: ViewAction;
  empty?: string;
};
export const VIEW_FLOW_SHOWS = ["list", "graph"] as const;
/** 列表轨道最多几列, 超过就不画连线 (手机 3, 电脑 5); 两端同值。 */
export const FLOW_RAIL_MAX = { phone: 3, desk: 5 } as const;
export const FLOW_ENDED: readonly ViewFlowState[] = ["done", "drop"];
export const flowEnded = (s: ViewFlowState): boolean => FLOW_ENDED.includes(s);

type Checker = { text: (v: unknown, opt?: boolean) => boolean; tone: (v: unknown) => boolean; fail: (at: string, msg: string) => void; action: (at: string, v: unknown) => void; count: (n: number) => void };

/** 依赖流节点的校验, 由 plugin-view.ts 的 checkPluginView 调。 */
export function checkFlowNode(k: Checker, at: string, n: Record<string, unknown>, maxList: number): void {
  if (!k.text(n.title, true) || !k.text(n.count, true) || !k.text(n.empty, true)) k.fail(at, "title / count / empty 太长");
  if (!(n.graph === undefined || typeof n.graph === "boolean") || !(n.show === undefined || (VIEW_FLOW_SHOWS as readonly unknown[]).includes(n.show))) k.fail(at, "graph 是布尔, show 是 list / graph");
  for (const a of ["check", "open", "link", "unlink"] as const) if (n[a] !== undefined) k.action(`${at}.${a}`, n[a]);
  const items = n.items;
  if (!Array.isArray(items) || items.length > maxList) return k.fail(`${at}.items`, `必须是数组 (最多 ${maxList} 个)`);
  k.count(items.length);
  const ids = new Set<string>();
  items.forEach((x, i) => {
    const here = `${at}.items[${i}]`;
    if (typeof x !== "object" || x === null || Array.isArray(x)) return k.fail(here, "一项要是对象");
    const v = x as Record<string, unknown>;
    if (typeof v.id !== "string" || !v.id || !k.text(v.id) || !k.text(v.title) || !(VIEW_FLOW_STATES as readonly unknown[]).includes(v.state)) return k.fail(here, `一项要有 id, title 与 state (${VIEW_FLOW_STATES.join("/")})`);
    if (ids.has(v.id)) k.fail(here, `id 重复: ${v.id}`);
    ids.add(v.id);
    if (v.after !== undefined && !(Array.isArray(v.after) && v.after.length <= MAX_FLOW_AFTER && v.after.every((a) => typeof a === "string" && a.length > 0 && k.text(a)))) k.fail(here, `after 是至多 ${MAX_FLOW_AFTER} 个 id`);
    if (!k.text(v.meta, true) || !k.text(v.place, true) || !k.tone(v.tone) || !k.tone(v.ring) || !(v.unlocks === undefined || (Number.isInteger(v.unlocks) && (v.unlocks as number) >= 0))) k.fail(here, "meta / place / tone / ring / unlocks 不合法");
  });
}
