import type { FsEntry } from "@hx-aioa/protocol";
import { Alert, AlertDescription } from "@hx/ui/ui/alert";
import { Button } from "@hx/ui/ui/button";
import { ConfirmDialog } from "@hx/ui/ui/confirm-dialog";
import { Input } from "@hx/ui/ui/input";
import { Tree, type TreeNode } from "@hx/ui/ui/tree";
import { ArrowUp, Crosshair, FolderOpen, FolderPlus, House, RefreshCw, Unplug, Upload } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type DragEvent } from "react";
import { toast } from "sonner";
import { baseName, joinPath, parentOf } from "../../term/fs";
import { iconFor, useIconMap } from "../../term/icons";
import type { Tab } from "../../term/tabs";
import { readTree, saveTree } from "../../term/tree-state";
import { transfers } from "../../term/transfers";
import { pickedFromDrop, pickedFromInput, topNames, uploadPicked, type Picked } from "../../term/upload";
import { KitQuiet } from "../kit";
import { useSession } from "./hooks";
import { fileNameError, FileMenu, type FileAction } from "./FileMenu";
import { KitInlineEdit } from "../kit";
import { TipButton } from "./TipButton";

type Node = { path: string; e: FsEntry };
const PATH_ATTR = "data-path";
const ROW = "[role=treeitem]";

// 文件侧边栏 (像 VS Code 资源管理器): 默认 shell 当前目录, 懒加载展开, 拖进来上传, 右键下载 / 新建 / 改名 / 删除
export function FileTree({ tab, onCd }: { tab: Tab; onCd: (dir: string) => void }) {
  const s = useSession(tab.session);
  const icons = useIconMap();
  const [root, setRoot] = useState("");
  const [renaming, setRenaming] = useState<string | null>(null);
  const [home, setHome] = useState("");
  const [kids, setKids] = useState<Map<string, FsEntry[]>>(new Map());
  const [expanded, setExpanded] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [draft, setDraft] = useState("");
  const [dropAt, setDropAt] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; node: Node | null } | null>(null);
  const [ask, setAsk] = useState<{ dir: string; picked: Picked; names: string[] } | null>(null);
  const fileIn = useRef<HTMLInputElement>(null);
  const dirIn = useRef<HTMLInputElement>(null);

  const load = useCallback(
    async (path?: string) => {
      const l = await tab.fs.list(path);
      setKids((m) => new Map(m).set(l.path, l.entries));
      if (l.more) toast.info(`${baseName(l.path) || l.path} 下文件太多, 只列出前 5000 个`);
      return l;
    },
    [tab.fs],
  );

  const go = useCallback(
    async (path?: string) => {
      setBusy(true);
      setErr("");
      try {
        const l = await load(path);
        setRoot(l.path);
        setDraft(l.path);
        setHome(l.home);
        setExpanded([]);
      } catch (e) {
        setErr((e as Error).message);
      } finally {
        setBusy(false);
      }
    },
    [load],
  );

  // 接上后第一次: 刷新前看过的目录 (连同展开的子目录), 没有就打开 shell 当前目录
  useEffect(() => {
    if (!s.live || root) return;
    const saved = readTree(tab.id);
    if (!saved) return void go();
    void go(saved.root).then(async () => {
      const ok = await Promise.all(
        saved.expanded.map((p) =>
          load(p).then(
            () => p,
            () => null,
          ),
        ),
      );
      setExpanded(ok.filter((p): p is string => p !== null));
    });
  }, [s.live, root, go, load, tab.id]);

  useEffect(() => {
    if (root) saveTree(tab.id, { root, expanded });
  }, [tab.id, root, expanded]);

  const refresh = async () => {
    setBusy(true);
    try {
      await Promise.all([root, ...expanded].map((p) => load(p).catch(() => undefined)));
    } finally {
      setBusy(false);
    }
  };

  const toNodes = (dir: string): TreeNode<Node>[] =>
    (kids.get(dir) ?? []).map((e) => {
      const path = joinPath(dir, e.n);
      const loadedKids = kids.has(path);
      return {
        id: path,
        textValue: e.n,
        label: (
          <span {...{ [PATH_ATTR]: path }} className={`flex min-w-0 truncate ${e.l ? "italic" : ""}`}>
            <KitInlineEdit open="none" label="新名字" value={e.n} editing={renaming === path} onEditingChange={(on) => setRenaming(on ? path : null)} validate={fileNameError} onSave={(v) => tab.fs.rename(path, joinPath(dir, v)).then(() => load(dir))} className="font-mono" />
          </span>
        ),
        icon: icons ? <img alt="" src={iconFor(icons, e.n, !!e.d)} className="size-4 shrink-0" /> : <span className="size-4" />,
        iconExpanded: icons && e.d ? <img alt="" src={iconFor(icons, e.n, true, true)} className="size-4 shrink-0" /> : undefined,
        hasChildren: !!e.d,
        children: e.d && loadedKids ? toNodes(path) : undefined,
        data: { path, e },
      };
    });

  // 拖放目标: 落在目录行上就是那个目录, 落在文件行上是它所在目录, 落在空白处是根
  const targetOf = (t: EventTarget | null): string => {
    const row = (t as HTMLElement | null)?.closest?.(ROW);
    const p = row?.querySelector(`[${PATH_ATTR}]`)?.getAttribute(PATH_ATTR);
    if (!p) return root;
    const parent = parentOf(p);
    const isDir = (kids.get(parent) ?? []).find((e) => e.n === baseName(p))?.d;
    return isDir ? p : parent;
  };

  const startUpload = async (dir: string, picked: Picked, force = false) => {
    const names = topNames(picked);
    const clash = names.filter((n) => (kids.get(dir) ?? []).some((e) => e.n === n));
    if (clash.length && !force) return setAsk({ dir, picked, names: clash });
    try {
      await uploadPicked(tab.fs, dir, picked);
      void load(dir);
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  const onDrop = async (e: DragEvent) => {
    e.preventDefault();
    const dir = targetOf(e.target);
    setDropAt(null);
    if (!e.dataTransfer.types.includes("Files")) return;
    await startUpload(dir, await pickedFromDrop(e.dataTransfer));
  };

  const act = async (a: FileAction, n: Node | null) => {
    const dir = n ? (n.e.d ? n.path : parentOf(n.path)) : root;
    try {
      if (a.kind === "mkdir") await tab.fs.mkdir(joinPath(dir, a.name)).then(() => load(dir));
      else if (a.kind === "rm" && n) await tab.fs.rm(n.path).then(() => load(parentOf(n.path)));
      else if (a.kind === "cd") onCd(dir);
      else if (a.kind === "open" && n?.e.d) await go(n.path);
      else if (a.kind === "copy" && n) await navigator.clipboard.writeText(n.path).then(() => toast.success("已复制路径"));
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  const nodes = toNodes(root);
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-0.5 px-2 pt-2">
        <span className="mr-auto min-w-0 truncate text-xs font-medium tracking-wide whitespace-nowrap text-muted-foreground">资源管理器</span>
        <TipButton variant="ghost" tip="上一级" disabled={!root} onClick={() => void go(parentOf(root))}>
          <ArrowUp />
        </TipButton>
        <TipButton variant="ghost" tip="主目录" disabled={!s.live} onClick={() => void go("~")}>
          <House />
        </TipButton>
        <TipButton variant="ghost" tip="跳到 shell 当前目录" disabled={!s.live} onClick={() => void go()}>
          <Crosshair />
        </TipButton>
        <TipButton variant="ghost" tip="新建文件夹" disabled={!root} onClick={() => setMenu({ x: -1, y: -1, node: null })}>
          <FolderPlus />
        </TipButton>
        <TipButton variant="ghost" tip="上传文件 (按住 Shift 选文件夹)" disabled={!root} onClick={(e) => (e.shiftKey ? dirIn : fileIn).current?.click()}>
          <Upload />
        </TipButton>
        <TipButton variant="ghost" tip="刷新" disabled={!root || busy} onClick={() => void refresh()}>
          <RefreshCw className={busy ? "animate-spin" : ""} />
        </TipButton>
      </div>
      <form
        className="px-2 py-1.5"
        onSubmit={(e) => {
          e.preventDefault();
          if (draft.trim()) void go(draft.trim());
        }}
      >
        <Input value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="跳到路径, 回车" aria-label="路径" className="h-7 font-mono text-xs" />
      </form>
      <div
        className={`relative min-h-0 flex-1 overflow-auto px-1 pb-2 ${dropAt === root ? "bg-accent/40 outline-1 -outline-offset-2 outline-ring outline-dashed" : ""}`}
        onDragOver={(e) => {
          if (!e.dataTransfer.types.includes("Files") || !root) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = "copy";
          const t = targetOf(e.target);
          if (t !== dropAt) setDropAt(t);
        }}
        onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as globalThis.Node | null) && setDropAt(null)}
        onDrop={(e) => void onDrop(e)}
        onContextMenu={(e) => {
          e.preventDefault();
          const p = (e.target as HTMLElement).closest(ROW)?.querySelector(`[${PATH_ATTR}]`)?.getAttribute(PATH_ATTR);
          const parent = p ? parentOf(p) : "";
          const ent = p ? (kids.get(parent) ?? []).find((x) => x.n === baseName(p)) : undefined;
          setMenu({ x: e.clientX, y: e.clientY, node: p && ent ? { path: p, e: ent } : null });
        }}
      >
        {err ? (
          <Alert variant="destructive" className="m-2 w-auto">
            <AlertDescription>{err}</AlertDescription>
          </Alert>
        ) : !s.live && !root ? (
          <KitQuiet icon={<Unplug />}>等终端连上后显示文件</KitQuiet>
        ) : (
          <Tree<Node>
            aria-label="文件"
            size="sm"
            nodes={nodes}
            loading={busy && !nodes.length}
            empty={<KitQuiet icon={<FolderOpen />}>空目录 (可以把文件拖到这里上传)</KitQuiet>}
            expanded={expanded}
            onExpandedChange={(ids) => setExpanded(ids)}
            loadChildren={async (n) => {
              await load(n.id).catch((e: Error) => toast.error(e.message));
            }}
            onAction={(n) => n.data && !n.data.e.d && tabDownload(tab, n.data.path, n.data.e.n)}
            renderLabel={(n) => <span className={`flex min-w-0 items-center ${dropAt === n.id ? "rounded bg-accent/60" : ""}`}>{n.label}</span>}
          />
        )}
      </div>
      <input ref={fileIn} type="file" multiple hidden onChange={(e) => e.target.files && void startUpload(root, pickedFromInput(e.target.files)).finally(() => (e.target.value = ""))} />
      <input
        ref={dirIn}
        type="file"
        hidden
        {...{ webkitdirectory: "" }}
        onChange={(e) => e.target.files && void startUpload(root, pickedFromInput(e.target.files)).finally(() => (e.target.value = ""))}
      />
      <FileMenu at={menu} tab={tab} onClose={() => setMenu(null)} onAct={(a, n) => void act(a, n)} onRename={(n) => setRenaming(n.path)} />
      <OverwriteAsk ask={ask} onClose={() => setAsk(null)} onYes={(a) => void startUpload(a.dir, a.picked, true)} />
    </div>
  );
}

export const tabDownload = (tab: Tab, path: string, name: string, tar = false) => transfers.download(tab.fs, path, name, tar);

function OverwriteAsk({ ask, onClose, onYes }: { ask: { dir: string; picked: Picked; names: string[] } | null; onClose: () => void; onYes: (a: NonNullable<typeof ask>) => void }) {
  return (
    <ConfirmDialog
      open={!!ask}
      onOpenChange={(v) => !v && onClose()}
      title="覆盖同名文件?"
      description={ask ? `目标目录里已有: ${ask.names.slice(0, 5).join(", ")}${ask.names.length > 5 ? ` 等 ${ask.names.length} 个` : ""}。上传会覆盖它们。` : ""}
      confirmLabel="覆盖"
      tone="destructive"
      onConfirm={() => {
        if (ask) onYes(ask);
        onClose();
      }}
    />
  );
}
