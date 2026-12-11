// Issue 页的数据形状 (探针 issue/list, issue/view), 筛选, 存的视图, issue 与会话的关联
import { renderPrompt } from "@hx-aioa/protocol";

export type IssueLabel = { name: string; color: string; desc: string };
export type IssueRow = { number: number; title: string; author: string; open: boolean; reason: string; labels: IssueLabel[]; assignees: string[]; comments: number; updated: number; created: number; url: string };
export type IssueComment = { author: string; body: string; at: number };
export type IssueDetail = IssueRow & { body: string; milestone: string; thread: IssueComment[] };
export type IssueRepo = { repo: string; url: string; enabled: boolean };

export type IssueStateF = "open" | "closed" | "all";
export type Involve = "all" | "assigned" | "authored" | "mentioned";
export type IssueSort = "updated" | "created";
export type IssueQuery = { state: IssueStateF; involve: Involve; labels: string[]; sort: IssueSort; search: string };
export const DEFAULT_QUERY: IssueQuery = { state: "open", involve: "all", labels: [], sort: "updated", search: "" };

export const ISSUE_STATES: { value: IssueStateF; label: string }[] = [
  { value: "open", label: "打开" },
  { value: "closed", label: "已关闭" },
  { value: "all", label: "全部" },
];
export const INVOLVES: { value: Involve; label: string }[] = [
  { value: "all", label: "所有人的" },
  { value: "assigned", label: "指派给我" },
  { value: "authored", label: "我提的" },
  { value: "mentioned", label: "提到我" },
];
export const SORTS: { value: IssueSort; label: string }[] = [
  { value: "updated", label: "最近更新" },
  { value: "created", label: "最新创建" },
];

/** 状态的三种样子: 打开, 已完成, 不打算做 (文字 + 图标 + 颜色一起表达) */
export type IssueKind = "open" | "done" | "dropped";
export const kindOf = (i: Pick<IssueRow, "open" | "reason">): IssueKind => (i.open ? "open" : i.reason === "not_planned" ? "dropped" : "done");
export const KIND_ZH: Record<IssueKind, string> = { open: "打开", done: "已完成", dropped: "不打算做" };
export const KIND_TONE: Record<IssueKind, string> = { open: "text-success", done: "text-info", dropped: "text-muted-foreground" };

/** 标签颜色来自仓库数据: 底色淡, 边框中, 圆点原色; 文字用前景色, 深浅主题都看得清 */
export function labelStyle(color: string): Record<string, string> {
  if (!/^[0-9a-f]{6}$/.test(color)) return {};
  const c = `#${color}`;
  return { "--lb": c, backgroundColor: `color-mix(in oklab, ${c} 16%, transparent)`, borderColor: `color-mix(in oklab, ${c} 45%, transparent)` };
}

/** 本地再筛一次 (列表已回来时改搜索词不必等 gh): 标题, 号, 作者, 标签 */
export function matches(i: IssueRow, q: string): boolean {
  const s = q.trim().toLowerCase();
  if (!s) return true;
  const hay = `#${i.number} ${i.title} ${i.author} ${i.labels.map((l) => l.name).join(" ")}`.toLowerCase();
  return s.split(/\s+/).every((w) => hay.includes(w));
}

/** 查询 -> 探针参数 (全部 / 默认的项不发) */
export function queryParams(q: IssueQuery): Record<string, unknown> {
  const p: Record<string, unknown> = { state: q.state, sort: q.sort };
  if (q.involve !== "all") p.involve = q.involve;
  if (q.labels.length) p.labels = q.labels;
  if (q.search.trim()) p.search = q.search.trim();
  return p;
}

// 存的视图 (t3code issueSavedViews): 名字 + 查询, 按项目目录分开存在本机
export const STORAGE_ISSUE_VIEWS = "aioa.ag.issueViews";
export const STORAGE_ISSUE_CWD = "aioa.ag.issueCwd";
export type SavedView = { name: string; query: IssueQuery };
const VIEWS_MAX = 12;
type ViewStore = Record<string, SavedView[]>;
const readViews = (): ViewStore => {
  try {
    const v = JSON.parse(localStorage.getItem(STORAGE_ISSUE_VIEWS) ?? "{}") as unknown;
    return v && typeof v === "object" ? (v as ViewStore) : {};
  } catch {
    return {};
  }
};
export const savedViews = (cwd: string): SavedView[] => readViews()[cwd] ?? [];
export function saveView(cwd: string, name: string, query: IssueQuery): SavedView[] {
  const all = readViews();
  const n = name.trim();
  if (!n) return all[cwd] ?? [];
  const list = [{ name: n, query }, ...(all[cwd] ?? []).filter((v) => v.name !== n)].slice(0, VIEWS_MAX);
  localStorage.setItem(STORAGE_ISSUE_VIEWS, JSON.stringify({ ...all, [cwd]: list }));
  return list;
}
export function dropView(cwd: string, name: string): SavedView[] {
  const all = readViews();
  const list = (all[cwd] ?? []).filter((v) => v.name !== name);
  localStorage.setItem(STORAGE_ISSUE_VIEWS, JSON.stringify({ ...all, [cwd]: list }));
  return list;
}
export const sameQuery = (a: IssueQuery, b: IssueQuery): boolean => JSON.stringify({ ...a, labels: [...a.labels].sort() }) === JSON.stringify({ ...b, labels: [...b.labels].sort() });

// issue <-> 会话关联 (t3code IssueThreadLinks): 主机/会话 -> issue, 存在本机
export const STORAGE_ISSUE_LINKS = "aioa.ag.issueLinks";
export type IssueRef = { repo: string; number: number; title: string; url: string };
type LinkStore = Record<string, IssueRef>;
const readLinks = (): LinkStore => {
  try {
    return (JSON.parse(localStorage.getItem(STORAGE_ISSUE_LINKS) ?? "{}") as LinkStore) ?? {};
  } catch {
    return {};
  }
};
const linkKey = (host: string, sid: string) => `${host}/${sid}`;
export const issueOf = (host: string, sid: string): IssueRef | undefined => readLinks()[linkKey(host, sid)];
export function linkIssue(host: string, sid: string, ref: IssueRef | null): void {
  const all = readLinks();
  if (ref) all[linkKey(host, sid)] = ref;
  else delete all[linkKey(host, sid)];
  localStorage.setItem(STORAGE_ISSUE_LINKS, JSON.stringify(all));
}
/** 这个 issue 关联的会话 id (同一主机) */
export function sessionsOf(host: string, repo: string, number: number): string[] {
  const pre = `${host}/`;
  return Object.entries(readLinks())
    .filter(([k, r]) => k.startsWith(pre) && r.repo === repo && r.number === number)
    .map(([k]) => k.slice(pre.length));
}

// 从 issue 开会话: 新会话页读这两项预填输入框, 建好后把会话与 issue 关联
export const STORAGE_NEW_TEXT = "aioa.ag.newText";
export const STORAGE_NEW_ISSUE = "aioa.ag.newIssue";
const BODY_IN_PROMPT = 1500;
/** 用服务端下发的 issue-session 模板 (#313) 代入这个 issue; 正文只取前 BODY_IN_PROMPT 字。 */
export function issuePrompt(template: string, i: IssueDetail): string {
  const body = i.body.trim();
  const cut = body.length > BODY_IN_PROMPT ? `${body.slice(0, BODY_IN_PROMPT)}…` : body;
  return renderPrompt(template, { number: String(i.number), title: i.title, url: i.url, body: cut });
}
