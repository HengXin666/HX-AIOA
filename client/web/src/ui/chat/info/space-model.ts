import { FILE_CONTEXT_PATH, FILE_KINDS, FILE_LEVELS, normFilePath, type FileKind, type FileLevel, type FileResolved, type FileRevision, type FilesTree } from "@hx-aioa/protocol";

// 作用域文件页 (#2263 #2267, 切点 ui.chat.info.files) 的纯逻辑: 分层视图, 目录树, 盖住标记, 谁能写哪层, 新建路径, 编辑器语言, 修订对比, 地址里的视图状态; 自测 space-model.check.ts

export type SpaceTab = FileLevel | "all";
export const SPACE_TABS: readonly SpaceTab[] = ["room", "project", "domain", "workspace", "all"];
export const SPACE_TAB_LABEL: Record<SpaceTab, string> = {
  room: "本群",
  project: "项目",
  domain: "域",
  workspace: "工作区",
  all: "合成",
};
export const levelName = (l: FileLevel): string => `${SPACE_TAB_LABEL[l]}层`;

// 每层空着时写这层放什么; 本群不在这层 (没有域, 没映射工作区) 时另一句
export const LEVEL_EMPTY: Record<SpaceTab, string> = {
  room: "本群层还没有文件。放只给这个群用的记忆, 交接文档与 skill, 群成员都能写",
  project: "项目层还没有文件。放整个项目通用的 skill 与规章, 项目里每个群都会收到",
  domain: "域层还没有文件。放这个域里几个群共用的 skill 与文档",
  workspace: "工作区层还没有文件。放映射的 hxoa 工作区专用的说明与记忆",
  all: "还没有作用域文件。新建一份记忆或文档, 群里的 Agent 下次收活自动同步",
};
export const LEVEL_NONE: Record<FileLevel, string> = {
  room: "这里不是群聊, 没有本群层",
  project: "本群不在任何项目里",
  domain: "本群不在任何域里",
  workspace: "本群没有映射 hxoa 工作区",
};

/** 一行: entry 是这一层 (或合成后生效) 的那一版; coveredBy 是在分层视图里它被哪个近层盖住 (这时只知道路径)。 */
export type SpaceRow = {
  path: string;
  kind: FileKind;
  level: FileLevel;
  entry: FileResolved | null;
  coveredBy: FileLevel | null;
  shadows: FileLevel[];
};

export function rowsOf(files: readonly FileResolved[], tab: SpaceTab): SpaceRow[] {
  if (tab === "all")
    return files.map((f) => ({
      path: f.path,
      kind: f.kind,
      level: f.level,
      entry: f,
      coveredBy: null,
      shadows: f.shadowed,
    }));
  const out: SpaceRow[] = [];
  for (const f of files) {
    if (f.level === tab)
      out.push({
        path: f.path,
        kind: f.kind,
        level: tab,
        entry: f,
        coveredBy: null,
        shadows: f.shadowed,
      });
    else if (f.shadowed.includes(tab))
      out.push({
        path: f.path,
        kind: f.kind,
        level: tab,
        entry: null,
        coveredBy: f.level,
        shadows: [],
      });
  }
  return out;
}

/** 目录树的一个节点: 目录 (children) 或文件 (row); 规章还没有文件时是 ctx 占位叶子, 点进共享上下文子页写第一版。 */
export type SpaceNode = { id: string; name: string; path: string; kind: FileKind; row?: SpaceRow; ctx?: boolean; children?: SpaceNode[]; count: number };

const KIND_RANK = (n: SpaceNode) => FILE_KINDS.indexOf(n.kind);

/** 按路径摊成目录树 (skills/<名>/, memory/, wiki/<子目录>/, context/); 顶层按种类排, 目录里先目录后文件; withContext 时规章目录常在。 */
export function spaceNodes(rows: readonly SpaceRow[], withContext: boolean): SpaceNode[] {
  const root: SpaceNode = { id: "d:", name: "", path: "", kind: "memory", children: [], count: 0 };
  const dirOf = (parent: SpaceNode, name: string, kind: FileKind): SpaceNode => {
    const path = `${parent.path}${name}/`;
    let d = parent.children!.find((c) => c.children && c.name === name);
    if (!d) parent.children!.push((d = { id: `d:${path}`, name, path, kind, children: [], count: 0 }));
    return d;
  };
  const leaf = (path: string, kind: FileKind, row?: SpaceRow) => {
    const segs = path.split("/");
    let at = root;
    const chain = [root];
    for (const s of segs.slice(0, -1)) chain.push((at = dirOf(at, s, kind)));
    for (const d of chain) d.count++;
    at.children!.push({ id: row ? `f:${row.level}:${path}` : `c:${path}`, name: segs.at(-1)!, path, kind, row, ctx: kind === "context" || undefined, count: 1 });
  };
  for (const r of rows) leaf(r.path, r.kind, r);
  if (withContext && !rows.some((r) => isContextRow(r.path))) leaf(FILE_CONTEXT_PATH, "context");
  const sort = (ns: SpaceNode[]): SpaceNode[] => ns.map((n) => (n.children ? { ...n, children: sort(n.children) } : n)).sort((a, b) => Number(!a.children) - Number(!b.children) || a.name.localeCompare(b.name));
  return sort(root.children!).sort((a, b) => KIND_RANK(a) - KIND_RANK(b));
}

/** 树里全部目录 id (默认都展开)。 */
export const spaceDirIds = (ns: readonly SpaceNode[]): string[] => ns.flatMap((n) => (n.children ? [n.id, ...spaceDirIds(n.children)] : []));

export const findNode = (ns: readonly SpaceNode[], id: string): SpaceNode | null => {
  for (const n of ns) {
    if (n.id === id) return n;
    const hit = n.children ? findNode(n.children, id) : null;
    if (hit) return hit;
  }
  return null;
};

const LANG: Record<string, string> = {
  md: "markdown",
  markdown: "markdown",
  json: "json",
  jsonc: "json",
  yaml: "yaml",
  yml: "yaml",
  toml: "toml",
  ts: "ts",
  tsx: "tsx",
  js: "js",
  mjs: "js",
  jsx: "jsx",
  sh: "bash",
  bash: "bash",
  py: "python",
  sql: "sql",
  html: "html",
  css: "css",
  xml: "xml",
  txt: "plaintext",
};

/** CodeEditor 的语言: 按扩展名, 认不得的不高亮。 */
export const langOf = (path: string): string => LANG[/\.([^./]+)$/.exec(path)?.[1]?.toLowerCase() ?? ""] ?? "plaintext";

export const isMarkdown = (path: string): boolean => langOf(path) === "markdown";

/** 第 i 条修订 (新到旧排) 的改动: 这一版与上一版的正文; 取不到的一边是 undefined (raw 只给当前版, 更早的只在本机缓存里有); 第一版的上一版是空, 删除的一版是空。 */
export function revDiff(list: readonly Pick<FileRevision, "sha" | "deleted">[], i: number, known: (sha: string) => string | undefined): { value: string | undefined; original: string | undefined } {
  const body = (r: Pick<FileRevision, "sha" | "deleted"> | undefined) => (!r || r.deleted ? "" : known(r.sha));
  return { value: list[i] ? body(list[i]) : undefined, original: body(list[i + 1]) };
}

/** 行上的标记文字: "盖住 项目层" / "被 本群层 盖住"。 */
export function shadowText(r: Pick<SpaceRow, "coveredBy" | "shadows">): string | null {
  if (r.coveredBy) return `被 ${levelName(r.coveredBy)} 盖住`;
  return r.shadows.length ? `盖住 ${[...r.shadows].reverse().map(levelName).join(" ")}` : null;
}

export const isContextRow = (path: string): boolean => path === FILE_CONTEXT_PATH;

/** 本群在哪几层 (按树的 layers, 远到近)。 */
export const levelsOf = (tree: Pick<FilesTree, "layers">): FileLevel[] => FILE_LEVELS.filter((l) => tree.layers.some((x) => x.level === l));
export const countOf = (tree: Pick<FilesTree, "layers">, l: FileLevel): number | null => tree.layers.find((x) => x.level === l)?.count ?? null;

/** 我能写的层: 本群层群成员都能写; 域, 项目, 工作区层只有主人 (服务端 files.write.allow 再判, 这里只决定给不给入口); 已有我能改的文件的层也算。 */
export function writableLevels(tree: Pick<FilesTree, "layers" | "files">, owner: boolean): FileLevel[] {
  const mine = new Set((tree.files ?? []).filter((f) => f.editable).map((f) => f.level));
  return levelsOf(tree).filter((l) => l === "room" || owner || mine.has(l));
}

/** 能不能改这一行: 生效版看服务端给的 editable, 被盖住的远层看我能不能写那层。 */
export const rowEditable = (r: SpaceRow, writable: readonly FileLevel[]): boolean => (r.entry ? r.entry.editable : writable.includes(r.level)) && !isContextRow(r.path);

// 新建只给三种: 规章走共享上下文子页
export const NEW_KINDS = ["memory", "wiki", "skill"] as const satisfies readonly FileKind[];
export type NewKind = (typeof NEW_KINDS)[number];
export const NEW_HINT: Record<NewKind, string> = {
  memory: "memory/<名>.md",
  wiki: "wiki/<名>.md, 可带子目录",
  skill: "skills/<名>/SKILL.md",
};

/** 新建的路径: 名字按种类补目录与 .md, 不合法返回 null。 */
export function newFilePath(kind: NewKind, name: string): string | null {
  const n = name.trim().replace(/^\/+|\/+$/g, "");
  if (!n) return null;
  const md = (s: string) => (/\.[\p{L}\p{N}]+$/u.test(s) ? s : `${s}.md`);
  if (kind === "skill") return n.includes("/") ? null : normFilePath(`skills/${n}/SKILL.md`);
  if (kind === "memory") return n.includes("/") ? null : normFilePath(`memory/${md(n)}`);
  return normFilePath(`wiki/${md(n)}`);
}

export const textBytes = (s: string): number => new TextEncoder().encode(s).length;

/** 新 skill 的起手正文 (带 skill 的 frontmatter, Claude Code 等直接认)。 */
export const newFileText = (kind: NewKind, path: string): string => {
  const name = path.split("/").at(-2) ?? "";
  return kind === "skill" ? `---\nname: ${name}\ndescription: 什么时候用这个 skill\n---\n\n# ${name}\n` : `# ${path.split("/").at(-1)!.replace(/\.md$/, "")}\n`;
};

// 地址里的视图状态 (查询串): sv=chat 聊天附件; slv=<层> 分层看 (不写是合成); sfl / sfp 打开的文件; sm=edit|history|delete|new 弹层里的模式; srv 历史里看哪一版
export type SpaceMode = "edit" | "history" | "delete" | "new";
export type SpaceUrl = {
  view: "space" | "chat";
  tab: SpaceTab;
  open: { level: FileLevel; path: string } | null;
  mode: SpaceMode | null;
  rev: number | null;
};
export const SPACE_PARAMS = {
  view: "sv",
  tab: "slv",
  level: "sfl",
  path: "sfp",
  mode: "sm",
  rev: "srv",
} as const;
const MODES: readonly SpaceMode[] = ["edit", "history", "delete", "new"];

export function parseSpaceUrl(search: string): SpaceUrl {
  const p = new URLSearchParams(search);
  const tab = p.get(SPACE_PARAMS.tab) ?? "";
  const level = p.get(SPACE_PARAMS.level) ?? "";
  const path = p.get(SPACE_PARAMS.path) ?? "";
  const mode = p.get(SPACE_PARAMS.mode) ?? "";
  const lv = (FILE_LEVELS as readonly string[]).includes(level) ? (level as FileLevel) : null;
  return {
    view: p.get(SPACE_PARAMS.view) === "chat" ? "chat" : "space",
    tab: (SPACE_TABS as readonly string[]).includes(tab) ? (tab as SpaceTab) : "all",
    open: lv && path ? { level: lv, path } : null,
    mode: (MODES as readonly string[]).includes(mode) ? (mode as SpaceMode) : null,
    rev: /^[1-9]\d*$/.test(p.get(SPACE_PARAMS.rev) ?? "") ? Number(p.get(SPACE_PARAMS.rev)) : null,
  };
}

/** 写回查询串: 默认值不写。 */
export function spaceSearch(search: string, s: SpaceUrl): string {
  const p = new URLSearchParams(search);
  const put = (k: string, v: string | null) => (v ? p.set(k, v) : p.delete(k));
  put(SPACE_PARAMS.view, s.view === "chat" ? "chat" : null);
  put(SPACE_PARAMS.tab, s.tab === "all" ? null : s.tab);
  put(SPACE_PARAMS.level, s.open?.level ?? null);
  put(SPACE_PARAMS.path, s.open?.path ?? null);
  put(SPACE_PARAMS.mode, s.mode);
  put(SPACE_PARAMS.rev, s.rev ? String(s.rev) : null);
  const out = p.toString();
  return out ? `?${out}` : "";
}
