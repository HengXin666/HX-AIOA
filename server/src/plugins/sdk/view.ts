import {
  VIEW_VERSION,
  type PluginView,
  type ViewAction,
  type ViewAttnRow,
  type ViewPoster, type ViewGridCell,
  type ViewBadge,
  type ViewCard,
  type ViewCell,
  type ViewField,
  type ViewKpi,
  type ViewNode,
  type ViewPatch,
  type ViewRailItem,
  type ViewRefresh,
  type ViewRow,
  type ViewTab,
  type ViewTime,
  type ViewTimeFmt,
  type ViewTone,
  type ViewTreeNode,
  type ViewFlowItem,
  type ViewFlowNode,
  type ViewBarSeries,
  type ViewBarsNode,
  type ViewHeatNode,
  type ViewKanbanColumn,
  type ViewKanbanNode,
  type ViewChip,
  type ViewHeroNode,
  type ViewPosterLayout,
  type ViewRatingBody,
  type ViewSheetNode,
} from "@hx-aioa/protocol";

type Opt<T> = Partial<T>;
type Node<K extends ViewNode["t"]> = Extract<ViewNode, { t: K }>;
type Key = { key?: string };
const k = (o: Key = {}) => (o.key ? { key: o.key } : {});

/**
 * 拼插件界面 (#209, #214) 的小工具, 结果就是 protocol 的 PluginView, 宿主下发前会再校验。
 * 每个节点两端都由 AIOA Kit 的同名件画 (目录 UI_KIT, 文档 docs/api/plugin-ui.md); 插件不画外框, 标题, 背景, 也不拼字符串冒充控件。
 * 整页先看 recipes (列表页, 分组看板, 状态段), 单测用 "@hx-aioa/server/testing" 的 expectView。
 */
export const ui = {
  /** 整个界面; refresh.data: 本插件数据变了 (pdata_sync) 就重取, 首选; everySec: 定时重取, 只在清单声明 budget.viewPoll 时生效 (取两者较慢的, 没声明宿主丢掉, #1189); kpi: 铃铛数据道小看板的重点数字, 至多 4 格。 */
  view: (nodes: ViewNode[], opt: { title?: string; refresh?: ViewRefresh; kpi?: ViewKpi[]; accent?: string } = {}): PluginView => ({ v: VIEW_VERSION, nodes, ...opt }),
  /** 一块区域 (KitBlock); fold: 次要信息默认收起 (KitFold), 只露标题与 summary 一行 (账号, 额度, 进度都该 fold)。 */
  section: (title: string | undefined, nodes: ViewNode[], opt: Opt<Pick<Node<"section">, "summary" | "fold" | "key">> = {}): Node<"section"> => ({ t: "section", ...(title ? { title } : {}), ...opt, nodes }),
  /** 页内标签页 (KitTabs): 页内导航只用它, 不要用一排按钮假装。 */
  tabs: (items: ViewTab[], opt?: Key): Node<"tabs"> => ({ t: "tabs", ...k(opt), items }),
  tab: (id: string, title: string, nodes: ViewNode[], badge?: string): ViewTab => ({ id, title, nodes, ...(badge ? { badge } : {}) }),
  /** 一段说明文字 (KitText); 不要当标题, 提示 (用 banner), 空态 (用 empty) 或列表 (用 list)。 */
  text: (text: string, opt: Opt<Node<"text">> = {}): Node<"text"> => ({ t: "text", text, ...opt }),
  /** 一排数字格 (KitStats), 一个界面顶层只放一排。 */
  stats: (items: ViewCell[], opt?: Key): Node<"stats"> => ({ t: "stats", ...k(opt), items }),
  /** 横排小事实 (KitFacts); 超过 8 格放进 fold 的 section。 */
  kv: (items: ViewCell[], opt?: Key): Node<"kv"> => ({ t: "kv", ...k(opt), items }),
  /** 列表 (KitRow): 名称, 次行, 右侧值与变化, 标签; 次要数据放 facts, 走势, 链接, 操作都在点开后的 detail。 */
  list: (rows: ViewRow[], empty?: string, opt?: Key): Node<"list"> => ({ t: "list", ...k(opt), rows, ...(empty ? { empty } : {}) }),
  /** 分组树 (KitTree): 组头也是一行, 汇总放 summary。 */
  tree: (nodes: ViewTreeNode[], empty?: string): Node<"tree"> => ({ t: "tree", nodes, ...(empty ? { empty } : {}) }),
  /** 第 i / n 项 (KitSteps)。 */
  progress: (i: number, n: number, opt: Opt<Node<"progress">> = {}): Node<"progress"> => ({ t: "progress", i, n, ...opt }),
  /** 真正的二维数据 (KitTable), 3 到 6 列; 一两列用 list 或 kv。 */
  table: (cols: string[], rows: string[][]): Node<"table"> => ({ t: "table", cols, rows }),
  image: (url: string, alt?: string): Node<"image"> => ({ t: "image", url, ...(alt ? { alt } : {}) }),
  link: (label: string, url: string): Node<"link"> => ({ t: "link", label, url }),
  /** 一排按钮 (KitActions); 危险操作给 tone: "danger" 与 confirm。 */
  actions: (items: ViewAction[], opt?: Key): Node<"actions"> => ({ t: "actions", ...k(opt), items }),
  /** 表单 (KitForm); auto: 字段变了就提交第一个动作。 */
  form: (id: string, fields: ViewField[], actions: ViewAction[], auto?: boolean, sheet?: string): Node<"form"> => ({ t: "form", id, fields, actions, ...(auto ? { auto } : {}), ...(sheet ? { sheet } : {}) }),
  /** 提示条 (KitNotice): 出错, 要登录, 额度用完; 不要用带色的 text。 */
  banner: (tone: ViewTone, text: string, opt: Opt<Node<"banner">> = {}): Node<"banner"> => ({ t: "banner", tone, text, ...opt }),
  /** 空态 (KitQuiet)。 */
  empty: (text: string, tone?: ViewTone): Node<"empty"> => ({ t: "empty", text, ...(tone ? { tone } : {}) }),
  /** 1.3 (#612): 一组工作线卡片 (KitAgentCard), 每张一个干活的 Agent; 状态词用 VIEW_CARD_STATE 那张表。 */
  cards: (items: ViewCard[], empty?: string, opt?: Key): Node<"cards"> => ({ t: "cards", ...k(opt), items, ...(empty ? { empty } : {}) }),
  /** 分组头 (KitGroup): 图标, 组名, 标签, "n 个" 一行, 不套卡片。 */
  group: (title: string, nodes: ViewNode[], opt: Opt<Pick<Node<"group">, "icon" | "badge" | "count" | "key">> = {}): Node<"group"> => ({ t: "group", title, ...opt, nodes }),
  /** 时间线 (KitRail): 新的在前, 默认露 peek 条 (VIEW_PEEK)。 */
  rail: (items: ViewRailItem[], opt: Opt<Pick<Node<"rail">, "peek" | "empty">> = {}): Node<"rail"> => ({ t: "rail", items, ...opt }),
  /** 一排小片 (KitChipList); path: 路径, 文件名在前目录灰; 项可为 {text, count, action, on} (带数可点的筛选标签, #2351)。 */
  chips: (items: (string | ViewChip)[], opt: Opt<Pick<Node<"chips">, "title" | "path" | "peek">> = {}): Node<"chips"> => ({ t: "chips", items, ...opt }),
  /** 需要你看 (KitAttention): 没有行就别放这个节点, 不写 "暂无"。 */
  attention: (rows: ViewAttnRow[], title?: string): Node<"attention"> => ({ t: "attention", rows, ...(title ? { title } : {}) }),
  /** 自上次查看以来 (KitDigest): items 为空时写 quiet。 */
  digest: (title: string, items: ViewCell[], opt: Opt<Pick<Node<"digest">, "quiet" | "note" | "action" | "key">> = {}): Node<"digest"> => ({ t: "digest", title, items, ...opt }),
  /** 1.4 (#909): 海报墙 (KitPoster), 列数随宽度自适应; 没有海报时写 empty 说清为什么空。 */
  posters: (items: ViewPoster[], empty?: string, opt: Key & { layout?: ViewPosterLayout } = {}): Node<"posters"> => ({ t: "posters", ...k(opt), items, ...(empty ? { empty } : {}), ...(opt.layout ? { layout: opt.layout } : {}) }),
  /** #2351 条目头 (KitHero): 封面压在模糊背景上, 标题, 次行, 元信息, 评分, 至多 3 个按钮; 只放界面最前。旧端由宿主降级成海报加小事实。 */
  hero: (title: string, opt: Opt<Omit<ViewHeroNode, "t" | "title">> & Key = {}): Node<"hero"> => ({ t: "hero", title, ...opt }),
  /** #2351 只读评分 (KitRating): score 0 到 max (默认 10), 人数, 排名, 我的评分; 旧端降级成小事实。 */
  rating: (score: number, opt: Opt<Omit<ViewRatingBody, "score">> & Key = {}): Node<"rating"> => ({ t: "rating", score, ...opt }),
  /** #2351 底部弹层 (KitSheet): 页上一个按钮, 点开弹出 nodes (如集数格); 弹层里不能再有弹层; 旧端降级成收起的 section。 */
  sheet: (label: string, nodes: ViewNode[], opt: Opt<Omit<ViewSheetNode, "t" | "label" | "nodes">> & Key = {}): Node<"sheet"> => ({ t: "sheet", label, ...opt, nodes }),
  /** 1.5 (#942): 格子 (KitCellGrid), 集数 / 章节 / 签到日; label 最多 4 个字, on 高亮, tone 色点, dim 变淡。 */
  grid: (items: ViewGridCell[], opt: Opt<Pick<Node<"grid">, "title" | "note" | "empty" | "menu" | "key">> = {}): Node<"grid"> => ({ t: "grid", items, ...opt }),
  /** 1.7 (#1104): 依赖流 (KitFlow), 列表轨道与关系图; items 的 after 是组内前置的 id, 动作见 ViewFlowNode (check / open 收 id, link / unlink 收 from, to)。 */
  flow: (items: ViewFlowItem[], opt: Opt<Omit<ViewFlowNode, "t" | "items">> = {}): ViewFlowNode => ({ t: "flow", items, ...opt }),
  /** 柱状图 (KitBars, 1.9): 每格一个横轴标签; 一个系列时高亮 focus 那格 (默认最后一格), 多个系列堆叠带图例; avg 画均值虚线。 */
  bars: (labels: string[], series: ViewBarSeries[], opt: Opt<Omit<ViewBarsNode, "t" | "labels" | "series">> = {}): ViewBarsNode => ({ t: "bars", labels, series, ...opt }),
  /** 热力格 (KitHeat, 1.10): start 是第一格日期 YYYY-MM-DD, values 从早到晚每天的次数; 一周一列周一在上, focus 高亮一格 (默认最后一格)。 */
  kanban: (columns: ViewKanbanColumn[], opt: Opt<Omit<ViewKanbanNode, "t" | "columns">> = {}): ViewKanbanNode => ({ t: "kanban", columns, ...opt }),
  heat: (start: string, values: number[], opt: Opt<Omit<ViewHeatNode, "t" | "start" | "values">> = {}): ViewHeatNode => ({ t: "heat", start, values, ...opt }),
  /** 局部替换 (回包的 patch): 把界面里 key 相同的节点原地换成 node (自动带上这个 key), null 删除; 宿主不整页重画。节点帮手的 key 选项给要换的节点定 key。 */
  patch: (key: string, node: ViewNode | null): ViewPatch => ({ key, node: node && { ...node, key } }),
  /** 动作: call 回到本插件 views 的 act; icon 只用 UI_ICONS 里的名字。 */
  action: (call: string, label: string, opt: Opt<ViewAction> = {}): ViewAction => ({ call, label, ...opt }),
  /** 标签; live: 圆点跳动 (正在进行)。 */
  badge: (text: string, tone?: ViewTone, live?: boolean): ViewBadge => ({ text, ...(tone ? { tone } : {}), ...(live ? { live } : {}) }),
  /** 一格数据 (stats / kv / 行的 facts 共用)。 */
  cell: (label: string, value: string, tone?: ViewTone): ViewCell => ({ label, value, ...(tone ? { tone } : {}) }),
  time: (at: number, fmt: ViewTimeFmt): ViewTime => ({ at, fmt }),
};
