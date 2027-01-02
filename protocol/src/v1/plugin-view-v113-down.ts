import { MAX_VIEW_TEXT, type ViewAction, type ViewNode, type ViewRow } from "./plugin-view";
import { MAX_BARS } from "./plugin-view-bars";
import { VIEW_STEP_STATE, type ViewConfirm, type ViewSegmented, type ViewStep, type ViewV113Node } from "./plugin-view-v113";

// 1.13 的老客户端降级 (方案 v5 第 3.3 节最后一列): 客户端在 ?vf= 里列出画得了的标记, 没列的新节点换成老节点, 新字段换成老写法或去掉;
// 由 plugin-view-compat.ts 的 downgradeView 逐个节点调, 服务端取界面与动作回包时已经走它, 插件不用分端。
export const VIEW_FEATS_V113 = ["metric", "meter", "status", "badges", "segmented", "kbd", "code", "copy", "timeline", "steps", "avatars", "chart", "md", "toolbar", "columns", "head", "lead", "tabx", "emptyx", "facts", "pop", "ask", "toastx"] as const;
export type ViewFeatV113 = (typeof VIEW_FEATS_V113)[number];

type O = Record<string, unknown>;
// 方法写法: ReadonlySet<ViewFeat> 能直接传进来
type Has = { has(f: string): boolean };
const SECTION = "section" as const;
const MASK = "••••••";
const CUT = "…";
const MORE = "更多";
const SEP_KBD = " + ";
const BAR_KINDS: readonly string[] = ["line", "area", "bar"];
const keyed = (n: O): { key?: string } => (typeof n.key === "string" ? { key: n.key } : {});
const cut = (s: string, max = MAX_VIEW_TEXT) => (s.length > max ? `${s.slice(0, max - 1)}${CUT}` : s);
const omit = (o: O, keys: readonly string[]): O => Object.fromEntries(Object.entries(o).filter(([k]) => !keys.includes(k)));
const section = (n: O, nodes: ViewNode[], title?: string): O => ({ t: SECTION, ...keyed(n), ...(title ? { title } : {}), nodes });

/** 分段退成自动提交的下拉表单: 字段名就是分段 id, 提交时 form 一样是 { [id]: value }。 */
function segForm(s: ViewSegmented): ViewNode {
  const options = s.items.map((i) => ({ value: i.value, label: i.count ? `${i.label} ${i.count}` : i.label }));
  return { t: "form", id: s.id, auto: true, fields: [{ name: s.id, label: s.label ?? s.id, type: "select", options, ...(s.value !== undefined ? { value: s.value } : {}) }], actions: [s.action] };
}

const stepRow = (s: ViewStep): ViewRow => ({ id: s.id, title: s.title, ...(s.note ? { subtitle: s.note } : {}), badges: [{ text: VIEW_STEP_STATE[s.status].label, tone: VIEW_STEP_STATE[s.status].tone }], dim: s.status === "todo" });

/** 一个 1.13 新节点按能力降级; 认得的原样返回, 不是 1.13 节点返回 undefined。 */
function newNode(n: O, has: Has): O | undefined {
  const t = n.t as ViewV113Node["t"];
  if (!(VIEW_FEATS_V113 as readonly string[]).includes(t)) return undefined;
  if (has.has(t)) return n;
  const k = keyed(n);
  switch (t) {
    case "metric": {
      const m = n as Extract<ViewV113Node, { t: "metric" }>;
      const hint = m.hint ?? m.delta?.text;
      return { t: "stats", ...k, items: [{ label: m.label, value: m.unit ? `${m.value} ${m.unit}` : m.value, ...(m.tone ? { tone: m.tone } : {}), ...(hint ? { hint } : {}) }] };
    }
    case "meter": {
      const m = n as Extract<ViewV113Node, { t: "meter" }>;
      const max = m.max ?? 100;
      const v = m.segments ? m.segments.reduce((a, s) => a + s.value, 0) : m.value;
      return { t: "progress", ...k, i: Math.round(Math.min(v, max)), n: Math.max(1, Math.round(max)), ...(m.label ? { label: m.label } : {}), ...(m.tone ? { tone: m.tone } : {}) };
    }
    case "status": {
      const s = n as Extract<ViewV113Node, { t: "status" }>;
      return { t: "text", ...k, text: cut(s.hint ? `${s.text} · ${s.hint}` : s.text), ...(s.tone ? { tone: s.tone } : {}) };
    }
    case "badges":
      return { t: "chips", ...k, items: (n.items as { text: string }[]).map((b) => b.text) };
    case "segmented":
      return { ...segForm(n as unknown as ViewSegmented), ...k };
    case "kbd": {
      const keys = (n.keys as string[]).join(SEP_KBD);
      return { t: "text", ...k, text: n.label ? `${String(n.label)} ${keys}` : keys, size: "s" };
    }
    case "code": {
      const body: ViewNode = { t: "text", text: cut(n.code as string), size: "s" };
      return n.title ? section(n, [body], n.title as string) : { ...body, ...k };
    }
    case "copy":
      return { t: "kv", ...k, items: [{ label: n.label as string, value: n.mask ? MASK : cut(n.value as string) }] };
    case "timeline": {
      const items = (n.items as Extract<ViewV113Node, { t: "timeline" }>["items"]).map((x) => ({ id: x.id, time: x.time, text: x.title, ...(x.who ? { label: x.who } : {}), ...(x.tone ? { tone: x.tone } : {}), ...(x.text ? { note: x.text } : {}) }));
      return { t: "rail", ...k, items, ...(n.peek ? { peek: n.peek } : {}), ...(n.empty ? { empty: n.empty } : {}) };
    }
    case "steps":
      return { t: "list", ...k, rows: (n.items as ViewStep[]).map(stepRow) };
    case "avatars": {
      const names = (n.items as { name: string }[]).map((a) => a.name);
      const max = typeof n.max === "number" ? n.max : names.length;
      return { t: "chips", ...k, items: names.slice(0, max), ...(n.label ? { title: n.label } : {}) };
    }
    case "chart": {
      const c = n as Extract<ViewV113Node, { t: "chart" }>;
      // 单系列的折线 / 面积 / 柱状退成老柱状图 (卡片插槽也收它), 别的退成表
      const s0 = c.series[0]!;
      if (c.series.length === 1 && BAR_KINDS.includes(c.kind) && c.labels.length <= MAX_BARS && s0.values.every((x) => x >= 0)) return { t: "bars", ...k, labels: c.labels, series: [{ label: s0.name, values: s0.values }], ...(c.title ? { title: c.title } : {}) };
      const unit = c.unit ? ` ${c.unit}` : "";
      const table: ViewNode = { t: "table", cols: ["", ...c.series.map((s) => s.name)], rows: c.labels.map((l, i) => [l, ...c.series.map((s) => `${s.values[i]}${unit}`)]) };
      return c.title ? section(n, [table], c.title) : { ...table, ...k };
    }
    case "md": {
      const parts = (n.text as string).split(/\n{2,}/).map((p) => p.trim()).filter(Boolean).map((p): ViewNode => ({ t: "text", text: cut(p) }));
      return section(n, parts);
    }
    case "toolbar": {
      const bar = n as Extract<ViewV113Node, { t: "toolbar" }>;
      const nodes: ViewNode[] = [];
      if (bar.search) nodes.push({ t: "form", id: bar.search.id, auto: true, fields: [{ name: bar.search.id, label: bar.search.placeholder ?? bar.search.id, type: "text", ...(bar.search.placeholder ? { placeholder: bar.search.placeholder } : {}), ...(bar.search.value !== undefined ? { value: bar.search.value } : {}) }], actions: [bar.search.action] });
      if (bar.segmented) nodes.push(segForm(bar.segmented));
      if (bar.actions?.length) nodes.push({ t: "actions", items: bar.actions });
      return section(n, nodes);
    }
    case "columns":
      return section(n, n.nodes as ViewNode[]);
  }
}

/** 已有节点的 1.13 字段: section 头部动作挪进段尾一排按钮, empty 的动作同理, 页签计数并进 badge, kv 去掉排法。 */
function extNode(n: O, has: Has): O {
  if (n.t === SECTION && !has.has("head") && ["icon", "badge", "count", "actions", "menu"].some((x) => x in n)) {
    const acts = [...((n.actions as ViewAction[] | undefined) ?? []), ...(n.menu ? [{ call: "menu", label: MORE, menu: n.menu as ViewAction[] }] : [])];
    const rest = omit(n, ["icon", "badge", "count", "actions", "menu"]);
    return acts.length ? { ...rest, nodes: [...(rest.nodes as ViewNode[]), { t: "actions", items: acts }] } : rest;
  }
  if (n.t === "empty" && !has.has("emptyx") && ["title", "icon", "action"].some((x) => x in n)) {
    const body = { ...omit(n, ["title", "icon", "action", "key"]), text: n.title ? `${String(n.title)}: ${String(n.text)}` : n.text };
    return n.action ? section(n, [body as ViewNode, { t: "actions", items: [n.action as ViewAction] }]) : { ...body, ...keyed(n) };
  }
  if (n.t === "tabs" && !has.has("tabx")) return { ...n, items: (n.items as O[]).map((p) => ({ ...omit(p, ["icon", "count"]), ...(p.count && !p.badge ? { badge: p.count } : {}) })) };
  if (n.t === "kv" && !has.has("facts")) return { ...omit(n, ["layout"]), items: (n.items as O[]).map((c) => omit(c, ["copy"])) };
  return n;
}

/** 节点降级入口: 先看新节点, 再看老节点上的新字段。 */
export function downV113Node(n: O, has: Has): O {
  return newNode(n, has) ?? extNode(n, has);
}

/** 行的 lead / meta / kbd: meta 没有 value 时顶上 value, kbd 并进次行, lead 去掉。 */
function downRow(r: O): O {
  const rest = omit(r, ["lead", "meta", "kbd"]);
  if (r.meta && rest.value === undefined) rest.value = r.meta;
  if (Array.isArray(r.kbd) && r.kbd.length) rest.subtitle = cut([rest.subtitle, (r.kbd as string[]).join(SEP_KBD)].filter(Boolean).join(" · "));
  return rest;
}

/** 确认框对象形退成字符串 confirm ("标题 说明", 问句在前时 confirmParts 拆得回来), 确认键文字进 yes, 语气补到动作上。 */
function downAsk(a: O): O {
  const q = a.ask as ViewConfirm;
  const rest = omit(a, ["ask"]);
  const title = q.title.endsWith("?") ? q.title : `${q.title}?`;
  return { ...rest, confirm: cut(q.text ? `${title} ${q.text}` : title), ...(q.yes ? { yes: q.yes } : {}), ...(q.tone && !a.tone ? { tone: q.tone } : {}) };
}

/** 不是节点的对象 (行, 动作, 格子) 上的 1.13 字段。 */
export function downV113Plain(o: O, has: Has): O {
  let out = o;
  if (typeof o.call === "string") {
    if (o.ask !== undefined && !has.has("ask")) out = downAsk(out);
    if (o.pop !== undefined && !has.has("pop")) out = omit(out, ["pop"]);
  }
  if (typeof o.id === "string" && typeof o.title === "string" && ("lead" in o || "meta" in o || "kbd" in o) && !has.has("lead")) out = downRow(out);
  return out;
}

/** 回执的 tone / undo: 老客户端只认 toast 一句话。 */
export function downV113Reply<R extends O>(r: R, has: Has): R {
  return has.has("toastx") ? r : (omit(r, ["tone", "undo"]) as R);
}

