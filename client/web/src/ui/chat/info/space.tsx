import { FILE_CONTEXT_PATH, FILES_LOCAL_DIR, type FileKind } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { BookText, Brain, FilePlus2, Puzzle, ScrollText, Terminal } from "lucide-react";
import { useEffect, useSyncExternalStore, type ReactNode } from "react";
import { type SpaceTree } from "../../../core/space";
import { shortTime } from "../../ChatList";
import { KitCopy, KitError, KitLoading, KitNotice, KitQuiet, KitRow, KitRowGroup, KitSegment, KitTree, type KitBadge, type KitTreeGroup } from "../../kit";
import { sizeText } from "../../MessageParts";
import { ContextDirRow, useContextView } from "./context";
import { FileSheet, NewFileSheet } from "./space-sheet";
import { countOf, groupRows, isContextRow, LEVEL_EMPTY, LEVEL_NONE, levelsOf, parseSpaceUrl, rowsOf, shadowText, SPACE_TAB_LABEL, SPACE_TABS, spaceSearch, writableLevels, type SpaceRow, type SpaceTab, type SpaceUrl } from "./space-model";
import { infoHref } from "./who";

// 作用域文件 (#2263, 切点 ui.chat.info.files): 跟着 项目 / 域 / 群 / 工作区 走的 skill, 记忆, 文档, 规章; 分层看或看合成, 点开预览, 弹层里改
const URL_EVENT = "aioa:space-url";
let mounted = 0;
const KIND_ICON: Record<FileKind, ReactNode> = {
  skill: <Puzzle />,
  memory: <Brain />,
  wiki: <BookText />,
  context: <ScrollText />,
};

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
        const next = spaceSearch(url.search, { view: "space", tab: "all", open: null, mode: null });
        if (next !== url.search) history.replaceState(history.state, "", ((url.search = next), url));
      });
    };
  }, [owner]);
  return { ...cur, set };
}

function badgesOf(r: SpaceRow): KitBadge[] {
  const shadow = shadowText(r);
  return [
    {
      text: SPACE_TAB_LABEL[r.level],
      tone: r.level === "room" ? "primary" : "muted",
    },
    ...(shadow ? [{ text: shadow, tone: r.coveredBy ? "muted" : "warning" } as KitBadge] : []),
  ];
}

function FileRow({ r, onOpen }: { r: SpaceRow; onOpen: () => void }) {
  const e = r.entry;
  const sub = e ? `${sizeText(e.size)} · ${e.by.name} · ${shortTime(e.at)}` : "生效的是近层那份, 点开看这层的原文";
  return <KitRow size="sm" lines={1} title={r.path} sub={sub} media={KIND_ICON[r.kind]} icon badges={badgesOf(r)} dim={!!r.coveredBy} onOpen={onOpen} attrs={{ "data-space-file": r.path, "data-space-level": r.level }} />;
}

/** 规章组: context/SKILL.md 进已有的共享上下文子页 (预览, 变更, 回执, 导出 skill, 编辑都在那里)。 */
function ContextRow({ channel, row }: { channel: string; row?: SpaceRow }) {
  const { view } = useContextView(channel);
  return <ContextDirRow href={infoHref(channel, "context")} view={view} title={FILE_CONTEXT_PATH} badges={row ? badgesOf(row) : undefined} />;
}

function skillGroups(rows: SpaceRow[], open: (r: SpaceRow) => void): KitTreeGroup[] {
  const names = [...new Set(rows.map((r) => r.path.split("/")[1]!))];
  return names.map((name) => {
    const list = rows.filter((r) => r.path.split("/")[1] === name);
    return {
      id: `skill:${name}`,
      open: true,
      title: `${name}/`,
      summary: [{ label: "文件", value: list.length }],
      rows: <Rows rows={list} open={open} />,
    };
  });
}

const Rows = ({ rows, open }: { rows: SpaceRow[]; open: (r: SpaceRow) => void }) => (
  <KitRowGroup inset={false} empty={false}>
    {rows.map((r) => (
      <FileRow key={`${r.level}:${r.path}`} r={r} onOpen={() => open(r)} />
    ))}
  </KitRowGroup>
);

function Tree({ channel, rows, tab, context, open }: { channel: string; rows: SpaceRow[]; tab: SpaceTab; context: boolean; open: (r: SpaceRow) => void }) {
  const groups = groupRows(rows);
  const ctx = rows.find((r) => isContextRow(r.path));
  // 合成里规章组常在 (还没有规章也能点进去写第一版); 分层只在这层有它时出
  const showCtx = context && (tab === "all" || !!ctx);
  const tree: KitTreeGroup[] = groups
    .filter((g) => g.kind !== "context")
    .map((g) => ({
      id: g.kind,
      title: g.label,
      summary: [{ label: "共", value: g.rows.length }],
      ...(g.kind === "skill" ? { children: skillGroups(g.rows, open) } : { rows: <Rows rows={g.rows} open={open} /> }),
    }));
  if (showCtx)
    tree.push({
      id: "context",
      title: "规章",
      rows: (
        <KitRowGroup inset={false} empty={false}>
          <ContextRow channel={channel} row={ctx} />
        </KitRowGroup>
      ),
    });
  if (!tree.length) return <KitQuiet icon={<FilePlus2 />}>{LEVEL_EMPTY[tab]}</KitQuiet>;
  return <KitTree key={tab} groups={tree} />;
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
  const open = (r: SpaceRow) => url.set({ open: { level: r.level, path: r.path }, mode: null }, true);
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
        <Button size="sm" variant="outline" disabled={!writable.length} title={writable.length ? undefined : "你不能写本群所在的任何一层"} onClick={() => url.set({ mode: "new", open: null }, true)} data-space-new="1">
          <FilePlus2 /> 新建
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">{tab === "all" ? "同一路径近层盖住远层: 工作区 > 本群 > 域 > 项目" : inLevel ? `只看${SPACE_TAB_LABEL[tab]}层; 灰的是被近层盖住的` : ""}</p>
      {inLevel ? <Tree channel={channel} rows={rows} tab={tab} context={context} open={open} /> : <KitQuiet icon={<FilePlus2 />}>{LEVEL_NONE[tab as Exclude<SpaceTab, "all">]}</KitQuiet>}
      <AgentNote channel={channel} />
      {url.open && url.mode !== "new" && <FileSheet channel={channel} tree={tree} at={url.open} mode={url.mode} writable={writable} onMode={(m) => url.set({ mode: m })} onClose={() => url.set({ open: null, mode: null })} onTree={onTree} />}
      {url.mode === "new" && <NewFileSheet channel={channel} tree={tree} writable={writable} tab={tab} onClose={() => url.set({ mode: null })} onDone={(t, at) => (onTree(t), url.set({ open: at, mode: null }))} />}
    </div>
  );
}
