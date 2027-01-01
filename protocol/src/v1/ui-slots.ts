import { API_V1 } from "./constants";
import { HOST_PAGES, isHostPageId, type HostPageId } from "./host-pages";
import { VIEW_NODE_TYPES, type PluginView, type ViewNode, type ViewNodeType, type ViewTreeNode } from "./plugin-view";

// 插件界面插槽 (#214): 宿主登记位置与外框, 插件在清单 contributes.mounts 里声明 "在插槽 X 挂我的界面 Y";
// 标题, 图标, 背景由宿主画, 插件只给内容树; 新增挂载不改主仓。设计见 docs/design/ui-kit.md。
export const MOUNTS_POINT = "mounts";
// 一次取某个插槽里本账号全部挂载的界面 (带 ETag); 单个界面仍走 plugin-view
export const PATH_PLUGIN_SLOT_ROOT = `${API_V1}/plugin-slot`;
export const PATH_PLUGIN_SLOT = `${PATH_PLUGIN_SLOT_ROOT}/{slot}`;
export const pluginSlotPath = (slot: string) => `${API_V1}/plugin-slot/${encodeURIComponent(slot)}`;
export const QUERY_SLOT_CTX = "ctx";
// 单个界面经插槽打开时带 ?slot=<插槽>&ctx=<JSON>
export const QUERY_SLOT = "slot";
// 批量接口的过滤: 只要某个插件的 (插件详情), 只要这几项挂载 (总览勾选的卡片), 逗号分隔
export const QUERY_SLOT_PLUGIN = "plugin";
export const QUERY_SLOT_ONLY = "only";
// 插件界面诊断 (最近的校验错误与写法告警, 只在内存): 插件详情页给作者看
export const PATH_PLUGIN_VIEW_DIAG_ROOT = `${API_V1}/plugin-view-diag`;
export const PATH_PLUGIN_VIEW_DIAG = `${PATH_PLUGIN_VIEW_DIAG_ROOT}/{id}`;
export const pluginViewDiagPath = (plugin: string) => `${API_V1}/plugin-view-diag/${encodeURIComponent(plugin)}`;
export type ViewDiagEntry = { view: string; at: number; errors: string[]; lint: string[] };
export type ViewDiag = { plugin: string; items: ViewDiagEntry[] };

// 外框: page = 页头 (标题, 说明, 动作, 特色背景) + 内容; block = 区块卡片; fold = 折叠段 (一行标题 + 摘要); dialog = 页头按钮 + 弹窗
export const SLOT_FRAMES = ["page", "block", "fold", "dialog"] as const;
export type SlotFrame = (typeof SLOT_FRAMES)[number];

export type SlotDef = {
  title: string;
  frame: SlotFrame;
  // 默认是否显示; false 的要用户自己添加 (总览守 "插件不进总览" 的默认)
  shown: boolean;
  // 每个插件在这个插槽最多挂几个
  limit: number;
  // 只收这些节点; 不写就是全部
  nodes?: readonly ViewNodeType[];
  // 列表 / 树最多几行 (小位置防止塞满)
  maxRows?: number;
  // 宿主取界面时交给插件的上下文键 (对象级插槽, 如主机 id); 插件只能读到这些。ctx 来自客户端, 不可信:
  // 插件只拿它当本账号自己数据里的键 (uid 由宿主给, 读不到别的账号), 不能当授权依据
  ctx?: readonly string[];
  // 最小自动刷新间隔 (秒), 比 plugin-view 的通用下限更严
  minPoll?: number;
  // 附加位置 (#1311): 旧端不画只是少一块 (如消息下面的附注), 不算插件的界面需求, 按端兼容不因它降级
  extra?: boolean;
};

// 1.13 (T2): 卡片里也能放指标卡与图表 (两端都画); 老端由宿主降级成 stats 与表, 插件不用分端
const CARD_NODES: readonly ViewNodeType[] = ["stats", "list", "banner", "empty", "kv", "progress", "bars", "heat", "metric", "chart"];
const OVERVIEW_MIN_POLL_S = 60;
const PAGE_LIMIT = 3;
const RES_NAV_LIMIT = 4;
const ACTION_LIMIT = 4;
// GitHub 接入在总览挂未合入分支, 每日动态, 今天三张, 在 GitHub 页挂额度, 仓库, 足迹三块 (#1361)
const CARD_LIMIT = 3;
const CARD_ROWS = 5;
const RES_ROWS = 40;
export const SLOT_CTX_PATH = "path";
export const SLOT_CTX_HOST = "host";
export const SLOT_CTX_REPO = "repo";
// chat.message 的 ctx.path 写 chat/<群>
export const SLOT_CHAT_PREFIX = "chat/";
export const slotChatPath = (channel: string): string => `${SLOT_CHAT_PREFIX}${channel}`;
/** chat.message 插槽的界面按锚点拆开: 消息 seq -> 这条消息下面的节点; 没写 anchor 的顶层节点不画。 */
export function anchoredNodes(v: PluginView | undefined): Map<string, ViewNode[]> {
  const out = new Map<string, ViewNode[]>();
  for (const n of v?.nodes ?? []) if (n.t === "section" && n.anchor) out.set(n.anchor, [...(out.get(n.anchor) ?? []), ...n.nodes]);
  return out;
}

export const SLOTS = {
  // 插件空间里的面板: 即 widgets 面板里的 plugin_view 组件 (#209), 这里登记是为了统一外框与子集规则
  "space.panel": { title: "插件空间面板", frame: "block", shown: true, limit: 64 },
  // 独立页面: Web 侧栏 "插件" 下一项, 路由 #/plugins/_page/<挂载>[/<子路径>]; 安卓 我的 → 插件 里 "插件页面" 的子页
  "app.page": { title: "独立页面", frame: "page", shown: true, limit: PAGE_LIMIT, ctx: [SLOT_CTX_PATH] },
  // 总览上一张卡, 用户在总览添加了才显示
  "overview.card": { title: "总览卡片", frame: "block", shown: false, limit: CARD_LIMIT, nodes: CARD_NODES, maxRows: CARD_ROWS, minPoll: OVERVIEW_MIN_POLL_S },
  // 插件详情页选项下方的状态段 (账号, 额度, 授权); 选项本身仍用 settings 扩展点
  "plugin.detail": { title: "插件详情状态段", frame: "fold", shown: true, limit: 1 },
  // 主机详情里一段, ctx 给主机 id; Web 已登记, 安卓还没登记
  "host.detail": { title: "主机详情", frame: "block", shown: true, limit: 1, nodes: CARD_NODES, maxRows: CARD_ROWS, ctx: [SLOT_CTX_HOST] },
  // 仓库详情里一段 (#1291), ctx 给仓库全名 owner/name; Web 与安卓的 GitHub 仓库页都画; 整栏宽, 另收标签页与折叠段 (#1300)
  // 资源页里一段 (#1196): 资源站的一页 (如 GitHub 页) 整栏宽, 宿主只画这个资源对应插件的挂载 (按插件过滤), 不带 ctx; 收标签页, 折叠段, 链接与按钮 (#1361 同步, 刷新额度), 列表可以长些
  "res.detail": { title: "资源页详情", frame: "block", shown: true, limit: CARD_LIMIT, nodes: [...CARD_NODES, "tabs", "section", "link", "actions"], maxRows: RES_ROWS },
  // 资源下一项 (#1359): Web 侧栏 资源 的子项与资源页分栏, 安卓资源站的段; 宿主原生页写 host (HOST_PAGES), 路由与只给主人由宿主定
  "res.nav": { title: "资源子项", frame: "page", shown: true, limit: RES_NAV_LIMIT },
  // 插件空间整页 (#1359): 插件自己的空间 (widgets:<插件>) 不套面板网格, 整页换成这个挂载
  "space.page": { title: "插件空间整页", frame: "page", shown: true, limit: 1 },
  // 插件空间页头动作 (#1359): 页头一个按钮, 点了开弹窗
  "space.action": { title: "插件空间页头动作", frame: "dialog", shown: true, limit: ACTION_LIMIT },
  // 群消息下方 (#1311): 每个群取一次, ctx.path = chat/<群>; 顶层段写 anchor = 消息 seq, 宿主把它画在那条消息下面 (如那条消息生出来的待办)
  "chat.message": { title: "消息下方", frame: "block", shown: true, extra: true, limit: 1, nodes: ["section", "flow", "list", "chips", "empty"], ctx: [SLOT_CTX_PATH] },
  "repo.detail": { title: "仓库详情", frame: "block", shown: true, limit: 1, nodes: [...CARD_NODES, "tabs", "section"], maxRows: CARD_ROWS, ctx: [SLOT_CTX_REPO] },
} as const satisfies Record<string, SlotDef>;
export type SlotId = keyof typeof SLOTS;
export const SLOT_IDS = Object.keys(SLOTS) as SlotId[];
export const isSlotId = (v: unknown): v is SlotId => typeof v === "string" && Object.hasOwn(SLOTS, v);
export const slotDef = (s: SlotId): SlotDef => SLOTS[s];

/** 清单里的一项挂载: 在插槽 slot 放本插件 views 里的界面 view, 或宿主原生页 host (二选一); 标题与图标给宿主外框用。 */
// pin (#1311): overview.card 的卡片默认勾上 (用户没取消过就显示), 用于原来端上一直显示的卡片 (安卓总览的重点待办); Web 总览照旧由用户勾选
// entry: false 只给 app.page, 只作别处的子页 (跳转目标), 插件栏与插件页面不列入口 (#1738)
export type MountDecl = { id: string; slot: SlotId; view?: string; host?: HostPageId; title: string; icon?: string; summary?: string; order?: number; pin?: boolean; entry?: boolean };
/** 插件栏 / 插件页面要列的 app.page 入口: 去掉只作子页的 (entry: false)。 */
export const pageEntries = <T extends Pick<MountDecl, "entry">>(mounts: readonly T[]): T[] => mounts.filter((m) => m.entry !== false);
/** 批量接口的一项: 挂载 + 它的界面 (取界面失败时给 error, 不让一个插件挡住整个插槽)。 */
export type SlotItem = MountDecl & { plugin: string; view$?: PluginView; error?: string };
export type SlotReply = { slot: SlotId; items: SlotItem[] };

const MAX_TITLE = 24;
const MAX_SUMMARY = 80;
const MAX_ORDER = 1000;
const MAX_CTX = 200;
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** 校验 contributes.mounts; 返回错误文字或 null。views 是本插件声明过的界面 id。 */
export function mountsError(id: string, mounts: unknown, views: ReadonlySet<string>, isIcon: (s: string) => boolean): string | null {
  if (mounts === undefined) return null;
  if (!Array.isArray(mounts)) return "contributes.mounts 必须是数组";
  const per = new Map<string, number>();
  for (const m of mounts) {
    if (!isObj(m) || typeof m.id !== "string") return "mounts 的每项都要有 id";
    const at = `mounts/${m.id}`;
    if (!isSlotId(m.slot)) return `${at}: 没有插槽 ${String(m.slot)}, 可用: ${SLOT_IDS.join(", ")}`;
    const e = targetError(m);
    if (e) return `${at}: ${e}`;
    if (m.view !== undefined && !views.has(m.view as string)) return `${at}: view 要写本插件 contributes.views 里的 id`;
    if (typeof m.title !== "string" || !m.title.trim() || m.title.length > MAX_TITLE) return `${at}: title 是 1 到 ${MAX_TITLE} 字`;
    if (m.summary !== undefined && !(typeof m.summary === "string" && m.summary.length <= MAX_SUMMARY)) return `${at}: summary 至多 ${MAX_SUMMARY} 字`;
    if (m.icon !== undefined && !(typeof m.icon === "string" && isIcon(m.icon))) return `${at}: icon 只能用图标目录 UI_ICONS 里的名字`;
    if (m.order !== undefined && !(Number.isInteger(m.order) && Math.abs(m.order as number) <= MAX_ORDER)) return `${at}: order 是 -${MAX_ORDER} 到 ${MAX_ORDER} 的整数`;
    if (m.pin !== undefined && !(typeof m.pin === "boolean" && m.slot === "overview.card")) return `${at}: pin 是布尔, 只用于 overview.card`;
    if (m.entry !== undefined && !(m.entry === false && m.slot === "app.page")) return `${at}: entry 只能写 false, 只用于 app.page`;
    const n = (per.get(m.slot) ?? 0) + 1;
    per.set(m.slot, n);
    if (n > SLOTS[m.slot].limit) return `${at}: 插槽 ${m.slot} 每个插件最多挂 ${SLOTS[m.slot].limit} 个`;
  }
  return id ? null : "缺插件 id";
}

// view 与 host 恰好一个; host 要在登记表里, 插槽对得上, 不是宿主自己的 core 条目
function targetError(m: Record<string, unknown>): string | null {
  if ((m.view === undefined) === (m.host === undefined)) return "view 与 host 要写且只写一个";
  if (m.view !== undefined) return typeof m.view === "string" ? null : "view 要写本插件 contributes.views 里的 id";
  if (!isHostPageId(m.host)) return `没有宿主原生页 ${String(m.host)}, 可用: ${Object.keys(HOST_PAGES).join(", ")}`;
  const def = HOST_PAGES[m.host];
  if (def.slot !== m.slot) return `宿主原生页 ${m.host} 只能挂在插槽 ${def.slot}`;
  return "core" in def ? `${m.host} 是宿主自己的条目, 插件不能声明` : null;
}

function walk(nodes: readonly ViewNode[], fn: (n: ViewNode) => void): void {
  for (const n of nodes) {
    fn(n);
    if (n.t === "section" || n.t === "sheet") walk(n.nodes, fn);
    if (n.t === "tabs") for (const p of n.items) walk(p.nodes, fn);
    if (n.t === "list") for (const r of n.rows) if (r.detail) walk(r.detail, fn);
  }
}

const treeRows = (gs: readonly ViewTreeNode[]): number => gs.reduce((n, g) => n + (g.rows?.length ?? 0) + treeRows(g.children ?? []), 0);

/** 界面放进某个插槽前的子集检查: 只收登记的节点, 全部列表与树合计的行数, 刷新间隔不超限。 */
export function checkSlotView(slot: SlotId, v: PluginView): string[] {
  const def: SlotDef = SLOTS[slot];
  const errs: string[] = [];
  const allow = new Set<string>(def.nodes ?? VIEW_NODE_TYPES);
  let rows = 0;
  walk(v.nodes, (n) => {
    if (!allow.has(n.t)) errs.push(`插槽 ${slot} 不收 ${n.t} 节点, 只收: ${[...allow].join(", ")}`);
    rows += n.t === "list" ? n.rows.length : n.t === "tree" ? treeRows(n.nodes) : 0;
  });
  if (def.maxRows !== undefined && rows > def.maxRows) errs.push(`插槽 ${slot} 的列表最多 ${def.maxRows} 行 (全部列表与树合计), 多的放到 app.page`);
  const poll = v.refresh?.everySec;
  if (def.minPoll !== undefined && poll !== undefined && poll < def.minPoll) errs.push(`插槽 ${slot} 的 refresh.everySec 不能小于 ${def.minPoll}`);
  return [...new Set(errs)];
}

/** 只留插槽登记过的上下文键, 每个值至多 200 字。 */
export function slotCtx(slot: SlotId, raw: Record<string, unknown>): Record<string, string> {
  const keys: readonly string[] = (SLOTS[slot] as SlotDef).ctx ?? [];
  const out: Record<string, string> = {};
  for (const k of keys) if (typeof raw[k] === "string" && (raw[k] as string).length <= MAX_CTX) out[k] = raw[k] as string;
  return out;
}
