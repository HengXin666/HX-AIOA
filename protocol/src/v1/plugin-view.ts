import { API_V1 } from "./constants";

// 插件界面 (plugin-view v1, #209): 服务端插件用自己的代码拼出一棵声明式组件树, 两端用同一套通用渲染器画;
// 没有任意 HTML / JS, 按钮与表单只能回到这个插件自己的 act 处理函数。公开仓库因此不需要任何插件专属界面代码。
export const VIEW_VERSION = 1;
// 清单扩展点: contributes.views[] 声明界面入口; 工作台组件 plugin_view 的 props.view 指向其中一项
export const VIEWS_POINT = "views";
export const ITEM_PLUGIN_VIEW = "plugin_view";
// GET 取界面; POST { call, args, form } 执行动作, 回 ViewReply
export const PATH_PLUGIN_VIEW = `${API_V1}/plugin-view/{id}/{view}`;
export const pluginViewPath = (plugin: string, view: string) => `${API_V1}/plugin-view/${encodeURIComponent(plugin)}/${encodeURIComponent(view)}`;

export const VIEW_TONES = ["default", "muted", "primary", "success", "warning", "danger"] as const;
export type ViewTone = (typeof VIEW_TONES)[number];
// ago: 多久前, in: 多久后 (两端每秒走), clock: 时:分:秒, date: 月-日, datetime: 月-日 时:分
export const VIEW_TIME_FMTS = ["ago", "in", "clock", "date", "datetime"] as const;
export type ViewTimeFmt = (typeof VIEW_TIME_FMTS)[number];
// textarea: 多行文字 (如粘贴一整条抓到的请求); 不认识它的老客户端当单行文字画
export const VIEW_FIELD_TYPES = ["text", "number", "select", "switch", "phone", "code", "textarea"] as const;
export type ViewFieldType = (typeof VIEW_FIELD_TYPES)[number];
export const VIEW_TEXT_SIZES = ["s", "m", "l"] as const;
export type ViewTextSize = (typeof VIEW_TEXT_SIZES)[number];

export const MAX_VIEW_NODES = 800;
export const MAX_VIEW_DEPTH = 4;
export const MAX_VIEW_TEXT = 500;
export const MAX_VIEW_BYTES = 256_000;
export const MAX_VIEW_LIST = 200;
export const MAX_VIEW_ARGS = 20;
// 活动类界面要几秒一刷; 客户端只在页面可见时轮询
export const MIN_VIEW_POLL_S = 5;
export const MAX_VIEW_SPARK = 240;
export const MAX_VIEW_TREE_DEPTH = 6;
export const MAX_VIEW_TABS = 8;
export const MAX_VIEW_FACTS = 6;
export const MAX_VIEW_KPI = 4;

export type ViewScalar = string | number | boolean;
export type ViewTime = { at: number; fmt: ViewTimeFmt };
/** 动作: call 是插件自己定义的动作名; args 原样带回; confirm 给了先让用户确认。 */
export type ViewAction = { call: string; label: string; args?: Record<string, ViewScalar>; confirm?: string; tone?: ViewTone; icon?: string };
export type ViewLink = { label: string; url: string };
// live: 圆点跳动, 表示 "正在进行" (如 Agent 正在干活); 不认识它的老客户端画成普通标签
export type ViewBadge = { text: string; tone?: ViewTone; live?: boolean };
/** 一格数据: 标签 + 值 (或一个时刻, 按 fmt 显示); stats 排成卡片, kv 排成一行行。 */
export type ViewCell = { label: string; value?: string; time?: ViewTime; tone?: ViewTone; hint?: string };
export type ViewField = {
  name: string;
  label: string;
  type: ViewFieldType;
  value?: ViewScalar;
  placeholder?: string;
  options?: { value: string; label: string }[];
  min?: number;
  max?: number;
  hint?: string;
};
/** 列表的一行: 标题, 副标题, 右侧的值与变化, 标签, 时刻, 走势, 链接, 开关, 操作; detail 是点开后的内容, 走势 (spark) 也只在点开后画大图。 */
export type ViewRow = {
  id: string;
  // 1.1: 独立的次要数据 (史低, 目标价, 来源), 两端用 Facts 横排; 不要拼进 note (#211, #214)
  facts?: ViewCell[];
  title: string;
  subtitle?: string;
  value?: string;
  tone?: ViewTone;
  delta?: ViewBadge;
  note?: string;
  dim?: boolean;
  badges?: ViewBadge[];
  time?: ViewTime & { label?: string };
  spark?: number[];
  links?: ViewLink[];
  toggle?: { on: boolean; action: ViewAction };
  actions?: ViewAction[];
  detail?: ViewNode[];
};
/** 树 (分组聚合): 一组的标题, 汇总格子 (如组内最低价, 项数, 降价数), 子组与组内的行; 展开状态由客户端自己记。 */
export type ViewTreeNode = { id: string; title: string; summary?: ViewCell[]; badges?: ViewBadge[]; open?: boolean; children?: ViewTreeNode[]; rows?: ViewRow[] };
export type ViewNode =
  // fold: 默认收起, 只露标题与 summary 一行 (次要信息, 如账号详情), 点标题展开; 不认识它的老客户端照常全部展开
  | { t: "section"; title?: string; summary?: string; fold?: boolean; nodes: ViewNode[] }
  | { t: "text"; text: string; tone?: ViewTone; size?: ViewTextSize }
  | { t: "stats"; items: ViewCell[] }
  | { t: "kv"; items: ViewCell[] }
  | { t: "list"; rows: ViewRow[]; empty?: string }
  | { t: "tree"; nodes: ViewTreeNode[]; empty?: string }
  | { t: "progress"; i: number; n: number; label?: string; tone?: ViewTone; live?: boolean }
  | { t: "table"; cols: string[]; rows: string[][] }
  | { t: "image"; url: string; alt?: string; height?: number }
  | { t: "link"; label: string; url: string }
  | { t: "actions"; items: ViewAction[] }
  | { t: "form"; id: string; fields: ViewField[]; actions: ViewAction[]; auto?: boolean }
  | { t: "banner"; text: string; tone: ViewTone; title?: string; action?: ViewAction }
  | { t: "empty"; text: string; tone?: ViewTone }
  // 1.1: 标签页 (页内导航), 每页一串节点; 选中哪页由客户端记
  | { t: "tabs"; items: ViewTab[] };
export type ViewTab = { id: string; title: string; badge?: string; nodes: ViewNode[] };
export type ViewNodeType = ViewNode["t"];
export const VIEW_NODE_TYPES: readonly ViewNodeType[] = ["section", "text", "stats", "kv", "list", "tree", "progress", "table", "image", "link", "actions", "form", "banner", "empty", "tabs"];
/** data: 本插件的数据 (pdata) 变了就重取; everySec: 定时重取。 */
export type ViewRefresh = { data?: boolean; everySec?: number };
/** 1.2: 这个界面最重点的几个数字, 铃铛数据道的单行小看板读它 (#426); 不写就由客户端从 stats / list 里挑。 */
export type ViewKpi = ViewCell & { delta?: ViewBadge; spark?: number[] };
export type PluginView = { v: typeof VIEW_VERSION; title?: string; nodes: ViewNode[]; refresh?: ViewRefresh; kpi?: ViewKpi[] };
/** 动作的回包: 新界面 (不给就由宿主重取当前界面) 与一句提示。 */
// copy: 客户端放进剪贴板 (如新建令牌的连接提示, 只给这一次), 两端随后照常给 toast (#216)
export type ViewReply = { view?: PluginView; toast?: string; copy?: string };
export type ViewActBody = { call: string; args?: Record<string, ViewScalar>; form?: Record<string, ViewScalar> };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const has = (list: readonly string[], v: unknown) => typeof v === "string" && list.includes(v);
const NAME_RE = /^[a-zA-Z][\w.-]{0,63}$/;
const URL_RE = /^https?:\/\/[^\s]{1,2000}$/;
const IMG_RE = /^https:\/\/[^\s]{1,2000}$/;

type Ctx = { n: number; errs: string[] };
const fail = (c: Ctx, at: string, msg: string) => void c.errs.push(`${at}: ${msg}`);
const text = (v: unknown, opt = false) => (v === undefined ? opt : typeof v === "string" && v.length <= MAX_VIEW_TEXT);
const tone = (v: unknown) => v === undefined || has(VIEW_TONES, v);
const scalar = (v: unknown) => typeof v === "string" || typeof v === "boolean" || (typeof v === "number" && Number.isFinite(v));
const args = (v: unknown) => v === undefined || (isObj(v) && Object.keys(v).length <= MAX_VIEW_ARGS && Object.values(v).every(scalar));
const time = (v: unknown) => v === undefined || (isObj(v) && typeof v.at === "number" && Number.isFinite(v.at) && has(VIEW_TIME_FMTS, v.fmt));
const badge = (v: unknown) => isObj(v) && text(v.text) && tone(v.tone) && (v.live === undefined || typeof v.live === "boolean");

function action(c: Ctx, at: string, a: unknown): void {
  if (!isObj(a) || typeof a.call !== "string" || !NAME_RE.test(a.call)) return fail(c, at, "动作要有 call (字母开头的名字)");
  if (!text(a.label) || !text(a.confirm, true) || !text(a.icon, true) || !tone(a.tone)) fail(c, at, "动作的 label / confirm / icon / tone 不合法");
  if (!args(a.args)) fail(c, at, `args 只能是至多 ${MAX_VIEW_ARGS} 个字符串, 数字或布尔`);
}

function cells(c: Ctx, at: string, v: unknown): void {
  if (!Array.isArray(v) || v.length > MAX_VIEW_LIST) return fail(c, at, "items 必须是数组");
  v.forEach((x, i) => {
    if (!isObj(x) || !text(x.label) || !text(x.value, true) || !text(x.hint, true) || !tone(x.tone) || !time(x.time)) fail(c, `${at}[${i}]`, "格子要有 label, value / time / tone / hint 格式要对");
  });
}

function kpi(c: Ctx, v: unknown): void {
  if (!Array.isArray(v) || !v.length || v.length > MAX_VIEW_KPI) return fail(c, "kpi", `kpi 是 1 到 ${MAX_VIEW_KPI} 格`);
  cells(c, "kpi", v);
  v.forEach((x, i) => {
    if (!isObj(x)) return;
    if (x.delta !== undefined && !badge(x.delta)) fail(c, `kpi[${i}]`, "delta 要是 {text, tone?}");
    if (x.spark !== undefined && !(Array.isArray(x.spark) && x.spark.length <= MAX_VIEW_SPARK && x.spark.every((n) => typeof n === "number" && Number.isFinite(n)))) fail(c, `kpi[${i}]`, `spark 是至多 ${MAX_VIEW_SPARK} 个数`);
  });
}

function field(c: Ctx, at: string, f: unknown): void {
  if (!isObj(f) || typeof f.name !== "string" || !NAME_RE.test(f.name) || !text(f.label) || !has(VIEW_FIELD_TYPES, f.type)) return fail(c, at, `字段要有 name, label 与 type (${VIEW_FIELD_TYPES.join("/")})`);
  if (f.value !== undefined && !scalar(f.value)) fail(c, at, "value 只能是字符串, 数字或布尔");
  if (!text(f.placeholder, true) || !text(f.hint, true)) fail(c, at, "placeholder / hint 太长");
  const opts = f.options;
  if (f.type === "select" && !(Array.isArray(opts) && opts.length > 0 && opts.length <= MAX_VIEW_LIST && opts.every((o) => isObj(o) && text(o.value) && text(o.label)))) fail(c, at, "select 要有 options [{value, label}]");
}

function row(c: Ctx, at: string, r: unknown, depth: number): void {
  if (!isObj(r) || typeof r.id !== "string" || !r.id || !text(r.id) || !text(r.title)) return fail(c, at, "行要有 id 与 title");
  for (const k of ["subtitle", "value", "note"] as const) if (!text(r[k], true)) fail(c, at, `${k} 太长或不是字符串`);
  if (!tone(r.tone) || (r.delta !== undefined && !badge(r.delta)) || !time(r.time)) fail(c, at, "tone / delta / time 不合法");
  if (r.badges !== undefined && !(Array.isArray(r.badges) && r.badges.length <= MAX_VIEW_ARGS && r.badges.every(badge))) fail(c, at, "badges 不合法");
  if (r.spark !== undefined && !(Array.isArray(r.spark) && r.spark.length <= MAX_VIEW_SPARK && r.spark.every((x) => typeof x === "number" && Number.isFinite(x)))) fail(c, at, `spark 是至多 ${MAX_VIEW_SPARK} 个数`);
  if (r.links !== undefined && !(Array.isArray(r.links) && r.links.length <= MAX_VIEW_ARGS && r.links.every((l) => isObj(l) && text(l.label) && typeof l.url === "string" && URL_RE.test(l.url)))) fail(c, at, "links 要是 [{label, url}], url 只能是 http(s)");
  if (r.toggle !== undefined) {
    if (!isObj(r.toggle) || typeof r.toggle.on !== "boolean") fail(c, at, "toggle 要有 on 与 action");
    else action(c, `${at}.toggle`, r.toggle.action);
  }
  if (r.actions !== undefined) {
    if (!Array.isArray(r.actions) || r.actions.length > MAX_VIEW_ARGS) fail(c, at, "actions 必须是数组");
    else r.actions.forEach((a, i) => action(c, `${at}.actions[${i}]`, a));
  }
  if (r.facts !== undefined) {
    if (Array.isArray(r.facts) && r.facts.length > MAX_VIEW_FACTS) fail(c, at, `facts 最多 ${MAX_VIEW_FACTS} 格`);
    else cells(c, `${at}.facts`, r.facts);
  }
  if (r.detail !== undefined) nodes(c, `${at}.detail`, r.detail, depth + 1);
}

function tree(c: Ctx, at: string, v: unknown, level: number, depth: number): void {
  if (level > MAX_VIEW_TREE_DEPTH) return fail(c, at, `树超过 ${MAX_VIEW_TREE_DEPTH} 层`);
  if (!Array.isArray(v) || v.length > MAX_VIEW_LIST) return fail(c, at, `必须是数组 (最多 ${MAX_VIEW_LIST} 个)`);
  v.forEach((g, i) => {
    const here = `${at}[${i}]`;
    c.n += 1;
    if (!isObj(g) || typeof g.id !== "string" || !g.id || !text(g.id) || !text(g.title)) return fail(c, here, "树节点要有 id 与 title");
    if (g.open !== undefined && typeof g.open !== "boolean") fail(c, here, "open 是布尔");
    if (g.badges !== undefined && !(Array.isArray(g.badges) && g.badges.length <= MAX_VIEW_ARGS && g.badges.every(badge))) fail(c, here, "badges 不合法");
    if (g.summary !== undefined) cells(c, `${here}.summary`, g.summary);
    if (g.children !== undefined) tree(c, `${here}.children`, g.children, level + 1, depth);
    if (g.rows !== undefined) {
      if (!Array.isArray(g.rows) || g.rows.length > MAX_VIEW_LIST) return fail(c, here, "rows 必须是数组");
      c.n += g.rows.length;
      g.rows.forEach((r, j) => row(c, `${here}.rows[${j}]`, r, depth));
    }
  });
}

function node(c: Ctx, at: string, n: unknown, depth: number): void {
  c.n += 1;
  if (!isObj(n) || !has(VIEW_NODE_TYPES, n.t)) return fail(c, at, `未知节点, 可用: ${VIEW_NODE_TYPES.join(", ")}`);
  switch (n.t) {
    case "section":
      if (!text(n.title, true) || !text(n.summary, true) || !(n.fold === undefined || typeof n.fold === "boolean")) fail(c, at, "title / summary 太长, fold 只能是布尔");
      if (n.fold && !n.title) fail(c, at, "fold 的 section 要有 title (收起时点它展开)");
      return nodes(c, `${at}.nodes`, n.nodes, depth + 1);
    case "text":
      if (!text(n.text) || !tone(n.tone) || !(n.size === undefined || has(VIEW_TEXT_SIZES, n.size))) fail(c, at, "text 要有 text, tone / size 要对");
      return;
    case "stats":
    case "kv":
      return cells(c, `${at}.items`, n.items);
    case "list":
      if (!text(n.empty, true)) fail(c, at, "empty 太长");
      if (!Array.isArray(n.rows) || n.rows.length > MAX_VIEW_LIST) return fail(c, at, `rows 必须是数组 (最多 ${MAX_VIEW_LIST} 行)`);
      c.n += n.rows.length;
      return n.rows.forEach((r, i) => row(c, `${at}.rows[${i}]`, r, depth));
    case "tree":
      if (!text(n.empty, true)) fail(c, at, "empty 太长");
      return tree(c, `${at}.nodes`, n.nodes, 1, depth);
    case "progress":
      if (!(Number.isInteger(n.i) && Number.isInteger(n.n) && (n.i as number) >= 0 && (n.n as number) >= 0) || !text(n.label, true) || !tone(n.tone)) fail(c, at, "progress 要有非负整数 i / n");
      return;
    case "table":
      if (!(Array.isArray(n.cols) && n.cols.every((x) => text(x)) && Array.isArray(n.rows) && n.rows.length <= MAX_VIEW_LIST && n.rows.every((r) => Array.isArray(r) && r.every((x) => text(x))))) fail(c, at, "table 要有 cols 与 rows (字符串)");
      return;
    case "image":
      if (typeof n.url !== "string" || !IMG_RE.test(n.url) || !text(n.alt, true)) fail(c, at, "image 只能是 https 地址");
      return;
    case "link":
      if (!text(n.label) || typeof n.url !== "string" || !URL_RE.test(n.url)) fail(c, at, "link 要有 label 与 http(s) url");
      return;
    case "actions":
      if (!Array.isArray(n.items) || n.items.length > MAX_VIEW_ARGS) return fail(c, at, "items 必须是数组");
      return n.items.forEach((a, i) => action(c, `${at}.items[${i}]`, a));
    case "form":
      if (typeof n.id !== "string" || !NAME_RE.test(n.id) || !Array.isArray(n.fields) || n.fields.length > MAX_VIEW_ARGS || !Array.isArray(n.actions) || !n.actions.length) return fail(c, at, "form 要有 id, fields 与至少一个动作");
      n.fields.forEach((f, i) => field(c, `${at}.fields[${i}]`, f));
      return n.actions.forEach((a, i) => action(c, `${at}.actions[${i}]`, a));
    case "banner":
      if (!text(n.text) || !has(VIEW_TONES, n.tone) || !text(n.title, true)) fail(c, at, "banner 要有 text 与 tone");
      if (n.action !== undefined) action(c, `${at}.action`, n.action);
      return;
    case "empty":
      if (!text(n.text) || !tone(n.tone)) fail(c, at, "empty 要有 text");
      return;
    case "tabs":
      if (!Array.isArray(n.items) || !n.items.length || n.items.length > MAX_VIEW_TABS) return fail(c, at, `tabs 要有 1 到 ${MAX_VIEW_TABS} 页`);
      return n.items.forEach((p, i) => {
        if (!isObj(p) || typeof p.id !== "string" || !NAME_RE.test(p.id) || !text(p.title) || !text(p.badge, true)) return fail(c, `${at}.items[${i}]`, "每页要有 id (字母开头) 与 title");
        nodes(c, `${at}.items[${i}].nodes`, p.nodes, depth + 1);
      });
  }
}

function nodes(c: Ctx, at: string, v: unknown, depth: number): void {
  if (depth > MAX_VIEW_DEPTH) return fail(c, at, `嵌套超过 ${MAX_VIEW_DEPTH} 层`);
  if (!Array.isArray(v)) return fail(c, at, "必须是节点数组");
  v.forEach((n, i) => node(c, `${at}[${i}]`, n, depth));
}

/** 校验插件给的界面; 返回全部错误 (空数组就是合法)。宿主回给客户端前必过一遍, 插件写错了直接报给作者。 */
export function checkPluginView(v: unknown): string[] {
  const c: Ctx = { n: 0, errs: [] };
  if (!isObj(v) || v.v !== VIEW_VERSION) return [`界面要写 v: ${VIEW_VERSION}`];
  if (JSON.stringify(v).length > MAX_VIEW_BYTES) return [`界面超过 ${MAX_VIEW_BYTES} 字节`];
  if (!text(v.title, true)) c.errs.push("title 太长");
  const r = v.refresh;
  if (r !== undefined && !(isObj(r) && (r.data === undefined || typeof r.data === "boolean") && (r.everySec === undefined || (Number.isInteger(r.everySec) && (r.everySec as number) >= MIN_VIEW_POLL_S)))) c.errs.push(`refresh 只能是 {data?: 布尔, everySec?: 不小于 ${MIN_VIEW_POLL_S} 的整数}`);
  if (v.kpi !== undefined) kpi(c, v.kpi);
  nodes(c, "nodes", v.nodes, 1);
  if (c.n > MAX_VIEW_NODES) c.errs.push(`节点超过 ${MAX_VIEW_NODES} 个`);
  return c.errs;
}

/** 动作请求体校验; 返回错误文字或 null。 */
export function checkViewAct(b: unknown): string | null {
  if (!isObj(b) || typeof b.call !== "string" || !NAME_RE.test(b.call)) return "要有 call";
  if (!args(b.args) || !args(b.form)) return `args / form 只能是至多 ${MAX_VIEW_ARGS} 个字符串, 数字或布尔`;
  return null;
}
