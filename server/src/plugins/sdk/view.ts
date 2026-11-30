import {
  VIEW_VERSION,
  type PluginView,
  type ViewAction,
  type ViewBadge,
  type ViewCell,
  type ViewField,
  type ViewNode,
  type ViewRefresh,
  type ViewRow,
  type ViewTime,
  type ViewTimeFmt,
  type ViewTone,
  type ViewTreeNode,
} from "@hx-aioa/protocol";

type Opt<T> = Partial<T>;
type Node<K extends ViewNode["t"]> = Extract<ViewNode, { t: K }>;

/** 拼插件界面 (#209) 的小工具: 只是少写字段名, 结果就是 protocol 的 PluginView, 宿主下发前会再校验。 */
export const ui = {
  view: (nodes: ViewNode[], opt: { title?: string; refresh?: ViewRefresh } = {}): PluginView => ({ v: VIEW_VERSION, nodes, ...opt }),
  section: (title: string | undefined, nodes: ViewNode[], opt: Opt<Pick<Node<"section">, "summary" | "fold">> = {}): Node<"section"> => ({ t: "section", ...(title ? { title } : {}), ...opt, nodes }),
  text: (text: string, opt: Opt<Node<"text">> = {}): Node<"text"> => ({ t: "text", text, ...opt }),
  stats: (items: ViewCell[]): Node<"stats"> => ({ t: "stats", items }),
  kv: (items: ViewCell[]): Node<"kv"> => ({ t: "kv", items }),
  list: (rows: ViewRow[], empty?: string): Node<"list"> => ({ t: "list", rows, ...(empty ? { empty } : {}) }),
  tree: (nodes: ViewTreeNode[], empty?: string): Node<"tree"> => ({ t: "tree", nodes, ...(empty ? { empty } : {}) }),
  progress: (i: number, n: number, opt: Opt<Node<"progress">> = {}): Node<"progress"> => ({ t: "progress", i, n, ...opt }),
  table: (cols: string[], rows: string[][]): Node<"table"> => ({ t: "table", cols, rows }),
  image: (url: string, alt?: string): Node<"image"> => ({ t: "image", url, ...(alt ? { alt } : {}) }),
  link: (label: string, url: string): Node<"link"> => ({ t: "link", label, url }),
  actions: (items: ViewAction[]): Node<"actions"> => ({ t: "actions", items }),
  form: (id: string, fields: ViewField[], actions: ViewAction[], auto?: boolean): Node<"form"> => ({ t: "form", id, fields, actions, ...(auto ? { auto } : {}) }),
  banner: (tone: ViewTone, text: string, opt: Opt<Node<"banner">> = {}): Node<"banner"> => ({ t: "banner", tone, text, ...opt }),
  empty: (text: string, tone?: ViewTone): Node<"empty"> => ({ t: "empty", text, ...(tone ? { tone } : {}) }),
  action: (call: string, label: string, opt: Opt<ViewAction> = {}): ViewAction => ({ call, label, ...opt }),
  badge: (text: string, tone?: ViewTone): ViewBadge => ({ text, ...(tone ? { tone } : {}) }),
  time: (at: number, fmt: ViewTimeFmt): ViewTime => ({ at, fmt }),
};
