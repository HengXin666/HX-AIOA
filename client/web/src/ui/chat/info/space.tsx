import { FILES_LOCAL_DIR } from "@hx-aioa/protocol";
import { Badge } from "@hx/ui/ui/badge";
import { Button } from "@hx/ui/ui/button";
import { Tree, type TreeItemState, type TreeNode, type TreeRowProps } from "@hx/ui/ui/tree";
import { FilePlus2, Terminal } from "lucide-react";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { NavLink } from "../../../app/nav-link";
import { type SpaceTree } from "../../../core/space";
import { shortTime } from "../../ChatList";
import { KitCopy, KitError, KitLoading, KitNotice, KitQuiet, KitSegment } from "../../kit";
import { sizeText } from "../../MessageParts";
import { contextDirSub, useContextView } from "./context";
// TODO(#2267): 换成 @hx/ui/ui/file-icon
import { FileIcon } from "./file-icon-shim";
import { FileSheet, NewFileSheet } from "./space-sheet";
import {
  countOf,
  findNode,
  isContextRow,
  LEVEL_EMPTY,
  LEVEL_NONE,
  levelsOf,
  parseSpaceUrl,
  rowsOf,
  shadowText,
  SPACE_TAB_LABEL,
  SPACE_TABS,
  spaceDirIds,
  spaceNodes,
  spaceSearch,
  writableLevels,
  type SpaceNode,
  type SpaceRow,
  type SpaceTab,
  type SpaceUrl,
} from "./space-model";
import { infoHref, openInfo } from "./who";

export { FileIcon };

// 作用域文件 (#2263, 切点 ui.chat.info.files): 跟着 项目 / 域 / 群 / 工作区 走的 skill, 记忆, 文档, 规章; 分层看或看合成, 点开预览, 弹层里改
const URL_EVENT = "aioa:space-url";
let mounted = 0;

const onUrl = (fn: () => void) => {
  window.addEventListener("popstate", fn);
  window.addEventListener(URL_EVENT, fn);
  return () => {
    window.removeEventListener("popstate", fn);
    window.removeEventListener(URL_EVENT, fn);
  };
};

/** 视图状态在查询串: 换分层不进历史, 打开文件与弹层模式进历史 (返回键关掉); owner 那一处离开页面时清掉。 */
export function useSpaceUrl(owner = false): SpaceUrl & { set: (p: Partial<SpaceUrl>, push?: boolean) => void } {
  const search = useSyncExternalStore(onUrl, () => location.search);
  const cur = parseSpaceUrl(search);
  const set = (p: Partial<SpaceUrl>, push = false) => {
    const url = new URL(location.href);
    url.search = spaceSearch(url.search, {
      ...parseSpaceUrl(url.search),
      ...p,
    });
    if (push) history.pushState(history.state, "", url);
    else history.replaceState(history.state, "", url);
    window.dispatchEvent(new Event(URL_EVENT));
  };
  // 离开页面时清掉; 等一拍再看还有没有页面挂着, 开发模式的严格模式卸了马上重挂不算离开
  useEffect(() => {
    if (!owner) return;
    mounted++;
    return () => {
      mounted--;
      setTimeout(() => {
        if (mounted) return;
        const url = new URL(location.href);
        const next = spaceSearch(url.search, { view: "space", tab: "all", open: null, mode: null, rev: null });
        if (next !== url.search) history.replaceState(history.state, "", ((url.search = next), url));
      });
    };
  }, [owner]);
  return { ...cur, set };
}

/** 行尾的层与盖住标记 (HX-UI Badge): 本群层实底, 别的层描边; 盖住远层带警示点。 */
function Marks({ r }: { r: SpaceRow }) {
  const shadow = shadowText(r);
  return (
    <>
      <Badge variant={r.level === "room" ? "secondary" : "outline"}>{SPACE_TAB_LABEL[r.level]}</Badge>
      {shadow && (
        <Badge variant="outline" dot={r.coveredBy ? "muted" : "warning"}>
          {shadow}
        </Badge>
      )}
    </>
  );
}

const Meta = ({ children }: { children: string }) => <span className="truncate text-xs text-muted-foreground tabular-nums">{children}</span>;

/** 规章叶子: 真链接进共享上下文子页 (中键开新标签页), 行尾写版本与重载情况。 */
function ContextLeaf({ channel, row }: { channel: string; row?: SpaceRow }) {
  const { view } = useContextView(channel);
  return (
    <NavLink href={infoHref(channel, "context")} className="flex min-w-0 flex-1 items-center gap-2" tabIndex={-1} data-context-dir="1">
      <span className="truncate">SKILL.md</span>
      <span className="flex-1" />
      <Meta>{contextDirSub(view)}</Meta>
      {row && <Marks r={row} />}
    </NavLink>
  );
}

const toTree = (ns: readonly SpaceNode[]): TreeNode<SpaceNode>[] =>
  ns.map((n) => ({
    id: n.id,
    label: n.children ? `${n.name}/` : n.name,
    textValue: n.name,
    data: n,
    icon: <FileIcon name={n.name} folder={!!n.children} kind={n.kind} />,
    ...(n.children ? { iconExpanded: <FileIcon name={n.name} folder open kind={n.kind} />, children: toTree(n.children) } : {}),
  }));

/** 目录树 (HX-UI Tree): skills/<名>/, memory/, wiki/.., context/; 方向键走, 左右开合, Enter 或点一下打开; 目录默认展开, 收起的记在本页。 */
function FileTree({ channel, rows, tab, context, openId, open }: { channel: string; rows: SpaceRow[]; tab: SpaceTab; context: boolean; openId: string | null; open: (r: SpaceRow) => void }) {
  // 合成里规章目录常在 (还没有规章也能点进去写第一版); 分层只在这层有它时出
  const ns = useMemo(() => spaceNodes(context ? rows : rows.filter((r) => !isContextRow(r.path)), context && tab === "all"), [rows, context, tab]);
  const nodes = useMemo(() => toTree(ns), [ns]);
  const [shut, setShut] = useState<string[]>([]);
  useEffect(() => setShut([]), [tab]);
  if (!ns.length) return <KitQuiet icon={<FilePlus2 />}>{LEVEL_EMPTY[tab]}</KitQuiet>;
  // 点一下打开文件; 规章叶子点击走它自己的链接, 键盘 Enter 才在这里跳
  const pick = (id: string | undefined, key = false) => {
    const n = id ? findNode(ns, id) : null;
    if (n?.row && !n.ctx) open(n.row);
    else if (n?.ctx && key) openInfo(channel, "context");
  };
  const label = (t: TreeNode<SpaceNode>, st: TreeItemState) => {
    const n = t.data!;
    if (n.ctx) return <ContextLeaf channel={channel} row={n.row} />;
    if (n.children)
      return (
        <span className="flex min-w-0 flex-1 items-center gap-2">
          <span className="truncate font-medium">{`${n.name}/`}</span>
          <span className="flex-1" />
          {!st.expanded && <Meta>{`${n.count} 个文件`}</Meta>}
        </span>
      );
    const r = n.row!;
    const e = r.entry;
    return (
      <span className="flex min-w-0 flex-1 items-center gap-2">
        <span className={`truncate ${r.coveredBy ? "text-muted-foreground line-through decoration-muted-foreground/40" : ""}`}>{n.name}</span>
        <span className="flex-1" />
        {e && <Meta>{`${sizeText(e.size)} · ${e.by.name} · ${shortTime(e.at)}`}</Meta>}
        <Marks r={r} />
      </span>
    );
  };
  const rowProps = (t: TreeNode<SpaceNode>): TreeRowProps => {
    const r = t.data!.row;
    return r ? { "data-space-file": r.path, "data-space-level": r.level, title: r.coveredBy ? "生效的是近层那份, 打开看这层的原文" : undefined } : {};
  };
  return (
    <Tree<SpaceNode>
      aria-label={`${SPACE_TAB_LABEL[tab]}的作用域文件`}
      nodes={nodes}
      expanded={spaceDirIds(ns).filter((id) => !shut.includes(id))}
      onExpandedChange={(_, c) => setShut((xs) => (c.expanded ? xs.filter((x) => x !== c.id) : [...xs, c.id]))}
      selected={openId ? [openId] : []}
      onSelectedChange={(ids) => pick(ids[0])}
      onAction={(t) => pick(t.id, true)}
      renderLabel={label}
      rowProps={rowProps}
      lines
      className="min-w-0"
    />
  );
}

/** 给人看 Agent 怎么拿到这些文件: 收活时按指纹自动同步, 也能手动拉。 */
function AgentNote({ channel }: { channel: string }) {
  const cmd = `hxaioa ctx space ${channel}`;
  return (
    <KitNotice tone="muted" icon={<Terminal />} title="Agent 怎么用" action={<KitCopy value={cmd} label="复制命令" mono />}>
      接入本群的 CLI Agent 收活时自动把这些文件同步到工作目录的 <code className="whitespace-nowrap">{FILES_LOCAL_DIR}/</code>, skill 另链进 <code className="whitespace-nowrap">.claude/skills/</code>; 手动同步{" "}
      <code className="whitespace-nowrap">{cmd}</code>
    </KitNotice>
  );
}

/** 作用域文件: 分层分段, 按种类的树, 新建; 打开的文件与弹层模式记在地址。 */
export function ScopedFiles({ channel, tree, err, reload, onTree, context, owner }: { channel: string; tree: SpaceTree | null; err: string | null; reload: () => void; onTree: (t: SpaceTree) => void; context: boolean; owner: boolean }) {
  const url = useSpaceUrl();
  if (err && !tree) return <KitError title="读不到作用域文件" reason={err} onRetry={reload} />;
  if (!tree) return <KitLoading rows={5} />;
  const levels = levelsOf(tree);
  const writable = writableLevels(tree, owner);
  const tab = url.tab;
  const rows = rowsOf(tree.files, tab);
  const open = (r: SpaceRow) => url.set({ open: { level: r.level, path: r.path }, mode: null, rev: null }, true);
  const openId = url.open && url.mode !== "new" ? `f:${url.open.level}:${url.open.path}` : null;
  const opts = SPACE_TABS.map((t) => ({
    value: t,
    label: t === "all" ? SPACE_TAB_LABEL[t] : `${SPACE_TAB_LABEL[t]}${countOf(tree, t) ? ` ${countOf(tree, t)}` : ""}`,
  }));
  const inLevel = tab === "all" || levels.includes(tab);
  return (
    <div className="flex flex-col gap-3" data-space-tab={tab}>
      <div className="flex items-center gap-2">
        <KitSegment label="看哪一层" options={opts} value={tab} onChange={(t) => url.set({ tab: t })} />
        <span className="flex-1" />
        <Button size="sm" variant="outline" disabled={!writable.length} title={writable.length ? undefined : "你不能写本群所在的任何一层"} onClick={() => url.set({ mode: "new", open: null, rev: null }, true)} data-space-new="1">
          <FilePlus2 /> 新建
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">{tab === "all" ? "同一路径近层盖住远层: 工作区 > 本群 > 域 > 项目" : inLevel ? `只看${SPACE_TAB_LABEL[tab]}层; 灰的是被近层盖住的` : ""}</p>
      {inLevel ? <FileTree channel={channel} rows={rows} tab={tab} context={context} openId={openId} open={open} /> : <KitQuiet icon={<FilePlus2 />}>{LEVEL_NONE[tab as Exclude<SpaceTab, "all">]}</KitQuiet>}
      <AgentNote channel={channel} />
      {url.open && url.mode !== "new" && (
        <FileSheet
          channel={channel}
          tree={tree}
          at={url.open}
          mode={url.mode}
          rev={url.rev}
          writable={writable}
          onMode={(m) => url.set({ mode: m, rev: null })}
          onRev={(rev) => url.set({ rev })}
          onClose={() => url.set({ open: null, mode: null, rev: null })}
          onTree={onTree}
        />
      )}
      {url.mode === "new" && <NewFileSheet channel={channel} tree={tree} writable={writable} tab={tab} onClose={() => url.set({ mode: null })} onDone={(t, at) => (onTree(t), url.set({ open: at, mode: null, rev: null }))} />}
    </div>
  );
}
