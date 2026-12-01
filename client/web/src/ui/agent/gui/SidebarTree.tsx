import { ConfirmDialog } from "@hx/ui/ui/confirm-dialog";
import { SidebarGroup, SidebarGroupContent, SidebarGroupLabel } from "@hx/ui/ui/sidebar";
import { AlarmClock, AlarmClockOff, Archive, ArchiveRestore, Copy, Ellipsis, Folder, FolderGit2, FolderInput, FolderOpen, FolderPlus, GitBranch, Hash, Link2, MailCheck, MailOpen, MessageSquarePlus, PenLine, Pencil, Pin, PinOff, Plus, Power, RotateCw, Sparkles, Trash2 } from "lucide-react";
import { useEffect, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import { toast } from "sonner";
import { TXT_NEW_FOLDER, TXT_NO_TITLE } from "../../../agentgui/constants";
import { loadFirstPrompt, titleFromPrompt } from "../../../agentgui/find";
import { useConn } from "../../../agentgui/hooks";
import { agDrafts, agPrefs, key, useAgPrefs } from "../../../agentgui/prefs";
import { agTree, newSessionIn, useAgTree } from "../../../agentgui/tree";
import { addFolder, buildTree, dropTarget, indexNodes, moveNode, nudge, pruneSessions, removeFolder, renameNode, sessionNode, togglePinNode, within, type DropPos, type GuiNode } from "../../../agentgui/tree-model";
import type { SessionInfo } from "../../../agentgui/types";
import { AddDel } from "./Diff";
import { STORAGE_NEW_CWD } from "./NewSession";
import { ClientIcon } from "./ClientIcon";
import { ago, guiLink, sessionLink, StateDot } from "./parts";
import { SessionTree } from "./SessionTree";
import { TreeMenu, type MenuAt, type MenuItem } from "./TreeMenu";
import { deleteParam, DeleteNote, WorktreeBadge, WT_DELETE } from "./WorktreeParts";
import { SessionHover } from "./SessionHover";
import { snoozeChoices, untilText } from "../../../agentgui/snooze";

const SNOOZE = "snooze:";
const SNOOZE_TICK_MS = 60_000;

export type Row = Pick<SessionInfo, "id" | "title" | "agent" | "state" | "updated" | "pending"> & Partial<SessionInfo>;
const MOVE = "move:";
const ROOT_LABEL = "顶层";
const HOVER_BTN = "hidden size-5 place-items-center rounded text-muted-foreground hover:bg-accent hover:text-foreground group-hover/tree-item:grid group-focus-within/tree-item:grid pointer-coarse:grid";
const HOVER_HIDE = "group-hover/tree-item:hidden group-focus-within/tree-item:hidden";
const title = (r: Row): string => r.title || TXT_NO_TITLE;
const flat = (list: Row[]): GuiNode[] => list.map((r) => ({ id: sessionNode(r.id), kind: "session", name: title(r), row: r, cwd: r.cwd, parent: null, pinned: false, children: [], count: 1, latest: r.updated, created: r.created ?? r.updated }));
const copy = (text: string, what: string) => void navigator.clipboard.writeText(text).then(() => toast.success(`已复制${what}`));
const isUnread = (host: string, r: Row, active: boolean) => !active && agPrefs.unread(key(host, r.id), r.updated) && (r.state === "idle" || r.state === "error");

function Meta({ row }: { row: Row }) {
  if (row.state === "waiting" || row.pending > 0) return <span className="text-warning">等你</span>;
  if (row.switching) return <span className="text-info">正在换 Agent</span>;
  if (row.state === "running" || row.state === "starting") return <span className="text-info">运行中</span>;
  if (row.adds || row.dels) return <AddDel add={row.adds ?? 0} del={row.dels ?? 0} />;
  return <span>{ago(row.updated)}前</span>;
}

// 左栏会话区 (照 t3code Sidebar: 需要你 / 置顶 / 项目文件夹, 右键与长按同一个菜单): 文件夹树多端同步, 置顶 / 归档 / 已读留在本机
export function SidebarTree({ host, sid, rows, direct, q, waiting }: { host: string; sid?: string; rows: Row[]; direct: boolean; q: string; waiting: Set<string> }) {
  const c = useConn(host);
  const prefs = useAgPrefs();
  const tree = useAgTree(host);
  const [menu, setMenu] = useState<(MenuAt & { n: GuiNode | null; inTree: boolean }) | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<GuiNode | null>(null);
  const [wtDel, setWtDel] = useState(WT_DELETE);
  // 每次打开删除框都回到默认 (删 worktree, 不丢改动)
  useEffect(() => {
    if (deleting) setWtDel(WT_DELETE);
  }, [deleting]);
  const k = (r: Row) => key(host, r.id);
  const pinnedRow = (r: Row) => prefs.pinned.includes(k(r));
  const ql = q.toLowerCase();
  // 到点的暂停会话回来 (标未读); 每分钟看一次
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), SNOOZE_TICK_MS);
    return () => clearInterval(t);
  }, []);
  useEffect(() => agPrefs.wake(now), [now]);
  const visible = rows.filter((r) => (q ? `${r.title} ${r.agent} ${r.cwd ?? ""}`.toLowerCase().includes(ql) : prefs.showSettled || !agPrefs.hidden(k(r), r, now)));
  const need = q ? [] : visible.filter((r) => r.state === "waiting" || r.pending > 0 || waiting.has(r.id));
  const pinned = q ? [] : visible.filter(pinnedRow);
  const roots = q ? [] : buildTree(visible.filter((r) => !pinnedRow(r)), tree, title, prefs.sort, (r) => r.parent?.sid);
  const idx = indexNodes(roots);
  const fold = (id: string) => `${host}|${id}`;
  const expanded = [...idx.values()].filter((n) => (n.kind !== "session" || n.children.length > 0) && !prefs.folded.includes(fold(n.id))).map((n) => n.id);
  const set = (t: typeof tree) => agTree.set(host, t);

  // 拿到完整会话列表时清掉已删会话的位置, 免得设置越存越大
  const live = c.state === "ready" ? c.sessions.map((s) => s.id).join() : "";
  useEffect(() => {
    if (!live) return;
    const t = agTree.get(host);
    const p = pruneSessions(t, new Set(live.split(",")));
    if (p !== t) agTree.set(host, p);
  }, [host, live]);

  const cwdOf = (n: GuiNode | null): string | undefined => {
    for (let p: GuiNode | null | undefined = n; p; p = p.parent ? idx.get(p.parent) : null) if (p.cwd) return p.cwd;
    return undefined;
  };
  const openNew = (n: GuiNode | null) => {
    const cwd = cwdOf(n);
    if (cwd) localStorage.setItem(STORAGE_NEW_CWD, cwd);
    newSessionIn(host, n && n.kind !== "session" ? n.id : (n?.parent ?? null));
    location.hash = guiLink();
  };
  const newFolder = (parent: string | null) => {
    const r = addFolder(tree, idx, parent, TXT_NEW_FOLDER);
    set(r.tree);
    if (parent) agPrefs.setFold(fold(parent), false);
    return () => setRenaming(r.id);
  };
  const rename = (n: GuiNode, name: string | null) => {
    setRenaming(null);
    if (name === null) return;
    if (n.kind !== "session") return set(renameNode(tree, n.id, name));
    const row = n.row as Row;
    void c.c
      .hx("session/rename", { sid: row.id, title: name })
      .then(() => c.c.putSession({ ...(row as SessionInfo), title: name }))
      .catch((e: Error) => toast.error(`改名失败: ${e.message}`));
  };
  // 重新生成标题 (t3code 按第一条消息起标题): 就地取第一条用户消息压成标题, 不另调模型
  const retitle = (n: GuiNode) => {
    const row = n.row as Row;
    void loadFirstPrompt(c.c, row.id)
      .then((p) => {
        const t = titleFromPrompt(p);
        if (!t) return void toast.info("这个会话还没有用户消息, 没法生成标题");
        if (t === row.title) return void toast.info("标题没变");
        return c.c
          .hx("session/rename", { sid: row.id, title: t })
          .then(() => c.c.putSession({ ...(row as SessionInfo), title: t }))
          .then(() => toast.success(`标题改为 "${t}"`));
      })
      .catch((e: Error) => toast.error(`生成标题失败: ${e.message}`));
  };
  const act = (m: string, p: object) => void c.c.hx(m, p).catch((e: Error) => toast.error(e.message));
  const sessionsIn = (n: GuiNode): Row[] => (n.kind === "session" ? [n.row as Row] : n.children.flatMap(sessionsIn));
  const canRename = (n: GuiNode) => n.kind !== "session" || direct;
  const canDelete = (n: GuiNode) => n.kind === "folder" || (n.kind === "session" && direct);

  // "移动到": 菜单里也能挪 (键盘, 手机都能用); 不能放的置灰
  const moveItems = (n: GuiNode): MenuItem[] => {
    const branches = [...idx.values()].filter((b) => b.kind !== "session");
    const path = (b: GuiNode): string => (b.parent && idx.get(b.parent) ? `${path(idx.get(b.parent)!)} / ${b.name}` : b.name);
    const cur = idx.get(n.id)?.parent ?? null;
    return [
      { id: MOVE, label: ROOT_LABEL, disabled: cur === null && idx.has(n.id) },
      ...branches.map((b) => ({ id: MOVE + b.id, label: path(b), icon: b.kind === "project" ? <FolderGit2 /> : <Folder />, disabled: b.id === cur || b.id === n.id || (n.kind !== "session" && within(idx, b.id, n.id)) })),
    ];
  };

  const sessionMenu = (n: GuiNode): MenuItem[] => {
    const r = n.row as Row;
    const rk = k(r);
    const unread = isUnread(host, r, r.id === sid);
    const busy = r.state === "running" || r.state === "starting";
    return [
      ...(r.cwd ? [{ id: "new-here", label: r.branch ? `在 ${r.branch} 开新会话` : "在同一目录开新会话", icon: <MessageSquarePlus /> }] : []),
      prefs.pinned.includes(rk) ? { id: "unpin", label: "取消置顶", icon: <PinOff /> } : { id: "pin", label: "置顶会话", icon: <Pin /> },
      prefs.settled.includes(rk) ? { id: "unsettle", label: "取消归档", icon: <ArchiveRestore /> } : { id: "settle", label: "归档会话", icon: <Archive /> },
      prefs.snoozed?.[rk] ? { id: "unsnooze", label: `取消暂停 (到 ${untilText(prefs.snoozed[rk]!)})`, icon: <AlarmClockOff /> } : { id: "snooze", label: "暂停到…", icon: <AlarmClock />, children: snoozeChoices().map((x) => ({ id: SNOOZE + x.until, label: x.label })) },
      { id: "rename", label: "重命名", icon: <Pencil />, shortcut: "F2", disabled: !direct, sep: true },
      { id: "retitle", label: "重新生成标题", icon: <Sparkles />, disabled: !direct },
      unread ? { id: "mark-read", label: "标为已读", icon: <MailCheck /> } : { id: "mark-unread", label: "标为未读", icon: <MailOpen />, disabled: busy },
      { id: "move", label: "移动到", icon: <FolderInput />, children: moveItems(n) },
      {
        id: "copy",
        label: "复制",
        icon: <Copy />,
        sep: true,
        children: [
          { id: "copy-path", label: "路径", icon: <Folder />, disabled: !r.cwd },
          ...(r.branch ? [{ id: "copy-branch", label: "分支", icon: <GitBranch /> }] : []),
          { id: "copy-link", label: "会话链接", icon: <Link2 /> },
          { id: "copy-id", label: "会话 ID", icon: <Hash /> },
        ],
      },
      { id: "resume", label: "恢复 (重新载入)", icon: <RotateCw />, disabled: !direct },
      { id: "close", label: "结束 (留档)", icon: <Power />, disabled: !direct || !busy, sep: true },
      { id: "delete", label: "删除", icon: <Trash2 />, shortcut: "Del", destructive: true, disabled: !direct },
    ];
  };
  const folderMenu = (n: GuiNode): MenuItem[] => {
    const unread = sessionsIn(n).some((r) => isUnread(host, r, r.id === sid));
    return [
      { id: "new-here", label: "在这里新建会话", icon: <MessageSquarePlus /> },
      { id: "new-folder", label: "新建子文件夹", icon: <FolderPlus /> },
      { id: "rename", label: n.kind === "project" ? "重命名 (只改显示名)" : "重命名", icon: <Pencil />, shortcut: "F2", sep: true },
      n.pinned ? { id: "unpin", label: "取消置顶", icon: <PinOff /> } : { id: "pin", label: "置顶", icon: <Pin /> },
      { id: "move", label: "移动到", icon: <FolderInput />, children: moveItems(n) },
      ...(unread ? [{ id: "mark-read", label: "全部标为已读", icon: <MailCheck /> }] : []),
      ...(n.cwd ? [{ id: "copy-path", label: "复制路径", icon: <Copy /> }] : []),
      ...(n.kind === "folder" ? [{ id: "delete", label: "删除文件夹", icon: <Trash2 />, shortcut: "Del", destructive: true, sep: true }] : []),
    ];
  };
  const rootMenu: MenuItem[] = [
    { id: "new-here", label: "新会话", icon: <MessageSquarePlus /> },
    { id: "new-folder", label: "新建文件夹", icon: <FolderPlus /> },
  ];
  const items = !menu ? [] : !menu.n ? rootMenu : menu.n.kind === "session" ? sessionMenu(menu.n) : folderMenu(menu.n);

  const pick = (id: string, n: GuiNode | null): void | (() => void) => {
    if (id.startsWith(SNOOZE) && n?.row) return void agPrefs.snooze(k(n.row as Row), Number(id.slice(SNOOZE.length)));
    if (id === "unsnooze" && n?.row) return void agPrefs.unsnooze(k(n.row as Row));
    if (id.startsWith(MOVE) && n) {
      const to = id.slice(MOVE.length) || null;
      if (to) agPrefs.setFold(fold(to), false);
      set(moveNode(tree, idx, n.id, to, null));
      return;
    }
    if (!n) return id === "new-folder" ? newFolder(null) : void openNew(null);
    const r = n.row as Row | undefined;
    switch (id) {
      case "new-here":
        return void (openNew(n));
      case "new-folder":
        return newFolder(n.id);
      case "rename":
        return () => setRenaming(n.id);
      case "retitle":
        return void retitle(n);
      case "pin":
      case "unpin":
        return void (r ? agPrefs.togglePin(k(r)) : set(togglePinNode(tree, n.id)));
      case "settle":
      case "unsettle":
        return void (r && agPrefs.toggleSettle(k(r)));
      case "mark-read":
        return void (sessionsIn(n).forEach((x) => agPrefs.markSeen(k(x), x.updated)));
      case "mark-unread":
        return void (r && agPrefs.markUnread(k(r)));
      case "copy-path":
        return void (n.cwd && copy(n.cwd, "路径"));
      case "copy-branch":
        return void (r?.branch && copy(r.branch, "分支"));
      case "copy-link":
        return void (r && copy(location.origin + location.pathname + sessionLink(host, r.id), "会话链接"));
      case "copy-id":
        return void (r && copy(r.id, "会话 ID"));
      case "resume":
        return void (r && act("session/resume", { sid: r.id }));
      case "close":
        return void (r && act("session/close", { sid: r.id }));
      case "delete":
        return void (setDeleting(n));
    }
  };

  const onMenu = (inTree: boolean) => (n: GuiNode | null, x: number, y: number, back: HTMLElement | null) => {
    if (renaming) return;
    setMenu(null);
    requestAnimationFrame(() => setMenu({ x, y, node: n?.id ?? null, back, n, inTree }));
  };
  const onKey = (inTree: boolean) => (n: GuiNode, e: KeyboardEvent) => {
    if (e.key === "F2" && canRename(n)) return e.preventDefault(), setRenaming(n.id);
    if (e.key === "Delete" && canDelete(n)) return e.preventDefault(), setDeleting(n);
    if (inTree && e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown") && idx.has(n.id)) {
      e.preventDefault();
      set(nudge(tree, idx, n.id, e.key === "ArrowUp" ? -1 : 1));
    }
  };
  const onDrop = (drag: string, target: string | null, pos: DropPos) => {
    const d = dropTarget(idx, drag, target, pos);
    if (!d) return;
    if (d.parent) agPrefs.setFold(fold(d.parent), false);
    set(moveNode(tree, idx, drag, d.parent, d.before));
  };
  const btn = (label: string, icon: ReactNode, onClick: (e: MouseEvent<HTMLButtonElement>) => void) => (
    <button
      type="button"
      tabIndex={-1}
      aria-label={label}
      title={label}
      className={HOVER_BTN}
      onClick={(e) => {
        e.stopPropagation();
        onClick(e);
      }}
    >
      {icon}
    </button>
  );

  const row = (inTree: boolean) => (n: GuiNode) => {
    if (n.kind !== "session") {
      return {
        label: (
          <>
            <span className="min-w-0 flex-1 truncate font-medium" title={n.cwd}>
              {n.name}
            </span>
            {n.pinned && <Pin className="size-3 shrink-0 text-muted-foreground" aria-label="已置顶" />}
          </>
        ),
        icon: n.kind === "project" ? <FolderGit2 /> : <Folder />,
        iconOpen: n.kind === "project" ? <FolderGit2 /> : <FolderOpen />,
        trailing: (
          <span className="flex items-center gap-0.5">
            <span className={HOVER_HIDE}>{n.count || ""}</span>
            {btn(`在 ${n.name} 新建会话`, <Plus className="size-3.5" />, () => openNew(n))}
          </span>
        ),
      };
    }
    const r = n.row as Row;
    const rk = k(r);
    const unread = isUnread(host, r, r.id === sid);
    const why = agPrefs.hidden(rk, r, now);
    const settled = why !== "";
    return {
      label: (
        <>
          <StateDot state={r.state} className="mx-0.5" />
          <ClientIcon of={r} className="size-3.5 opacity-70" />
          <SessionHover row={r}>
            <span className={`min-w-0 truncate ${unread ? "font-semibold text-foreground" : settled ? "text-muted-foreground" : ""}`}>{n.name}</span>
          </SessionHover>
          {unread && <span role="img" aria-label="有新结果" className="size-1.5 shrink-0 rounded-full bg-info" />}
          {agDrafts.has(rk) && <PenLine className="size-3 shrink-0 text-muted-foreground" aria-label="有草稿" />}
          {why === "snoozed" && <AlarmClock className="size-3 shrink-0 text-muted-foreground" aria-label={`暂停到 ${untilText(prefs.snoozed![rk]!)}`} />}
          <WorktreeBadge wt={r.worktree} />
        </>
      ),
      trailing: (
        <span className="flex items-center gap-0.5">
          <span className={HOVER_HIDE}>
            <Meta row={r} />
          </span>
          {btn("会话菜单", <Ellipsis className="size-3.5" />, (e) => {
            const b = e.currentTarget.getBoundingClientRect();
            onMenu(inTree)(n, b.left, b.bottom, e.currentTarget.closest("[role=treeitem]"));
          })}
        </span>
      ),
    };
  };

  const common = (inTree: boolean) => ({
    active: sid ? sessionNode(sid) : undefined,
    renaming,
    row: row(inTree),
    onOpen: (n: GuiNode) => n.row && (location.hash = sessionLink(host, n.row.id)),
    onMenu: onMenu(inTree),
    onKey: onKey(inTree),
    onRename: rename,
  });
  const section = (label: string, list: Row[], extra?: ReactNode) =>
    list.length > 0 && (
      <SidebarGroup className="py-1">
        <SidebarGroupLabel className="gap-1.5">
          <span className="flex-1">{label}</span>
          {extra ?? <span className="tabular-nums">{list.length}</span>}
        </SidebarGroupLabel>
        <SidebarGroupContent>
          <SessionTree label={label} roots={flat(list)} expanded={[]} onExpanded={() => undefined} {...common(false)} />
        </SidebarGroupContent>
      </SidebarGroup>
    );

  return (
    <>
      {section("需要你", need, <span className="tabular-nums text-destructive">{need.length}</span>)}
      {section("置顶", pinned, <Pin className="size-3.5" />)}
      {q ? (
        section("搜索结果", visible)
      ) : (
        <SessionTree
          label="会话"
          className="min-h-24 flex-1 pb-4"
          roots={roots}
          expanded={expanded}
          onExpanded={(id, open) => agPrefs.setFold(fold(id), !open)}
          canDrop={(d, t, p) => dropTarget(idx, d, t, p) !== null}
          onDrop={onDrop}
          {...common(true)}
        />
      )}
      <TreeMenu at={menu} items={items} onPick={(id) => pick(id, menu?.n ?? null)} onClose={() => setMenu(null)} />
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(o) => !o && setDeleting(null)}
        title={deleting?.kind === "folder" ? "删除文件夹?" : "删除会话?"}
        description={deleting?.kind === "folder" ? `"${deleting.name}" 里的会话和子文件夹会移到上一层, 会话本身不删。` : <DeleteNote name={deleting?.name ?? ""} wt={(deleting?.row as Row | undefined)?.worktree} opt={wtDel} onOpt={setWtDel} />}
        confirmLabel="删除"
        tone="destructive"
        onConfirm={() => {
          const n = deleting;
          if (!n) return;
          if (n.kind === "folder") return set(removeFolder(tree, n.id));
          const r = n.row as Row;
          return c.c.hx("session/delete", { sid: r.id, ...deleteParam(r.worktree, wtDel) }).then(() => {
            c.c.dropSession(r.id);
            agPrefs.forget(k(r));
          });
        }}
      />
    </>
  );
}
