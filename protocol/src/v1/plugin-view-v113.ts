import type { ViewAction, ViewBadge, ViewNode, ViewTime, ViewTone } from "./plugin-view";

// ---- 1.13: 插件界面件 (方案 v5 第 3.3 节): 只加不改, 一个节点对应一个 HX-UI 件的语义参数; 不给颜色字段, 只有 tone 与 series 序号 ----
// 老客户端由宿主按 ?vf= 能力标记降级 (plugin-view-v113-down.ts), VIEW_VERSION 仍是 1, 小版本记在 VIEW_SCHEMA
export const VIEW_SCHEMA = "1.13";
export const MAX_VIEW_CODE = 8000;
export const MAX_VIEW_MD = 8000;
export const MAX_VIEW_KBD = 6;
export const MAX_KBD_KEY = 16;
export const MAX_HEAD_ACTIONS = 3;
export const MAX_SEGMENTS = 6;
export const MAX_TOOLBAR_ACTIONS = 6;
export const MAX_POP_NODES = 20;
export const MAX_CHART_SERIES = 6;
export const MAX_CHART_POINTS = 120;
export const MAX_METER_SEGMENTS = 6;
export const METER_MAX = 100;
export const VIEW_COLUMNS = [2, 3] as const;
export const VIEW_CHART_KINDS = ["line", "area", "bar", "pie", "donut"] as const;
export type ViewChartKind = (typeof VIEW_CHART_KINDS)[number];
export const VIEW_STEP_STATUS = ["done", "current", "todo", "error"] as const;
export type ViewStepStatus = (typeof VIEW_STEP_STATUS)[number];
/** 步骤状态的字与语气, 两端同一张表 (降级成列表行时也用它)。 */
export const VIEW_STEP_STATE: Record<ViewStepStatus, { label: string; tone: ViewTone }> = {
  done: { label: "完成", tone: "success" },
  current: { label: "进行中", tone: "primary" },
  todo: { label: "待办", tone: "muted" },
  error: { label: "出错", tone: "danger" },
};
export const VIEW_KV_LAYOUTS = ["grid", "inline"] as const;
// pop 只读: 不放会提交的节点
const POP_DENY = ["form", "actions", "sheet", "segmented", "toolbar"];

/** 头像: 只认宿主账号 uid, 不收任意图片地址 (头像由宿主按 uid 取, 取不到画名字的兜底)。 */
export type ViewAvatarRef = { uid?: string; name: string };
/** 行首: 图标, 头像或语气点, 三选一。 */
export type ViewRowLead = { icon: string } | { avatar: ViewAvatarRef } | { dot: ViewTone };
/** 行的 1.13 字段: lead 行首, meta 尾部次要文字, kbd 尾部快捷键。 */
export type ViewRowV113 = { lead?: ViewRowLead; meta?: string; kbd?: string[] };
/** section 的 1.13 字段: 头部图标, 标签, 计数, 右上至多 3 个动作与一个 ⋯ 菜单。 */
export type ViewSectionV113 = { icon?: string; badge?: ViewBadge; count?: string; actions?: ViewAction[]; menu?: ViewAction[] };
export type ViewTabV113 = { icon?: string; count?: string };
export type ViewEmptyV113 = { title?: string; icon?: string; action?: ViewAction };
export type ViewKvV113 = { layout?: (typeof VIEW_KV_LAYOUTS)[number] };
/** 格子的 1.13 字段: 值旁一个复制按钮。 */
export type ViewCellV113 = { copy?: boolean };
/** 确认框对象形: 标题, 后果说明, 确认键文字, 语气 (danger 变红); 与字符串 confirm 二选一。 */
export type ViewConfirm = { title: string; text?: string; yes?: string; tone?: ViewTone };
/** 动作的 1.13 字段: ask 确认框对象形; pop 点了弹出的只读内容 (Popover, 安卓底部弹层), 不执行 call。 */
export type ViewActionV113 = { ask?: ViewConfirm; pop?: ViewNode[] };
/** 回执的 1.13 字段: toast 的语气与一个撤销动作。 */
export type ViewReplyV113 = { tone?: ViewTone; undo?: ViewAction };

export type ViewSegItem = { value: string; label: string; icon?: string; count?: string };
/** 分段: 2 到 6 个互斥选项, 选了就用 action 提交, form 带 { [id]: value } (与 auto 表单同一个口)。 */
export type ViewSegmented = { id: string; value?: string; label?: string; items: ViewSegItem[]; action: ViewAction };
export type ViewSearch = { id: string; placeholder?: string; value?: string; action: ViewAction };
export type ViewTimelineItem = { id: string; time: ViewTime; title: string; text?: string; tone?: ViewTone; icon?: string; who?: string };
export type ViewStep = { id: string; title: string; status: ViewStepStatus; note?: string };
export type ViewChartSeries = { name: string; values: number[]; series?: number };
export type ViewMeterSegment = { value: number; tone?: ViewTone; label?: string };

export type ViewV113Node =
  | { t: "metric"; label: string; value: string; unit?: string; delta?: ViewBadge; spark?: number[]; hint?: string; tone?: ViewTone }
  | { t: "meter"; value: number; max?: number; label?: string; tone?: ViewTone; segments?: ViewMeterSegment[] }
  | { t: "status"; text: string; tone?: ViewTone; live?: boolean; hint?: string }
  | { t: "badges"; items: ViewBadge[] }
  | ({ t: "segmented" } & ViewSegmented)
  | { t: "kbd"; keys: string[]; label?: string }
  | { t: "code"; code: string; lang?: string; title?: string; maxLines?: number; copy?: boolean }
  | { t: "copy"; label: string; value: string; mask?: boolean }
  | { t: "timeline"; items: ViewTimelineItem[]; peek?: number; empty?: string }
  | { t: "steps"; items: ViewStep[] }
  | { t: "avatars"; items: ViewAvatarRef[]; max?: number; label?: string }
  | { t: "chart"; kind: ViewChartKind; labels: string[]; series: ViewChartSeries[]; unit?: string; height?: number; title?: string }
  | { t: "md"; text: string }
  | { t: "toolbar"; actions?: ViewAction[]; segmented?: ViewSegmented; search?: ViewSearch }
  | { t: "columns"; cols: (typeof VIEW_COLUMNS)[number]; nodes: ViewNode[] };
export type ViewV113Type = ViewV113Node["t"];
export const VIEW_V113_TYPES: readonly ViewV113Type[] = ["metric", "meter", "status", "badges", "segmented", "kbd", "code", "copy", "timeline", "steps", "avatars", "chart", "md", "toolbar", "columns"];

type O = Record<string, unknown>;
const isObj = (v: unknown): v is O => typeof v === "object" && v !== null && !Array.isArray(v);
const NAME_RE = /^[a-zA-Z][\w.-]{0,63}$/;
const fin = (v: unknown) => typeof v === "number" && Number.isFinite(v);
const nonNeg = (v: unknown) => fin(v) && (v as number) >= 0;
const posInt = (v: unknown) => Number.isInteger(v) && (v as number) > 0;
const bool = (v: unknown) => v === undefined || typeof v === "boolean";
const arr = (v: unknown, max: number, min = 0): v is unknown[] => Array.isArray(v) && v.length >= min && v.length <= max;

export type V113Checker = {
  text: (v: unknown, opt?: boolean) => boolean;
  tone: (v: unknown) => boolean;
  badge: (v: unknown) => boolean;
  time: (v: unknown) => boolean;
  fail: (at: string, msg: string) => void;
  action: (at: string, v: unknown) => void;
  nodes: (at: string, v: unknown) => void;
  count: (n: number) => void;
  maxList: number;
  maxSpark: number;
};

const long = (v: unknown, max: number) => typeof v === "string" && v.length > 0 && v.length <= max;
const avatarOk = (k: V113Checker, v: unknown) => isObj(v) && k.text(v.name) && !!v.name && (v.uid === undefined || (typeof v.uid === "string" && k.text(v.uid)));

function actions(k: V113Checker, at: string, v: unknown, max: number): void {
  if (v === undefined) return;
  if (!arr(v, max, 1)) return k.fail(at, `是 1 到 ${max} 个动作`);
  v.forEach((a, i) => k.action(`${at}[${i}]`, a));
}

function segmented(k: V113Checker, at: string, n: O): void {
  if (typeof n.id !== "string" || !NAME_RE.test(n.id) || !k.text(n.label, true)) k.fail(at, "segmented 要有 id (字母开头的名字), label 太长");
  if (!arr(n.items, MAX_SEGMENTS, 2)) return k.fail(at, `items 是 2 到 ${MAX_SEGMENTS} 个选项`);
  const vals = new Set<string>();
  n.items.forEach((x, i) => {
    if (!isObj(x) || !k.text(x.value) || !x.value || !k.text(x.label) || !k.text(x.icon, true) || !k.text(x.count, true)) return k.fail(`${at}.items[${i}]`, "选项要有 value 与 label, icon / count 太长");
    if (vals.has(x.value as string)) k.fail(`${at}.items[${i}]`, `value "${String(x.value)}" 重复`);
    vals.add(x.value as string);
  });
  if (n.value !== undefined && !vals.has(n.value as string)) k.fail(at, "value 要是 items 里的一个");
  k.action(`${at}.action`, n.action);
}

/** 1.13 新节点的校验, 由 checkPluginView 调; 不是 1.13 节点直接返回。 */
export function checkV113Node(k: V113Checker, at: string, n: O): void {
  switch (n.t) {
    case "metric":
      if (!k.text(n.label) || !k.text(n.value) || !k.text(n.unit, true) || !k.text(n.hint, true) || !k.tone(n.tone)) k.fail(at, "metric 要有 label 与 value, unit / hint / tone 格式要对");
      if (n.delta !== undefined && !k.badge(n.delta)) k.fail(at, "delta 要是 {text, tone?}");
      if (n.spark !== undefined && !(arr(n.spark, k.maxSpark) && n.spark.every(fin))) k.fail(at, `spark 是至多 ${k.maxSpark} 个数`);
      return;
    case "meter": {
      const max = n.max === undefined ? METER_MAX : n.max;
      if (!(fin(max) && (max as number) > 0) || !nonNeg(n.value) || (n.value as number) > (max as number)) k.fail(at, "meter 的 value 是 0 到 max 的数, max 是正数 (默认 100)");
      if (!k.text(n.label, true) || !k.tone(n.tone)) k.fail(at, "label 太长或 tone 不对");
      if (n.segments === undefined) return;
      if (!arr(n.segments, MAX_METER_SEGMENTS, 1) || !n.segments.every((s) => isObj(s) && nonNeg(s.value) && k.tone(s.tone) && k.text(s.label, true))) return k.fail(at, `segments 是 1 到 ${MAX_METER_SEGMENTS} 段 {value, tone?, label?}`);
      if ((n.segments as O[]).reduce((a: number, s) => a + (s.value as number), 0) > (max as number)) k.fail(at, "segments 加起来不能超过 max");
      return;
    }
    case "status":
      if (!k.text(n.text) || !n.text || !k.tone(n.tone) || !bool(n.live) || !k.text(n.hint, true)) k.fail(at, "status 要有 text, tone / live / hint 格式要对");
      return;
    case "badges":
      if (!arr(n.items, k.maxList, 1) || !n.items.every(k.badge)) return k.fail(at, "badges 要有 1 个以上 {text, tone?, live?}");
      return k.count(n.items.length);
    case "segmented":
      return segmented(k, at, n);
    case "kbd":
      if (!arr(n.keys, MAX_VIEW_KBD, 1) || !n.keys.every((x) => long(x, MAX_KBD_KEY)) || !k.text(n.label, true)) k.fail(at, `kbd 的 keys 是 1 到 ${MAX_VIEW_KBD} 个键 (每个至多 ${MAX_KBD_KEY} 字)`);
      return;
    case "code":
      if (!long(n.code, MAX_VIEW_CODE)) k.fail(at, `code 是 1 到 ${MAX_VIEW_CODE} 字`);
      if (!(n.lang === undefined || (typeof n.lang === "string" && /^[\w+#.-]{1,24}$/.test(n.lang))) || !k.text(n.title, true) || !(n.maxLines === undefined || posInt(n.maxLines)) || !bool(n.copy)) k.fail(at, "lang 是语言名, title 太长, maxLines 是正整数, copy 是布尔");
      return;
    case "copy":
      if (!k.text(n.label) || !long(n.value, MAX_VIEW_CODE) || !bool(n.mask)) k.fail(at, "copy 要有 label 与 value, mask 是布尔");
      return;
    case "timeline":
      if (!k.text(n.empty, true) || !(n.peek === undefined || posInt(n.peek))) k.fail(at, "empty 太长或 peek 不是正整数");
      if (!arr(n.items, k.maxList)) return k.fail(at, `items 必须是数组 (最多 ${k.maxList} 条)`);
      k.count(n.items.length);
      return n.items.forEach((x, i) => {
        if (!isObj(x) || typeof x.id !== "string" || !x.id || !k.text(x.id) || !k.text(x.title) || x.time === undefined || !k.time(x.time) || !k.text(x.text, true) || !k.tone(x.tone) || !k.text(x.icon, true) || !k.text(x.who, true)) k.fail(`${at}.items[${i}]`, "一条要有 id, time 与 title");
      });
    case "steps":
      if (!arr(n.items, k.maxList, 1)) return k.fail(at, `items 是 1 到 ${k.maxList} 步`);
      k.count(n.items.length);
      return n.items.forEach((x, i) => {
        if (!isObj(x) || typeof x.id !== "string" || !x.id || !k.text(x.id) || !k.text(x.title) || !(VIEW_STEP_STATUS as readonly unknown[]).includes(x.status) || !k.text(x.note, true)) k.fail(`${at}.items[${i}]`, `一步要有 id, title 与 status (${VIEW_STEP_STATUS.join("/")})`);
      });
    case "avatars":
      if (!arr(n.items, k.maxList, 1) || !n.items.every((x) => avatarOk(k, x))) k.fail(at, "avatars 要有 1 个以上 {uid?, name}, 不收图片地址");
      if (!(n.max === undefined || posInt(n.max)) || !k.text(n.label, true)) k.fail(at, "max 是正整数, label 太长");
      return;
    case "chart": {
      if (!(VIEW_CHART_KINDS as readonly unknown[]).includes(n.kind)) k.fail(at, `kind 只能是 ${VIEW_CHART_KINDS.join(" / ")}`);
      if (!arr(n.labels, MAX_CHART_POINTS, 1) || !n.labels.every((x) => k.text(x))) return k.fail(at, `labels 是 1 到 ${MAX_CHART_POINTS} 个字符串`);
      const len = n.labels.length;
      if (!arr(n.series, MAX_CHART_SERIES, 1)) return k.fail(at, `series 是 1 到 ${MAX_CHART_SERIES} 个系列`);
      n.series.forEach((s, i) => {
        if (!isObj(s) || !k.text(s.name) || !(Array.isArray(s.values) && s.values.length === len && s.values.every(fin)) || !(s.series === undefined || (Number.isInteger(s.series) && (s.series as number) >= 0))) k.fail(`${at}.series[${i}]`, "系列要有 name 与和 labels 等长的 values, series 是非负整数");
      });
      if ((n.kind === "pie" || n.kind === "donut") && n.series.length !== 1) k.fail(at, "pie / donut 只能有一个系列");
      if (!k.text(n.unit, true) || !k.text(n.title, true) || !(n.height === undefined || posInt(n.height))) k.fail(at, "unit / title 太长, height 是正整数");
      return;
    }
    case "md":
      if (!long(n.text, MAX_VIEW_MD)) k.fail(at, `md 是 1 到 ${MAX_VIEW_MD} 字`);
      return;
    case "toolbar": {
      if (n.actions === undefined && n.segmented === undefined && n.search === undefined) return k.fail(at, "toolbar 至少要有 actions, segmented, search 之一");
      actions(k, `${at}.actions`, n.actions, MAX_TOOLBAR_ACTIONS);
      if (n.segmented !== undefined) (isObj(n.segmented) ? segmented(k, `${at}.segmented`, n.segmented) : k.fail(at, "segmented 要是对象"));
      const s = n.search;
      if (s === undefined) return;
      if (!isObj(s) || typeof s.id !== "string" || !NAME_RE.test(s.id) || !k.text(s.placeholder, true) || !k.text(s.value, true)) return k.fail(`${at}.search`, "search 要有 id (字母开头), placeholder / value 太长");
      return k.action(`${at}.search.action`, s.action);
    }
    case "columns":
      if (!(VIEW_COLUMNS as readonly unknown[]).includes(n.cols)) k.fail(at, `cols 只能是 ${VIEW_COLUMNS.join(" / ")}`);
      return k.nodes(`${at}.nodes`, n.nodes);
  }
}

/** 已有节点上的 1.13 字段: section 头部, tabs 页签, empty 的标题图标动作, kv 排法与复制。 */
export function checkV113Ext(k: V113Checker, at: string, n: O): void {
  if (n.t === "section") {
    if (!k.text(n.icon, true) || !k.text(n.count, true) || (n.badge !== undefined && !k.badge(n.badge))) k.fail(at, "icon / count 太长或 badge 不对");
    actions(k, `${at}.actions`, n.actions, MAX_HEAD_ACTIONS);
    if (n.menu !== undefined) k.action(`${at}.menu`, { call: "menu", label: "更多", menu: n.menu });
    if ((n.actions !== undefined || n.menu !== undefined || n.icon !== undefined) && !n.title) k.fail(at, "有头部图标或动作的 section 要有 title");
  }
  if (n.t === "tabs" && Array.isArray(n.items)) n.items.forEach((p, i) => isObj(p) && !(k.text(p.icon, true) && k.text(p.count, true)) && k.fail(`${at}.items[${i}]`, "icon / count 太长"));
  if (n.t === "empty") {
    if (!k.text(n.title, true) || !k.text(n.icon, true)) k.fail(at, "title / icon 太长");
    if (n.action !== undefined) k.action(`${at}.action`, n.action);
  }
  if (n.t === "kv") {
    if (!(n.layout === undefined || (VIEW_KV_LAYOUTS as readonly unknown[]).includes(n.layout))) k.fail(at, `layout 只能是 ${VIEW_KV_LAYOUTS.join(" / ")}`);
    if (Array.isArray(n.items) && n.items.some((c) => isObj(c) && !bool(c.copy))) k.fail(at, "格子的 copy 是布尔");
  }
}

/** 行的 1.13 字段; 回错误文字或 null。 */
export function rowV113Err(r: O, text: (v: unknown, opt?: boolean) => boolean, tone: (v: unknown) => boolean): string | null {
  const l = r.lead;
  if (l !== undefined) {
    const one = isObj(l) && Object.keys(l).length === 1;
    const ok = one && ((typeof l.icon === "string" && text(l.icon) && !!l.icon) || (isObj(l.avatar) && typeof l.avatar.name === "string" && !!l.avatar.name && text(l.avatar.name) && (l.avatar.uid === undefined || (typeof l.avatar.uid === "string" && text(l.avatar.uid)))) || (l.dot !== undefined && tone(l.dot)));
    if (!ok) return "lead 要是 {icon} / {avatar: {uid?, name}} / {dot: tone} 之一";
  }
  if (!text(r.meta, true)) return "meta 太长";
  if (r.kbd !== undefined && !(arr(r.kbd, MAX_VIEW_KBD, 1) && r.kbd.every((x) => long(x, MAX_KBD_KEY)))) return `kbd 是 1 到 ${MAX_VIEW_KBD} 个键`;
  return null;
}

/** 动作的 1.13 字段: ask 与字符串 confirm 二选一; pop 是至多 MAX_POP_NODES 个只读节点, 不能再带动作或 menu。 */
export function checkActionV113(k: V113Checker, at: string, a: O): void {
  const q = a.ask;
  if (q !== undefined) {
    if (a.confirm !== undefined) k.fail(at, "ask 与 confirm 二选一");
    if (!isObj(q) || !k.text(q.title) || !q.title || !k.text(q.text, true) || !(q.yes === undefined || long(q.yes, MAX_KBD_KEY + 4)) || !k.tone(q.tone)) k.fail(`${at}.ask`, "ask 要有 title, text / yes / tone 格式要对");
  }
  if (a.pop === undefined) return;
  if (a.menu !== undefined) k.fail(at, "pop 与 menu 二选一");
  if (!arr(a.pop, MAX_POP_NODES, 1)) return k.fail(`${at}.pop`, `pop 是 1 到 ${MAX_POP_NODES} 个节点`);
  const deny = JSON.stringify(a.pop).match(new RegExp(`"t":"(${POP_DENY.join("|")})"`));
  if (deny) k.fail(`${at}.pop`, `pop 只读, 不能放 ${deny[1]}`);
  k.nodes(`${at}.pop`, a.pop);
}
