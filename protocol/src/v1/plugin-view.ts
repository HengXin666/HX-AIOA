import { API_V1 } from "./constants";
import { THEME_SERIES } from "./theme.gen";
import { checkViewFetch, type ViewFetch } from "./plugin-view-fetch";
import { checkFlowNode, type ViewFlowNode } from "./plugin-view-flow";
import { checkBarsNode, type ViewBarsNode } from "./plugin-view-bars";
import { checkHeatNode, type ViewHeatNode } from "./plugin-view-heat";
import { checkKanbanNode, type ViewKanbanNode } from "./plugin-view-kanban";
import { accentOk, checkActionExt, checkViewKeys, chipErr, gridExtOk, MAX_GRID_COUNT, MAX_VIEW_STARS, optimisticErr, rowExtErr, starsOk, type ViewChip, type ViewKeyed, type ViewPatch, type ViewRowExt } from "./plugin-view-ext";
import { VIEW_V113_TYPES, checkActionV113, checkV113Ext, checkV113Node, rowV113Err, type V113Checker, type ViewActionV113, type ViewCellV113, type ViewEmptyV113, type ViewKvV113, type ViewReplyV113, type ViewRowV113, type ViewSectionV113, type ViewTabV113, type ViewV113Node } from "./plugin-view-v113";
import { checkMediaNode, checkPoster, posterLayoutOk, type ViewHeroNode, type ViewPoster, type ViewPosterLayout, type ViewRatingNode, type ViewSheetNode } from "./plugin-view-media";

// 插件界面 (plugin-view v1, #209): 服务端插件用自己的代码拼出一棵声明式组件树, 两端用同一套通用渲染器画;
// 没有任意 HTML / JS, 按钮与表单只能回到这个插件自己的 act 处理函数。公开仓库因此不需要任何插件专属界面代码。
export const VIEW_VERSION = 1;
// 清单扩展点: contributes.views[] 声明界面入口; 工作台组件 plugin_view 的 props.view 指向其中一项
export const VIEWS_POINT = "views";
export const ITEM_PLUGIN_VIEW = "plugin_view";
// GET 取界面; POST { call, args, form } 执行动作, 回 ViewReply
export const PATH_PLUGIN_VIEW_ROOT = `${API_V1}/plugin-view`;
export const PATH_PLUGIN_VIEW = `${PATH_PLUGIN_VIEW_ROOT}/{id}/{view}`;
export const pluginViewPath = (plugin: string, view: string) => `${API_V1}/plugin-view/${encodeURIComponent(plugin)}/${encodeURIComponent(view)}`;

export const VIEW_TONES = ["default", "muted", "primary", "success", "warning", "danger"] as const;
export type ViewTone = (typeof VIEW_TONES)[number];
// ago: 多久前, in: 多久后 (两端每秒走), clock: 时:分:秒, date: 月-日, datetime: 月-日 时:分
// span (1.3, #612): 从那一刻到现在过了多久, 不带 "前" (如 "已跑 3 分 5 秒"); 不认识它的老客户端画成日期时间
export const VIEW_TIME_FMTS = ["ago", "in", "clock", "date", "datetime", "span"] as const;
export type ViewTimeFmt = (typeof VIEW_TIME_FMTS)[number];
// textarea: 多行文字 (如粘贴一整条抓到的请求); 不认识它的老客户端当单行文字画
export const VIEW_FIELD_TYPES = ["text", "number", "select", "switch", "phone", "code", "textarea", "stars"] as const; // stars 见 plugin-view-ext.ts
export type ViewFieldType = (typeof VIEW_FIELD_TYPES)[number];
export const VIEW_TEXT_SIZES = ["s", "m", "l"] as const;
export type ViewTextSize = (typeof VIEW_TEXT_SIZES)[number];

export const MAX_VIEW_NODES = 800;
export const MAX_VIEW_DEPTH = 4;
export const MAX_VIEW_TEXT = 500;
export const MAX_VIEW_BYTES = 256_000;
export const MAX_VIEW_LIST = 200;
export const MAX_VIEW_ARGS = 20;
export const MIN_VIEW_POLL_S = 5; // 活动类界面要几秒一刷; 客户端只在页面可见时轮询
export const MAX_VIEW_SPARK = 240;
export const MAX_VIEW_TREE_DEPTH = 6;
export const MAX_VIEW_TABS = 8;
export const MAX_VIEW_FACTS = 6;
export const MAX_VIEW_KPI = 4;
export const MAX_VIEW_PIN = 3; // 1.3 (#612): 行尾常显的动作最多几个; VIEW_PEEK: 时间线, 文件片默认露几条
export const VIEW_PEEK = 6;

export type ViewScalar = string | number | boolean;
export type ViewTime = { at: number; fmt: ViewTimeFmt };
/** 动作: call 是插件自己定义的动作名; args 原样带回; confirm 给了先让用户确认; menu / alt / pending 见 plugin-view-ext.ts。 */
export type ViewAction = { call: string; label: string; args?: Record<string, ViewScalar>; confirm?: string; tone?: ViewTone; icon?: string; menu?: ViewAction[]; alt?: ViewAction; yes?: string; pending?: string; optimistic?: ViewPatch[] } & ViewActionV113;
// url 是 http(s) 外链, 或 "#/" 开头的站内地址 (#1361, 同 Web 的 hash 路由, 如 #/res/gh/<仓库>, #/plugins/<插件>/<页面>): 两端在应用里跳转, 不开浏览器
export type ViewLink = { label: string; url: string };
export const VIEW_IN_APP = "#/";
/** 站内地址: 两端按路由跳转 (Web 改 hash, 安卓交给宿主页或跳转目标), 不当外链。 */
export const isInAppHref = (url: string): boolean => url.startsWith(VIEW_IN_APP);
// live: 圆点跳动, 表示 "正在进行" (如 Agent 正在干活); 不认识它的老客户端画成普通标签
export type ViewBadge = { text: string; tone?: ViewTone; live?: boolean };
/** 一格数据: 标签 + 值 (或一个时刻, 按 fmt 显示); stats 排成卡片, kv 排成一行行。 */
export type ViewCell = { label: string; value?: string; time?: ViewTime; tone?: ViewTone; hint?: string } & ViewCellV113;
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
export type ViewRow = ViewRowExt & ViewRowV113 & {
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
  // 1.3 (#612): actions 常显 (Web 行尾, 安卓行下), 至多 MAX_VIEW_PIN 个, 危险的照样先弹确认; pin 行不就地展开, 不能再带 detail / links / toggle
  pin?: boolean;
  detail?: ViewNode[];
};
/** 树 (分组聚合): 一组的标题, 汇总格子 (如组内最低价, 项数, 降价数), 子组与组内的行; 展开状态由客户端自己记。 */
export type ViewTreeNode = { id: string; title: string; summary?: ViewCell[]; badges?: ViewBadge[]; open?: boolean; children?: ViewTreeNode[]; rows?: ViewRow[] };
export type ViewNode = ViewKeyed & (
  // fold: 默认收起, 只露标题与 summary 一行 (次要信息, 如账号详情), 点标题展开; 不认识它的老客户端照常全部展开
  // anchor (1.12, #1311): 锚点, 宿主按它把这一段放到对应位置 (chat.message 插槽: 消息 seq); 别的位置不看它
  | ({ t: "section"; title?: string; summary?: string; fold?: boolean; anchor?: string; nodes: ViewNode[] } & ViewSectionV113)
  | { t: "text"; text: string; tone?: ViewTone; size?: ViewTextSize }
  | { t: "stats"; items: ViewCell[] }
  | ({ t: "kv"; items: ViewCell[] } & ViewKvV113)
  | { t: "list"; rows: ViewRow[]; empty?: string }
  | { t: "tree"; nodes: ViewTreeNode[]; empty?: string }
  | { t: "progress"; i: number; n: number; label?: string; tone?: ViewTone; live?: boolean }
  | { t: "table"; cols: string[]; rows: string[][] }
  | { t: "image"; url: string; alt?: string; height?: number }
  | { t: "link"; label: string; url: string }
  | { t: "actions"; items: ViewAction[]; block?: boolean }
  // auto: 改一个字段就用第一个动作提交; 打字的字段 (text, textarea) 停顿 VIEW_AUTO_DEBOUNCE_MS 才提交 (#932 搜索框)
  // 1.8 (#1160): quick 是 NextTodo 的快速添加栏: 只一个文字字段, 胶囊输入框钉在所在页底部, 回车用第一个动作提交并清空, 不画标签与按钮
  | { t: "form"; id: string; fields: ViewField[]; actions: ViewAction[]; auto?: boolean; quick?: boolean; sheet?: string }
  | { t: "banner"; text: string; tone: ViewTone; title?: string; action?: ViewAction }
  | ({ t: "empty"; text: string; tone?: ViewTone } & ViewEmptyV113)
  // 1.1: 标签页 (页内导航), 每页一串节点; 选中哪页由客户端记
  | { t: "tabs"; items: ViewTab[] }
  // 1.3 (#612): Agent 卡片网格, 分组头, 时间线, 文件片, 需要你看, 自上次查看以来 (形状见下面 1.3 一节)
  | { t: "cards"; items: ViewCard[]; empty?: string }
  | { t: "group"; title: string; icon?: string; badge?: ViewBadge; count?: string; nodes: ViewNode[] }
  | { t: "rail"; items: ViewRailItem[]; peek?: number; empty?: string }
  | { t: "chips"; items: (string | ViewChip)[]; title?: string; path?: boolean; peek?: number }
  | { t: "attention"; rows: ViewAttnRow[]; title?: string }
  | { t: "digest"; title: string; items: ViewCell[]; quiet?: string; note?: string; action?: ViewAction }
  // 1.4 (#909): 海报墙, 列数随宽度自适应 (窄屏 3 列); layout (#2351) 横滑 / 横卡; 形状见 plugin-view-media.ts
  | { t: "posters"; items: ViewPoster[]; empty?: string; layout?: ViewPosterLayout }
  // 1.5 (#942): 格子 (集数, 章节, 签到日), 一格一个短标签; 形状见下面 1.5 一节
  | { t: "grid"; items: ViewGridCell[]; title?: string; note?: string; empty?: string; menu?: ViewAction[] }
  // 1.7 (#1104): 依赖流, 列表轨道与关系图; 形状见 plugin-view-flow.ts
  | ViewFlowNode
  // 1.9 (#1259): 柱状图, 单系列高亮一格, 多系列堆叠; 形状见 plugin-view-bars.ts
  | ViewBarsNode
  // 1.10 (#1196): 热力格, 一天一格按周排列; 形状见 plugin-view-heat.ts
  | ViewHeatNode
  // 1.11 (#1308): 看板, 一列一种状态, 卡片可勾选, 打开, 移列; 形状见 plugin-view-kanban.ts
  | ViewKanbanNode
  // #2351: 条目头, 评分, 底部弹层; 形状见 plugin-view-media.ts, 老客户端由宿主按能力降级 (plugin-view-compat.ts)
  | ViewHeroNode
  | ViewRatingNode
  | ViewSheetNode
  | ViewV113Node); // 1.13: 形状见 plugin-view-v113.ts, 老客户端降级见 plugin-view-v113-down.ts
/** 自动提交的表单里打字的字段停顿多久才提交; 两端同值 (安卓 PluginViewForm.kt 的 AUTO_DEBOUNCE_MS)。 */
export const VIEW_AUTO_DEBOUNCE_MS = 400;
/** 打字的字段: 自动提交时防抖, 别的字段 (选择, 开关, 数字) 改了立刻提交。 */
export const VIEW_TYPED_FIELDS: readonly string[] = ["text", "textarea"];
export type ViewTab = { id: string; title: string; badge?: string; nodes: ViewNode[] } & ViewTabV113;
export type ViewNodeType = ViewNode["t"];
export const VIEW_NODE_TYPES: readonly ViewNodeType[] = ["section", "text", "stats", "kv", "list", "tree", "progress", "table", "image", "link", "actions", "form", "banner", "empty", "tabs", "cards", "group", "rail", "chips", "attention", "digest", "posters", "grid", "flow", "bars", "heat", "kanban", "hero", "rating", "sheet", ...VIEW_V113_TYPES];

// ---- 1.3 (#612): 一个干活的 Agent (或任何一条工作线) 一眼看全; 通用节点, 不点名哪个插件 ----
// 状态词两端同一张表: 在做 (在跑或刚有操作) / 等待 (一阵没动) / 空闲 (很久没动) / 已结束 (计划做完)
export const VIEW_CARD_STATES = ["doing", "waiting", "idle", "done"] as const;
export type ViewCardState = (typeof VIEW_CARD_STATES)[number];
export const VIEW_CARD_STATE: Record<ViewCardState, { label: string; tone: ViewTone }> = {
  doing: { label: "在做", tone: "success" },
  waiting: { label: "等待", tone: "warning" },
  idle: { label: "空闲", tone: "muted" },
  done: { label: "已结束", tone: "primary" },
};
/** 卡片里的一行: label 是前缀 (检查点里画成阶段标签), text 正文, note 灰色补充, 右侧是时刻 (time.label 前缀) 或 note; 检查点 tone 为 warning / danger 时图标是暂停 (等人), 否则是勾。 */
export type ViewLine = { text: string; label?: string; note?: string; tone?: ViewTone; time?: ViewTime & { label?: string } };
/** 计划: 已做完 i 步, 共 n 步, step 是正在做的那一步 (做完时是一句总结); 两端画 "第 i+1 步 step" 与 i/n。 */
export type ViewPlan = { i: number; n: number; step: string };
export type ViewCard = {
  id: string;
  title: string;
  // 灰色前缀 (如 "令牌名/"), 与 title 连成一行
  prefix?: string;
  state: ViewCardState;
  // 自上次查看以来的新变化 ("新 2 检查点 · 1 失败")
  fresh?: ViewBadge;
  // 左侧色条取第几号系列色 (THEME_SERIES, 超出循环); 同一个对象各处同色就用 viewSeriesOf(它的 id)
  series?: number;
  plan?: ViewPlan;
  ckpt?: ViewLine;
  now?: ViewLine;
  err?: ViewLine;
  facts?: ViewCell[];
  actions?: ViewAction[];
  // 收起的内容 (原始时间线等), 点 fold 标题才画
  fold?: string;
  detail?: ViewNode[];
};
/** 同一个 id 永远同一号系列色 (FNV-1a 取模 THEME_SERIES 长度), 填 ViewCard.series; 两端按这号取同一个令牌。 */
export function viewSeriesOf(id: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 0x01000193);
  return (h >>> 0) % THEME_SERIES.length;
}
/** 时间线的一条: 时刻, 类别 (label, 语气色条), 内容; fresh 是上次查看之后的。 */
export type ViewRailItem = { id: string; time: ViewTime; text: string; label?: string; tone?: ViewTone; note?: string; fresh?: boolean };
/** 需要你看的一条: 谁 · 什么事, 原文, 多久; action 给了整行可点; target 是同页一张卡片 (ViewCard.id), 点后滚到它并短暂高亮, 有 target 才画 › (#637)。 */
export type ViewAttnRow = { id: string; who: string; what: string; text: string; tone?: ViewTone; time?: ViewTime & { label?: string }; action?: ViewAction; target?: string };
// ---- 1.5 (#942): 格子 (集数, 章节, 签到日通用); 通用节点, 不点名哪种媒体 ----
/** 格子标签最多几个字 (一格放得下, 如 "12" "SP1" "第3话"); 两端同值。 */
export const MAX_GRID_LABEL = 4;
// 一格: label 短标签; on 高亮 (如看过); tone 右上色点 (如待写回); dim 变淡 (如未放送); note 读屏与悬停说明; action 可点; next / count 见 plugin-view-ext.ts
export type ViewGridCell = { id: string; label: string; on?: boolean; tone?: ViewTone; dim?: boolean; note?: string; action?: ViewAction; next?: boolean; count?: string };
/** data: 本插件的数据 (pdata) 变了就重取; everySec: 定时重取。 */
export type ViewRefresh = { data?: boolean; everySec?: number };
/** 1.2: 这个界面最重点的几个数字, 铃铛数据道的单行小看板读它 (#426); 不写就由客户端从 stats / list 里挑。 */
export type ViewKpi = ViewCell & { delta?: ViewBadge; spark?: number[] };
// fetch (1.6, #1097): 请客户端用用户自己的网络取的请求, 见 plugin-view-fetch.ts
export type PluginView = { v: typeof VIEW_VERSION; title?: string; nodes: ViewNode[]; refresh?: ViewRefresh; kpi?: ViewKpi[]; fetch?: ViewFetch[]; accent?: string; cache?: boolean };
/** 动作的回包: 新界面 (view 与 patch 都不给就由宿主重取当前界面), 局部替换 (patch, 见 plugin-view-ext.ts) 与一句提示。 */
// copy: 客户端放进剪贴板 (如新建令牌的连接提示, 只给这一次), 两端随后照常给 toast (#216)
// go (#1311): 动作做完要去的地方 (站内地址 #/ 或 https), 两端照点链接那样跳 (如依赖流点行打开待办详情)
export type ViewReply = { view?: PluginView; patch?: ViewPatch[]; toast?: string; copy?: string; go?: string } & ViewReplyV113;
export const MAX_VIEW_ANCHOR = 64;
export type ViewActBody = { call: string; args?: Record<string, ViewScalar>; form?: Record<string, ViewScalar> };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const has = (list: readonly string[], v: unknown) => typeof v === "string" && list.includes(v);
const NAME_RE = /^[a-zA-Z][\w.-]{0,63}$/;
const URL_RE = /^(https?:\/\/|#\/)[^\s]{1,2000}$/;
const IMG_RE = /^https:\/\/[^\s]{1,2000}$/;

// sheet: 正在弹层里 (弹层不嵌弹层); opt: 乐观补丁指向的 key, 最后核对界面里有
type Ctx = { n: number; errs: string[]; sheet?: boolean; opt: string[] };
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
  const ext = checkActionExt(a, (x, sub) => action(c, `${at}.${sub}`, x));
  if (ext) fail(c, at, ext);
  checkActionV113(v113(c, MAX_VIEW_DEPTH - 2), at, a);
  const opt = a.optimistic === undefined ? null : optimisticErr(a.optimistic, c.opt, (x, sub) => { const was = c.sheet; c.sheet = false; node(c, `${at}.${sub}`, x, 1); c.sheet = was; });
  if (opt) fail(c, at, opt);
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
  if (f.type === "stars" && !starsOk(f)) fail(c, at, `stars 的 max 是 1 到 ${MAX_VIEW_STARS}, value 是 0 到 max 的整数`);
  if (f.type === "select" && !(Array.isArray(opts) && opts.length > 0 && opts.length <= MAX_VIEW_LIST && opts.every((o) => isObj(o) && text(o.value) && text(o.label)))) fail(c, at, "select 要有 options [{value, label}]");
}

function row(c: Ctx, at: string, r: unknown, depth: number): void {
  if (!isObj(r) || typeof r.id !== "string" || !r.id || !text(r.id) || !text(r.title)) return fail(c, at, "行要有 id 与 title");
  for (const k of ["subtitle", "value", "note"] as const) if (!text(r[k], true)) fail(c, at, `${k} 太长或不是字符串`);
  if (!tone(r.tone) || (r.delta !== undefined && !badge(r.delta)) || !time(r.time)) fail(c, at, "tone / delta / time 不合法");
  if (r.badges !== undefined && !(Array.isArray(r.badges) && r.badges.length <= MAX_VIEW_ARGS && r.badges.every(badge))) fail(c, at, "badges 不合法");
  if (r.spark !== undefined && !(Array.isArray(r.spark) && r.spark.length <= MAX_VIEW_SPARK && r.spark.every((x) => typeof x === "number" && Number.isFinite(x)))) fail(c, at, `spark 是至多 ${MAX_VIEW_SPARK} 个数`);
  if (r.links !== undefined && !(Array.isArray(r.links) && r.links.length <= MAX_VIEW_ARGS && r.links.every((l) => isObj(l) && text(l.label) && typeof l.url === "string" && URL_RE.test(l.url)))) fail(c, at, "links 要是 [{label, url}], url 只能是 http(s) 或 #/ 开头的站内地址");
  if (r.toggle !== undefined) {
    if (!isObj(r.toggle) || typeof r.toggle.on !== "boolean") fail(c, at, "toggle 要有 on 与 action");
    else action(c, `${at}.toggle`, r.toggle.action);
  }
  if (r.actions !== undefined) {
    if (!Array.isArray(r.actions) || r.actions.length > MAX_VIEW_ARGS) fail(c, at, "actions 必须是数组");
    else r.actions.forEach((a, i) => action(c, `${at}.actions[${i}]`, a));
  }
  if (r.pin !== undefined && (typeof r.pin !== "boolean" || (r.pin && !(Array.isArray(r.actions) && r.actions.length > 0 && r.actions.length <= MAX_VIEW_PIN)))) fail(c, at, `pin 是布尔, 常显的 actions 是 1 到 ${MAX_VIEW_PIN} 个`);
  if (r.pin === true && (r.detail !== undefined || r.links !== undefined || r.toggle !== undefined)) fail(c, at, "pin 行不展开, 不能再带 detail / links / toggle");
  if (r.facts !== undefined) {
    if (Array.isArray(r.facts) && r.facts.length > MAX_VIEW_FACTS) fail(c, at, `facts 最多 ${MAX_VIEW_FACTS} 格`);
    else cells(c, `${at}.facts`, r.facts);
  }
  const ext = rowExtErr(r) ?? rowV113Err(r, text, tone);
  if (ext) fail(c, at, ext);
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

const peek = (v: unknown) => v === undefined || (Number.isInteger(v) && (v as number) > 0);
const ltime = (v: unknown) => v === undefined || (time(v) && isObj(v) && text(v.label, true));

function line(c: Ctx, at: string, l: unknown): void {
  if (l === undefined) return;
  if (!isObj(l) || !text(l.text) || !text(l.label, true) || !text(l.note, true) || !tone(l.tone) || !ltime(l.time)) fail(c, at, "一行要有 text, label / note / tone / time 格式要对");
}

function card(c: Ctx, at: string, v: unknown, depth: number): void {
  c.n += 1;
  if (!isObj(v) || typeof v.id !== "string" || !v.id || !text(v.id) || !text(v.title) || !has(VIEW_CARD_STATES, v.state)) return fail(c, at, `卡片要有 id, title 与 state (${VIEW_CARD_STATES.join("/")})`);
  if (!text(v.prefix, true) || !text(v.fold, true) || (v.fresh !== undefined && !badge(v.fresh)) || !(v.series === undefined || (Number.isInteger(v.series) && (v.series as number) >= 0))) fail(c, at, "prefix / fold / fresh / series 不合法");
  const p = v.plan;
  if (p !== undefined && !(isObj(p) && Number.isInteger(p.i) && Number.isInteger(p.n) && (p.i as number) >= 0 && (p.n as number) > 0 && text(p.step))) fail(c, `${at}.plan`, "plan 要有非负整数 i, 正整数 n 与 step");
  for (const k of ["ckpt", "now", "err"] as const) line(c, `${at}.${k}`, v[k]);
  if (v.facts !== undefined) {
    if (Array.isArray(v.facts) && v.facts.length > MAX_VIEW_FACTS) fail(c, at, `facts 最多 ${MAX_VIEW_FACTS} 格`);
    else cells(c, `${at}.facts`, v.facts);
  }
  if (v.actions !== undefined) {
    if (!Array.isArray(v.actions) || v.actions.length > MAX_VIEW_PIN) fail(c, at, `卡片的 actions 最多 ${MAX_VIEW_PIN} 个`);
    else v.actions.forEach((a, i) => action(c, `${at}.actions[${i}]`, a));
  }
  if (v.detail !== undefined) {
    if (!v.fold) fail(c, at, "有 detail 就要有 fold (收起时的标题)");
    nodes(c, `${at}.detail`, v.detail, depth + 1);
  }
}

function gridCell(c: Ctx, at: string, v: unknown): void {
  if (!isObj(v) || typeof v.id !== "string" || !v.id || !text(v.id) || typeof v.label !== "string" || !v.label || [...v.label].length > MAX_GRID_LABEL) return fail(c, at, `格子要有 id 与 1 到 ${MAX_GRID_LABEL} 个字的 label`);
  if (!(v.on === undefined || typeof v.on === "boolean") || !(v.dim === undefined || typeof v.dim === "boolean") || !tone(v.tone) || !text(v.note, true) || !gridExtOk(v)) fail(c, at, `on / dim / tone / note / next / count (至多 ${MAX_GRID_COUNT} 字) 不合法`);
  if (v.action !== undefined) action(c, `${at}.action`, v.action);
}

function list(c: Ctx, at: string, v: unknown, each: (x: unknown, here: string) => void): void {
  if (!Array.isArray(v) || v.length > MAX_VIEW_LIST) return fail(c, at, `必须是数组 (最多 ${MAX_VIEW_LIST} 个)`);
  c.n += v.length;
  v.forEach((x, i) => each(x, `${at}[${i}]`));
}

function node(c: Ctx, at: string, n: unknown, depth: number): void {
  c.n += 1;
  if (!isObj(n) || !has(VIEW_NODE_TYPES, n.t)) return fail(c, at, `未知节点, 可用: ${VIEW_NODE_TYPES.join(", ")}`);
  [checkV113Ext, checkV113Node].forEach((f) => f(v113(c, depth), at, n));
  switch (n.t) {
    case "section":
      if (!text(n.title, true) || !text(n.summary, true) || !(n.fold === undefined || typeof n.fold === "boolean")) fail(c, at, "title / summary 太长, fold 只能是布尔");
      if (n.fold && !n.title) fail(c, at, "fold 的 section 要有 title (收起时点它展开)");
      if (!(n.anchor === undefined || (typeof n.anchor === "string" && n.anchor.length > 0 && n.anchor.length <= MAX_VIEW_ANCHOR))) fail(c, at, `anchor 是 1 到 ${MAX_VIEW_ANCHOR} 字`);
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
      if (!text(n.label) || typeof n.url !== "string" || !URL_RE.test(n.url)) fail(c, at, "link 要有 label 与 http(s) 或 #/ 开头的站内 url");
      return;
    case "actions":
      if (!Array.isArray(n.items) || n.items.length > MAX_VIEW_ARGS || !(n.block === undefined || typeof n.block === "boolean")) return fail(c, at, "items 必须是数组, block 是布尔");
      return n.items.forEach((a, i) => action(c, `${at}.items[${i}]`, a));
    case "form":
      if (typeof n.id !== "string" || !NAME_RE.test(n.id) || !Array.isArray(n.fields) || n.fields.length > MAX_VIEW_ARGS || !Array.isArray(n.actions) || !n.actions.length) return fail(c, at, "form 要有 id, fields 与至少一个动作");
      n.fields.forEach((f, i) => field(c, `${at}.fields[${i}]`, f));
      if (n.quick !== undefined && (typeof n.quick !== "boolean" || (n.quick && (n.auto || n.fields.length !== 1 || !isObj(n.fields[0]) || n.fields[0].type !== "text")))) fail(c, at, "quick 表单只能有一个 text 字段, 不能同时 auto");
      if (n.sheet !== undefined && (typeof n.sheet !== "string" || !n.sheet || !text(n.sheet) || n.quick || n.auto || c.sheet)) fail(c, at, "sheet 是弹层按钮的文字, 不能和 quick / auto 同用, 弹层里不能再收成弹层");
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
    case "cards":
      if (!text(n.empty, true)) fail(c, at, "empty 太长");
      if (!Array.isArray(n.items) || n.items.length > MAX_VIEW_LIST) return fail(c, at, `items 必须是数组 (最多 ${MAX_VIEW_LIST} 张)`);
      return n.items.forEach((x, i) => card(c, `${at}.items[${i}]`, x, depth));
    case "group":
      if (!text(n.title) || !text(n.count, true) || (n.icon !== undefined && !text(n.icon)) || (n.badge !== undefined && !badge(n.badge))) fail(c, at, "group 要有 title, icon / badge / count 格式要对");
      return nodes(c, `${at}.nodes`, n.nodes, depth + 1);
    case "rail":
      if (!text(n.empty, true) || !peek(n.peek)) fail(c, at, "empty 太长或 peek 不是正整数");
      return list(c, `${at}.items`, n.items, (x, here) => {
        if (!isObj(x) || typeof x.id !== "string" || !x.id || !text(x.id) || !text(x.text) || !time(x.time) || x.time === undefined || !text(x.label, true) || !text(x.note, true) || !tone(x.tone) || !(x.fresh === undefined || typeof x.fresh === "boolean")) fail(c, here, "时间线一条要有 id, time 与 text");
      });
    case "chips":
      if (!Array.isArray(n.items) || n.items.length > MAX_VIEW_LIST || !text(n.title, true) || !(n.path === undefined || typeof n.path === "boolean") || !peek(n.peek)) return fail(c, at, "chips 要有 items 数组, title / path / peek 格式要对");
      c.n += n.items.length;
      return n.items.forEach((x, i) => {
        const e = chipErr(x, text, (a) => action(c, `${at}.items[${i}].action`, a));
        if (e) fail(c, `${at}.items[${i}]`, `chips: ${e}`);
      });
    case "attention":
      if (!text(n.title, true)) fail(c, at, "title 太长");
      return list(c, `${at}.rows`, n.rows, (x, here) => {
        if (!isObj(x) || typeof x.id !== "string" || !x.id || !text(x.id) || !text(x.who) || !text(x.what) || !text(x.text) || !tone(x.tone) || !ltime(x.time)) return fail(c, here, "一条要有 id, who, what 与 text");
        if (x.action !== undefined) action(c, `${here}.action`, x.action);
        if (x.target !== undefined && !(typeof x.target === "string" && x.target && text(x.target))) fail(c, `${here}.target`, "target 要是同页一张卡片的 id");
      });
    case "digest":
      if (!text(n.title) || !text(n.quiet, true) || !text(n.note, true)) fail(c, at, "digest 要有 title, quiet / note 太长");
      cells(c, `${at}.items`, n.items);
      if (n.action !== undefined) action(c, `${at}.action`, n.action);
      return;
    case "posters":
      if (!text(n.empty, true) || !posterLayoutOk(n.layout)) fail(c, at, "empty 太长, layout 只能是 wall / rail / rows");
      return list(c, `${at}.items`, n.items, (x, here) => checkPoster(media(c, depth), here, x));
    case "hero":
    case "rating":
    case "sheet": {
      const was = c.sheet;
      checkMediaNode(media(c, depth), at, n, !!was);
      return void (c.sheet = was);
    }
    case "grid":
      if (!text(n.title, true) || !text(n.note, true) || !text(n.empty, true)) fail(c, at, "title / note / empty 太长");
      if (n.menu !== undefined) action(c, `${at}.menu`, { call: "menu", label: "格子菜单", menu: n.menu });
      return list(c, `${at}.items`, n.items, (x, here) => gridCell(c, here, x));
    case "flow":
      return checkFlowNode({ text, tone, fail: (a, m) => fail(c, a, m), action: (a, v) => action(c, a, v), count: (k) => void (c.n += k) }, at, n, MAX_VIEW_LIST);
    case "bars":
      return checkBarsNode({ text, tone, fail: (a, m) => fail(c, a, m), count: (k) => void (c.n += k) }, at, n);
    case "heat":
      return checkHeatNode({ text, tone, fail: (a, m) => fail(c, a, m), count: (k) => void (c.n += k) }, at, n);
    case "kanban":
      return checkKanbanNode({ text, tone, badge: (a, v) => void (badge(v) || fail(c, a, "badge 要有 text, tone 要对")), fail: (a, m) => fail(c, a, m), action: (a, v) => action(c, a, v), count: (k) => void (c.n += k) }, at, n);
  }
}

const v113 = (c: Ctx, depth: number): V113Checker => ({ text, tone, badge, time, fail: (a, m) => fail(c, a, m), action: (a, v) => action(c, a, v), nodes: (a, v) => nodes(c, a, v, depth + 1), count: (k) => void (c.n += k), maxList: MAX_VIEW_LIST, maxSpark: MAX_VIEW_SPARK });
const media = (c: Ctx, depth: number) => ({ text, tone, badge, fail: (a: string, m: string) => fail(c, a, m), action: (a: string, v: unknown) => action(c, a, v), cells: (a: string, v: unknown) => cells(c, a, v), nodes: (a: string, v: unknown) => ((c.sheet = true), nodes(c, a, v, depth + 1)), count: (k: number) => void (c.n += k) });

function nodes(c: Ctx, at: string, v: unknown, depth: number): void {
  if (depth > MAX_VIEW_DEPTH) return fail(c, at, `嵌套超过 ${MAX_VIEW_DEPTH} 层`);
  if (!Array.isArray(v)) return fail(c, at, "必须是节点数组");
  v.forEach((n, i) => node(c, `${at}[${i}]`, n, depth));
}

/** 校验插件给的界面; 返回全部错误 (空数组就是合法)。宿主回给客户端前必过一遍, 插件写错了直接报给作者。 */
// partial: 只校验一块 (回包的 patch), 乐观补丁指向的 key 可能在这块外面, 不核对存在
export function checkPluginView(v: unknown, opt?: { partial?: boolean }): string[] {
  const c: Ctx = { n: 0, errs: [], opt: [] };
  if (!isObj(v) || v.v !== VIEW_VERSION) return [`界面要写 v: ${VIEW_VERSION}`];
  if (JSON.stringify(v).length > MAX_VIEW_BYTES) return [`界面超过 ${MAX_VIEW_BYTES} 字节`];
  const r = v.refresh;
  if (r !== undefined && !(isObj(r) && (r.data === undefined || typeof r.data === "boolean") && (r.everySec === undefined || (Number.isInteger(r.everySec) && (r.everySec as number) >= MIN_VIEW_POLL_S)))) c.errs.push(`refresh 只能是 {data?: 布尔, everySec?: 不小于 ${MIN_VIEW_POLL_S} 的整数}`);
  if (v.kpi !== undefined) kpi(c, v.kpi);
  if (!text(v.title, true) || !accentOk(v.accent) || !(v.cache === undefined || typeof v.cache === "boolean")) c.errs.push("title 太长, accent 不是 #RRGGBB, 或 cache 不是布尔");
  if (v.fetch !== undefined) c.errs.push(...checkViewFetch(v.fetch));
  nodes(c, "nodes", v.nodes, 1);
  const keys = new Set<string>();
  c.errs.push(...checkViewKeys(v.nodes, keys));
  if (!opt?.partial) for (const k of new Set(c.opt)) if (!keys.has(k)) c.errs.push(`optimistic: 界面里没有 key "${k}" 的节点`);
  if (c.n > MAX_VIEW_NODES) c.errs.push(`节点超过 ${MAX_VIEW_NODES} 个`);
  return c.errs;
}

/** 动作请求体校验; 返回错误文字或 null。 */
export function checkViewAct(b: unknown): string | null {
  if (!isObj(b) || typeof b.call !== "string" || !NAME_RE.test(b.call)) return "要有 call";
  if (!args(b.args) || !args(b.form)) return `args / form 只能是至多 ${MAX_VIEW_ARGS} 个字符串, 数字或布尔`;
  return null;
}
