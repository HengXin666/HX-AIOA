import type { DriveNode, DriveStats } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { Progress } from "@hx/ui/ui/progress";
import { Skeleton } from "@hx/ui/ui/skeleton";
import {
  ArrowLeft,
  ChevronRight,
  FileText,
  Folder,
  FolderOpen,
  Home,
  Upload,
  X,
  ShieldCheck,
} from "lucide-react";
import { useEffect, useState, type DragEvent } from "react";
import { toast } from "sonner";
import * as drive from "../../core/drive";
import { sizeText } from "../MessageParts";
import {
  err,
  joinPath,
  NameDialog,
  PickDir,
  SendToChat,
  ShareDialog,
  SharesDialog,
  TrashDialog,
} from "./DriveDialogs";
import { DriveGrid } from "./DriveGrid";
import { DriveTable, type Sort } from "./DriveTable";
import { contextOf, DriveContext, type Ctx } from "./DriveContext";
import { download, NodeMenu, type Dialog } from "./DriveMenu";
import { Toolbar, type Cat, type View } from "./DriveToolbar";
import { Preview } from "./Preview";
import { DriveGrants } from "./DriveGrants";
import { useUser } from "../../app/hooks";

// 搜索结果多带一个网盘内路径
type Row = DriveNode & { path?: string };
type Up = {
  key: string;
  name: string;
  sent: number;
  total: number;
  ctl: AbortController;
  error?: string;
};

const VIEW_KEY = "aioa.drive.view";
const catOf = (n: DriveNode): Cat => {
  const m = n.mime ?? "";
  if (m.startsWith("image/")) return "image";
  if (m.startsWith("video/")) return "video";
  if (m.startsWith("audio/")) return "audio";
  if (/zip|tar|gzip|7z|rar|compressed/.test(m)) return "archive";
  return "doc";
};
const byName = (a: DriveNode, b: DriveNode) =>
  a.name.localeCompare(b.name, "zh");
const SORTS: Record<Sort, (a: DriveNode, b: DriveNode) => number> = {
  name: byName,
  size: (a, b) => b.size - a.size || byName(a, b),
  time: (a, b) => b.updatedAt - a.updatedAt,
};

// 网盘 (#154 #158 #155 #167, 版式对照 HX-CF-Drive 前端): 路径条, 标题与计数, 工具栏 (类型, 筛选, 搜索, 视图, 新建, 上传),
// 列表或网格, 勾选后批量下载 / 移动 / 删除; 可拖入或粘贴上传; 点文件弹窗预览 (预览过的下载走本机缓存)
export default function DriveView({
  path,
  onPath,
}: {
  path: string;
  onPath: (p: string) => void;
}) {
  const [items, setItems] = useState<DriveNode[] | null>(
    () => drive.cachedList(path)?.items ?? null,
  );
  const [stats, setStats] = useState<DriveStats | undefined>();
  const [sort, setSort] = useState<Sort>("name");
  const [q, setQ] = useState("");
  const [cat, setCat] = useState<Cat>("");
  const [found, setFound] = useState<Row[] | null>(null);
  const [ups, setUps] = useState<Up[]>([]);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [ctx, setCtx] = useState<Ctx>(null);
  const [preview, setPreview] = useState<DriveNode | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [drag, setDrag] = useState(false);
  // 自己的范围 (#188): 主人 null; 成员是主人授权的文件夹, 只读时不给上传改动
  const [scope, setScope] = useState<Awaited<ReturnType<typeof drive.driveScope>> | undefined>(undefined);
  const [grantsOpen, setGrantsOpen] = useState(false);
  const owner = useUser()?.role === "owner";
  const readOnly = scope?.mode === "read";
  useEffect(() => {
    drive.driveScope().then(setScope, () => setScope(undefined));
  }, []);
  const [view, setView] = useState<View>(() =>
    localStorage.getItem(VIEW_KEY) === "grid" ? "grid" : "list",
  );

  const load = (fresh = false) =>
    void drive.list(path, fresh).then(
      (l) => {
        setItems(l.items);
        if (l.stats !== undefined) setStats(l.stats ?? undefined);
        setError(null);
      },
      (e: Error) => setError(e.message),
    );
  useEffect(() => {
    setItems(drive.cachedList(path)?.items ?? null);
    setFound(null);
    setSel(new Set());
    load();
    return drive.driveChanged.on(() => load());
  }, [path]);

  const upload = (files: File[]) => {
    for (const f of files) {
      const key = `${Date.now()}-${f.name}`;
      const ctl = new AbortController();
      setUps((u) => [...u, { key, name: f.name, sent: 0, total: f.size, ctl }]);
      const set = (p: Partial<Up>) =>
        setUps((u) => u.map((x) => (x.key === key ? { ...x, ...p } : x)));
      drive
        .upload(path, f, (sent, total) => set({ sent, total }), ctl.signal)
        .then(() => setUps((u) => u.filter((x) => x.key !== key)))
        .catch((e: Error) => set({ error: e.message }));
    }
  };
  // 粘贴文件直接上传
  useEffect(() => {
    const on = (e: ClipboardEvent) => {
      const fs = Array.from(e.clipboardData?.files ?? []);
      if (fs.length) upload(fs);
    };
    window.addEventListener("paste", on);
    return () => window.removeEventListener("paste", on);
  }, [path]);
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDrag(false);
    upload(Array.from(e.dataTransfer.files));
  };

  const pickView = (v: View) => {
    setView(v);
    localStorage.setItem(VIEW_KEY, v);
  };
  const doSearch = () =>
    q.trim() ? void drive.search(q.trim()).then(setFound, err) : setFound(null);
  const open = (n: Row) =>
    n.kind === "dir" ? onPath(n.path ?? joinPath(path, n.name)) : setPreview(n);
  const toggle = (n: DriveNode) =>
    setSel((s) =>
      s.has(n.id)
        ? new Set([...s].filter((x) => x !== n.id))
        : new Set([...s, n.id]),
    );
  const segs = path.split("/").filter(Boolean);
  const base: Row[] =
    found ??
    [...(items ?? [])].sort(
      (a, b) =>
        Number(b.kind === "dir") - Number(a.kind === "dir") ||
        SORTS[sort](a, b),
    );
  const needle = found ? "" : q.trim().toLowerCase();
  const rows = base.filter(
    (n) =>
      (!cat || (n.kind === "file" && catOf(n) === cat)) &&
      (!needle || n.name.toLowerCase().includes(needle)),
  );
  const dirs = rows.filter((r) => r.kind === "dir").length;
  const picked = rows.filter((r) => sel.has(r.id));
  const clear = () => setSel(new Set());
  const removeMany = async () => {
    for (const n of picked) await drive.remove(n.id).catch(err);
    toast.success(`已把 ${picked.length} 项移到回收站`);
    clear();
  };
  const menu = (n: DriveNode) => (
    <NodeMenu n={n} setDialog={setDialog} onPreview={setPreview} />
  );

  return (
    <div className="flex h-full min-h-0 flex-col">
      <DriveContext
        ctx={ctx}
        onClose={() => setCtx(null)}
        picked={picked}
        path={path}
        setDialog={setDialog}
        onOpen={open}
        onPreview={setPreview}
        onUpload={upload}
        onRefresh={() => load(true)}
        onSelectAll={() => setSel(new Set(rows.map((r) => r.id)))}
        onClear={clear}
        onRemoveMany={() => void removeMany()}
      />
      <nav
        aria-label="路径"
        className="flex min-w-0 items-center gap-0.5 border-b border-border px-4 py-2 text-sm text-muted-foreground"
      >
        <button
          type="button"
          aria-label="全部文件"
          onClick={() => onPath("/")}
          className={`rounded-md p-1 hover:bg-muted ${segs.length ? "" : "text-brand"}`}
        >
          <Home className="size-4" />
        </button>
        {segs.map((s, i) => (
          <span key={i} className="flex min-w-0 items-center gap-0.5">
            <ChevronRight className="size-3.5 opacity-50" />
            <button
              type="button"
              onClick={() => onPath(`/${segs.slice(0, i + 1).join("/")}`)}
              className={`min-w-0 truncate rounded-md px-1.5 py-0.5 hover:bg-muted ${i === segs.length - 1 ? "text-foreground" : ""}`}
            >
              {s}
            </button>
          </span>
        ))}
      </nav>
      <div
        className="min-h-0 flex-1 overflow-y-auto"
        onDragOver={(e) => {
          e.preventDefault();
          setDrag(true);
        }}
        onDragLeave={() => setDrag(false)}
        onDrop={onDrop}
        onContextMenu={(e) => {
          e.preventDefault();
          setCtx(contextOf(e, rows));
        }}
      >
        <div
          className={`mx-auto flex w-full max-w-7xl flex-col gap-4 p-4 md:p-6 ${drag ? "rounded-xl ring-2 ring-brand ring-offset-4 ring-offset-background" : ""}`}
        >
          <header className="flex flex-wrap items-center gap-3">
            {segs.length > 0 && (
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label="上一级"
                onClick={() => onPath(`/${segs.slice(0, -1).join("/")}`)}
              >
                <ArrowLeft />
              </Button>
            )}
            <span className="grid size-10 place-items-center rounded-xl border border-border bg-card">
              <FolderOpen className="size-5 text-muted-foreground" />
            </span>
            <span className="min-w-0 flex-1">
              <h2 className="truncate text-xl font-semibold">
                {found ? "搜索结果" : (segs.at(-1) ?? "全部文件")}
              </h2>
              <span className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
                {found ? (
                  <button
                    type="button"
                    className="text-brand hover:underline"
                    onClick={() => (setFound(null), setQ(""))}
                  >
                    {found.length} 条结果, 返回目录
                  </button>
                ) : (
                  <>
                    <span className="flex items-center gap-1">
                      <Folder className="size-3.5" />
                      {dirs}
                    </span>
                    <span className="flex items-center gap-1">
                      <FileText className="size-3.5" />
                      {rows.length - dirs}
                    </span>
                    {scope ? (
                      <span className="flex items-center gap-1 text-brand">
                        <ShieldCheck className="size-3.5" />
                        主人授权的 {scope.path} · {scope.mode === "write" ? "可写" : "只读"}
                      </span>
                    ) : (
                      <span className="hidden items-center gap-1 sm:flex">
                        <Upload className="size-3.5" />
                        可拖入文件或粘贴上传
                      </span>
                    )}
                  </>
                )}
              </span>
            </span>
            {owner && (
              <Button size="sm" variant="outline" onClick={() => setGrantsOpen(true)} title="把网盘里的文件夹授权给成员">
                <ShieldCheck />
                授权
              </Button>
            )}
          </header>
          {grantsOpen && <DriveGrants here={path} onClose={() => setGrantsOpen(false)} />}
          <Toolbar
            picked={picked}
            cat={cat}
            setCat={setCat}
            q={q}
            setQ={setQ}
            onSearch={doSearch}
            view={view}
            pickView={pickView}
            setDialog={setDialog}
            onUpload={readOnly ? () => toast.error("只读授权, 不能上传") : upload}
            readOnly={readOnly}
            onRefresh={() => load(true)}
            onRemove={() => void removeMany()}
            onClear={clear}
          />
          {ups.length > 0 && (
            <div className="flex flex-col gap-1.5 rounded-xl border border-border bg-card p-3">
              {ups.map((u) => (
                <div key={u.key} className="flex items-center gap-2 text-xs">
                  <span className="w-48 truncate">{u.name}</span>
                  {u.error ? (
                    <span className="flex-1 text-destructive">{u.error}</span>
                  ) : (
                    <Progress
                      className="flex-1"
                      value={(u.sent / Math.max(1, u.total)) * 100}
                    />
                  )}
                  <span className="w-28 text-right text-muted-foreground tabular-nums">
                    {sizeText(u.sent)} / {sizeText(u.total)}
                  </span>
                  <Button
                    size="icon-xs"
                    variant="ghost"
                    aria-label="取消"
                    onClick={() => (
                      u.ctl.abort(),
                      setUps((x) => x.filter((y) => y.key !== u.key))
                    )}
                  >
                    <X />
                  </Button>
                </div>
              ))}
            </div>
          )}
          {error && <p className="text-sm text-destructive">{error}</p>}
          {!items && !error && <Skeleton className="h-64 w-full rounded-xl" />}
          {items && !rows.length && (
            <div className="grid h-40 place-items-center rounded-xl border border-dashed border-border text-sm text-muted-foreground">
              {needle || cat ? "没有匹配的文件" : "空目录, 拖文件进来或点上传"}
            </div>
          )}
          {rows.length > 0 &&
            (view === "grid" ? (
              <DriveGrid
                rows={rows}
                selected={sel}
                onToggle={toggle}
                onOpen={open}
                menu={menu}
              />
            ) : (
              <DriveTable
                rows={rows}
                sort={sort}
                onSort={setSort}
                selected={sel}
                onToggle={toggle}
                onToggleAll={() =>
                  setSel(
                    rows.every((r) => sel.has(r.id))
                      ? new Set()
                      : new Set(rows.map((r) => r.id)),
                  )
                }
                onOpen={open}
                onDownload={download}
                onShare={(n) => setDialog({ kind: "share", node: n })}
                menu={menu}
              />
            ))}
          {stats && (
            <p className="text-xs text-muted-foreground">
              已用 {sizeText(stats.bytes)}, {stats.files} 个文件, {stats.dirs}{" "}
              个文件夹
            </p>
          )}
        </div>
      </div>
      <Preview node={preview} onClose={() => setPreview(null)} />
      {dialog?.kind === "trash" && (
        <TrashDialog onClose={() => setDialog(null)} />
      )}
      {dialog?.kind === "shares" && (
        <SharesDialog onClose={() => setDialog(null)} />
      )}
      {dialog?.kind === "share" && (
        <ShareDialog node={dialog.node} onClose={() => setDialog(null)} />
      )}
      {dialog?.kind === "send" && (
        <SendToChat node={dialog.node} onClose={() => setDialog(null)} />
      )}
      {dialog?.kind === "mkdir" && (
        <NameDialog
          title="新建目录"
          initial=""
          onSubmit={(name) => void drive.mkdir(joinPath(path, name)).catch(err)}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === "rename" && (
        <NameDialog
          title="改名"
          initial={dialog.node.name}
          onSubmit={(name) =>
            void drive.rename(dialog.node.id, name).catch(err)
          }
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === "move" && (
        <PickDir
          title={`移动 ${dialog.node.name}`}
          onPick={(to) => void drive.move(dialog.node.id, to).catch(err)}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === "moveMany" && (
        <PickDir
          title={`移动 ${dialog.ids.length} 项`}
          onPick={(to) =>
            void Promise.all(dialog.ids.map((id) => drive.move(id, to))).then(
              clear,
              err,
            )
          }
          onClose={() => setDialog(null)}
        />
      )}
    </div>
  );
}
