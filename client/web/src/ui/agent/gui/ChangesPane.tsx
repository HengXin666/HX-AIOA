import type { AgGitChanges } from "@hx-aioa/protocol";
import { DiffView as HxDiff, IconButton, parseUnifiedDiff } from "@hx/ui/agent";
import { Button } from "@hx/ui/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger } from "@hx/ui/ui/dropdown-menu";
import { Spin } from "@hx/ui/ui/spin";
import { Toggle } from "@hx/ui/ui/toggle";
import { Tree, type TreeNode as UiNode } from "@hx/ui/ui/tree";
import { ChevronDown, ChevronRight, ChevronsDownUp, ChevronsUpDown, Copy, FileText, Folder, FolderOpen, RefreshCw, Space } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { changeTree, patchFiles, relPath, totals, treeDirs, turnFiles, turnsWithChanges, type ChangeFile, type ChangeStatus, type TreeNode } from "../../../agentgui/changes";
import { changeSignal, CHANGES_REFRESH_MS } from "../../../agentgui/changes-refresh";
import { GIT_NET_TIMEOUT_MS } from "../../../agentgui/constants";
import { useConn } from "../../../agentgui/hooks";
import type { View } from "../../../agentgui/reduce";
import { useGui } from "./ctx";
import { AddDel } from "./Diff";

// 范围 (照 t3code DiffPanel): 本分支相对基分支 / 未提交 / 最新一轮 / 某一轮 (turn:<key>)
type Scope = "branch" | "unstaged" | "latest" | `turn:${string}`;
type Load = { data?: AgGitChanges; err?: string; loading: boolean };

const DIFF_FOLD = 400;
const LATEST = "latest";
const TURN = "turn:";
const DIR = "d:";
const FILE = "f:";
const SCOPE_ZH: Record<string, string> = { branch: "分支改动", unstaged: "未提交", latest: "最新一轮" };
// 状态字母上色: 新增绿, 删除红, 改名蓝, 其余黄
const TONE: Record<ChangeStatus, string> = { A: "text-success", D: "text-destructive", R: "text-info", M: "text-warning" };

function hhmm(at?: number): string {
  return at ? new Date(at).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false }) : "";
}

function useChanges(scope: Scope, ws: boolean, n: number): Load {
  const { conn, host, sid } = useGui();
  const ready = useConn(host).state === "ready";
  const [s, setS] = useState<Load>({ loading: false });
  const git = scope === "branch" || scope === "unstaged";
  useEffect(() => {
    if (!ready || !git) return;
    let live = true;
    setS((x) => ({ ...x, loading: true }));
    conn
      .hx<AgGitChanges>("git/changes", { sid, scope, ignoreWhitespace: ws }, GIT_NET_TIMEOUT_MS)
      .then((data) => live && setS({ data, loading: false }))
      .catch((e: Error) => live && setS({ err: e.message, loading: false }));
    return () => {
      live = false;
    };
  }, [conn, sid, scope, ws, n, ready, git]);
  return git ? s : { loading: false };
}

// 改动页: 范围选择, 忽略空白, 全部折叠; 上面按目录分组的文件树, 下面逐个文件的 diff, 点树里的文件滚到它
export function ChangesPane({ focus, view }: { focus?: string; view: View }) {
  const { host, sid, openRight } = useGui();
  const cwd = useConn(host).sessions.find((x) => x.id === sid)?.cwd;
  const turns = useMemo(() => turnsWithChanges(view.turns, cwd), [view.turns, cwd]);
  const [scope, setScope] = useState<Scope>("branch");
  const [ws, setWs] = useState(false);
  const [n, setN] = useState(0);
  const [shut, setShut] = useState<Set<string>>(new Set());
  const [reveal, setReveal] = useState<{ path: string; n: number } | undefined>();
  const st = useChanges(scope, ws, n);
  // 一轮结束 / 工具改完文件: 防抖后重新取 (只影响 git 范围, 按轮看的直接跟着时间线变)
  const sig = useMemo(() => changeSignal(view.turns), [view.turns]);
  const lastSig = useRef(sig);
  useEffect(() => {
    if (sig === lastSig.current) return;
    lastSig.current = sig;
    const t = setTimeout(() => setN((x) => x + 1), CHANGES_REFRESH_MS);
    return () => clearTimeout(t);
  }, [sig]);

  const turnKey = scope === LATEST ? turns[0]?.key : scope.startsWith(TURN) ? scope.slice(TURN.length) : undefined;
  const turn = turnKey ? view.turns.find((t) => t.key === turnKey) : undefined;
  const files = useMemo<ChangeFile[]>(() => (turn ? turnFiles(turn, cwd) : st.data ? patchFiles(st.data.diff) : []), [turn, cwd, st.data]);
  const tree = useMemo(() => changeTree(files), [files]);
  const sum = totals(files);

  // 从时间线点工具调用进来: 切到改过它的最近一轮, 并滚到这个文件
  useEffect(() => {
    if (!focus) return;
    const rel = relPath(focus, cwd);
    const t = [...view.turns].reverse().find((x) => turnFiles(x, cwd).some((f) => f.path === rel));
    if (t) setScope(`${TURN}${t.key}`);
    setReveal((r) => ({ path: rel, n: (r?.n ?? 0) + 1 }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus]);

  const show = (path: string) => {
    setShut((s) => {
      const x = new Set(s);
      x.delete(path);
      return x;
    });
    setReveal((r) => ({ path, n: (r?.n ?? 0) + 1 }));
  };
  const flip = (path: string) =>
    setShut((s) => {
      const x = new Set(s);
      if (x.has(path)) x.delete(path);
      else x.add(path);
      return x;
    });
  const allShut = files.length > 0 && files.every((f) => shut.has(f.path));
  const label = scope === LATEST ? (SCOPE_ZH[LATEST] as string) : turn ? `第 ${turns.find((t) => t.key === turn.key)?.n ?? "?"} 轮` : (SCOPE_ZH[scope] ?? scope);
  const fromFocus = focus && reveal?.path === relPath(focus, cwd);
  const missing = fromFocus && reveal && (st.data || turn) && !files.some((f) => f.path === reveal.path) ? reveal.path : undefined;

  return (
    <div className="flex min-h-full flex-col">
      <div className="sticky top-0 z-10 flex items-center gap-1 border-b bg-background px-3 py-1.5">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="xs" variant="secondary" aria-label={`改动范围: ${label}`} className="min-w-0 max-w-44">
              <span className="truncate">{label}</span>
              <ChevronDown className="opacity-70" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-64">
            <DropdownMenuRadioGroup value={scope.startsWith(TURN) ? "" : scope} onValueChange={(v) => setScope(v as Scope)}>
              <DropdownMenuRadioItem value="branch">分支改动</DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="unstaged">未提交</DropdownMenuRadioItem>
              <DropdownMenuRadioItem value={LATEST} disabled={!turns.length}>
                最新一轮
              </DropdownMenuRadioItem>
            </DropdownMenuRadioGroup>
            <DropdownMenuSeparator />
            <DropdownMenuSub>
              <DropdownMenuSubTrigger disabled={!turns.length} className="pl-8">某一轮</DropdownMenuSubTrigger>
              <DropdownMenuSubContent className="max-h-80 w-72 overflow-y-auto">
                <DropdownMenuRadioGroup value={scope.startsWith(TURN) ? scope : ""} onValueChange={(v) => setScope(v as Scope)}>
                  {turns.map((t) => (
                    <DropdownMenuRadioItem key={t.key} value={`${TURN}${t.key}`}>
                      <span className="shrink-0">第 {t.n} 轮</span>
                      <span className="min-w-0 flex-1 truncate text-muted-foreground">{t.label}</span>
                      <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{hhmm(t.at)}</span>
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuSubContent>
            </DropdownMenuSub>
            {!turns.length && <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">这个会话里 Agent 还没改过文件</DropdownMenuLabel>}
          </DropdownMenuContent>
        </DropdownMenu>
        <span className="min-w-0 flex-1" />
        <Toggle size="sm" aria-label="忽略空白" title={turn ? "按轮看时不可用" : "忽略空白改动"} pressed={ws} disabled={Boolean(turn)} onPressedChange={setWs} className="size-7 min-w-7 px-0 [&_svg]:size-4">
          <Space />
        </Toggle>
        <IconButton label={allShut ? "全部展开" : "全部折叠"} onClick={() => setShut(allShut ? new Set() : new Set(files.map((f) => f.path)))} className="size-7 text-muted-foreground [&_svg]:size-4">
          {allShut ? <ChevronsUpDown /> : <ChevronsDownUp />}
        </IconButton>
        <IconButton label="刷新" onClick={() => setN((x) => x + 1)} className="size-7 text-muted-foreground [&_svg]:size-4">
          <RefreshCw className={st.loading ? "animate-spin" : undefined} />
        </IconButton>
      </div>
      <div className="flex items-center gap-2 px-3 py-1.5 text-xs text-muted-foreground">
        <span className="min-w-0 flex-1 truncate">
          {files.length} 个文件
          {st.data?.base && scope === "branch" ? ` · 相对 ${st.data.base}` : scope === "branch" && st.data ? " · 没找到基分支, 同未提交" : ""}
          {turn ? " · Agent 在这一轮的编辑" : ""}
        </span>
        <AddDel add={sum.add} del={sum.del} />
      </div>
      {st.loading && !st.data && <Spin className="m-4" />}
      {st.err && <p className="px-3 py-2 text-sm text-destructive">{st.err}</p>}
      {st.data?.truncated && <p className="px-3 pb-1 text-xs text-warning">改动太大, 只显示了前一部分</p>}
      {!st.loading && !st.err && files.length === 0 && (turn || st.data) && <p className="px-3 py-2 text-sm text-muted-foreground">{turn ? "这一轮没有改动" : scope === "unstaged" ? "没有未提交的改动" : "这个分支没有改动"}</p>}
      {files.length > 1 && <FileTree nodes={tree} selected={reveal?.path} onPick={show} />}
      <div className="flex flex-col gap-2 p-2">
        {files.map((f) => (
          <FileBlock key={f.path} f={f} open={!shut.has(f.path)} onFlip={() => flip(f.path)} reveal={reveal?.path === f.path ? reveal.n : 0} onOpenFile={() => openRight("files", f.path)} />
        ))}
        {missing && <Fallback path={missing} />}
      </div>
    </div>
  );
}

// 文件树 (HX-UI Tree): 目录带文件数, 文件带状态字母与增删
function FileTree({ nodes, selected, onPick }: { nodes: TreeNode[]; selected?: string; onPick: (path: string) => void }) {
  const toUi = (list: TreeNode[]): UiNode<string>[] =>
    list.map((t) =>
      t.kind === "dir"
        ? { id: `${DIR}${t.path}`, label: t.name, textValue: t.name, icon: <Folder className="text-info" />, iconExpanded: <FolderOpen className="text-info" />, trailing: <span className="text-xs tabular-nums text-muted-foreground">{t.files}</span>, children: toUi(t.children) }
        : { id: `${FILE}${t.path}`, label: t.name, textValue: t.name, data: t.path, icon: <span className={`w-3 text-center font-mono text-[11px] font-semibold ${TONE[t.file.status]}`}>{t.file.status}</span>, trailing: <AddDel add={t.file.add} del={t.file.del} /> },
    );
  const ui = useMemo(() => toUi(nodes), [nodes]);
  const dirs = useMemo(() => treeDirs(nodes).map((d) => `${DIR}${d}`), [nodes]);
  return (
    <div className="max-h-72 shrink-0 overflow-auto border-y px-1 py-1">
      <Tree<string> key={dirs.join("|")} aria-label="改动的文件" size="sm" nodes={ui} defaultExpanded={dirs} selected={selected ? [`${FILE}${selected}`] : []} onSelectedChange={(ids) => ids[0]?.startsWith(FILE) && onPick(ids[0].slice(FILE.length))} onAction={(node) => node.data && onPick(node.data)} />
    </div>
  );
}

function FileBlock({ f, open, onFlip, reveal, onOpenFile }: { f: ChangeFile; open: boolean; onFlip: () => void; reveal: number; onOpenFile: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (reveal) ref.current?.scrollIntoView({ block: "start", behavior: "smooth" });
  }, [reveal]);
  const dir = f.path.includes("/") ? f.path.slice(0, f.path.lastIndexOf("/")) : "";
  const copy = () => void navigator.clipboard.writeText(f.path).then(() => toast.success("已复制路径"), () => toast.error("复制失败"));
  return (
    <div ref={ref} data-path={f.path} className="scroll-mt-12 overflow-hidden rounded-md border">
      <div className="flex items-center gap-1 bg-muted/40 pr-1">
        <button type="button" onClick={onFlip} aria-expanded={open} className="flex min-w-0 flex-1 items-center gap-2 px-2 py-1.5 text-left text-xs">
          <ChevronRight className={`size-3.5 shrink-0 text-muted-foreground transition-transform ${open ? "rotate-90" : ""}`} />
          <span className={`w-3 shrink-0 text-center font-mono text-[11px] font-semibold ${TONE[f.status]}`}>{f.status}</span>
          <span className="min-w-0 flex-1 truncate" title={f.from ? `${f.from} → ${f.path}` : f.path}>
            <span className="text-foreground">{f.path.slice(dir ? dir.length + 1 : 0)}</span>
            {dir && <span className="ml-1.5 text-muted-foreground">{dir}</span>}
            {f.from && <span className="ml-1.5 text-muted-foreground">← {f.from}</span>}
          </span>
          <AddDel add={f.add} del={f.del} />
        </button>
        <IconButton label="复制路径" onClick={copy} className="size-6 text-muted-foreground [&_svg]:size-3.5">
          <Copy />
        </IconButton>
        {f.status !== "D" && (
          <IconButton label="在文件页打开" onClick={onOpenFile} className="size-6 text-muted-foreground [&_svg]:size-3.5">
            <FileText />
          </IconButton>
        )}
      </div>
      {open && (
        <div className="border-t">
          {f.binary ? (
            <p className="px-3 py-2 text-xs text-muted-foreground">二进制文件, 不显示内容</p>
          ) : f.rows.length === 0 ? (
            <p className="px-3 py-2 text-xs text-muted-foreground">{f.status === "R" ? "只改了名字" : "这次修改没有带 diff"}</p>
          ) : (
            <HxDiff rows={f.rows} fold={DIFF_FOLD} className="rounded-none border-0" />
          )}
        </div>
      )}
    </div>
  );
}

// 选中的文件不在当前范围里 (如已提交): 单独按 git/diff 取一份
function Fallback({ path }: { path: string }) {
  const { conn, sid } = useGui();
  const [d, setD] = useState<{ diff?: string; err?: string }>({});
  useEffect(() => {
    let live = true;
    conn.hx<{ diff: string }>("git/diff", { sid, path }).then((r) => live && setD({ diff: r.diff }), (e: Error) => live && setD({ err: e.message }));
    return () => {
      live = false;
    };
  }, [conn, sid, path]);
  const parsed = d.diff ? parseUnifiedDiff(d.diff) : [];
  return (
    <div className="rounded-md border">
      <p className="truncate bg-muted/40 px-3 py-1.5 font-mono text-xs text-muted-foreground">{path} · 不在当前范围</p>
      {d.err && <p className="p-3 text-xs text-destructive">{d.err}</p>}
      {d.diff !== undefined && parsed.length === 0 && <p className="p-3 text-xs text-muted-foreground">没有未提交的差异</p>}
      {parsed.map((f, i) => (
        <HxDiff key={f.path ?? i} rows={f.rows} fold={DIFF_FOLD} className="rounded-none border-0" />
      ))}
    </div>
  );
}
