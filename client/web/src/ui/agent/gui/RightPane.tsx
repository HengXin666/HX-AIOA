import { Button } from "@hx/ui/ui/button";
import { Spin } from "@hx/ui/ui/spin";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@hx/ui/ui/tabs";
import { IconButton, PlanCard } from "@hx/ui/agent";
import { ArrowLeft, File, Folder, FolderTree, GitCompare, GitPullRequest, Globe, ListTodo, Maximize2, Minimize2, TextSearch, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useConn } from "../../../agentgui/hooks";
import type { View } from "../../../agentgui/reduce";
import type { AgFsEntry } from "@hx-aioa/protocol";
import type { RightTab } from "./ctx";
import { useGui } from "./ctx";
import { ChangesPane } from "./ChangesPane";
import { planItems } from "../../../agentgui/toAgent";
import { SearchPane } from "./SearchPane";
import { PrPane } from "./PrPane";
import { PreviewPane } from "./PreviewPane";

// 文件页要打开的文件与行; n 让同一个文件再点一次也会重新打开
type Target = { path: string; line?: number; n: number };

type Load<T> = { data?: T; err?: string; loading: boolean };

function useHx<T>(m: string, p: object, deps: unknown[]): Load<T> & { reload: () => void } {
  const { conn, host } = useGui();
  const ready = useConn(host).state === "ready";
  const [s, setS] = useState<Load<T>>({ loading: true });
  const [n, setN] = useState(0);
  useEffect(() => {
    if (!ready) return;
    let live = true;
    setS((x) => ({ ...x, loading: true }));
    conn
      .hx<T>(m, p)
      .then((data) => live && setS({ data, loading: false }))
      .catch((e: Error) => live && setS({ err: e.message, loading: false }));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, n, ready]);
  return { ...s, reload: useCallback(() => setN((x) => x + 1), []) };
}

function State({ s }: { s: Load<unknown> }) {
  if (s.loading && !s.data) return <Spin className="m-4" />;
  if (s.err) return <p className="p-3 text-sm text-destructive">{s.err}</p>;
  return null;
}

// 与会话顶栏的视图切换同样子
const TAB = "px-2.5 text-[13px]";
// 右栏: 改动 (范围 / 文件树 / diff, ChangesPane) | 文件 (树 + 预览) | 搜索 (全文) | 计划
export function RightPane({ tab, setTab, path, view, onClose, max, onMax }: { tab: RightTab; setTab: (t: RightTab) => void; path?: string; view: View; onClose: () => void; max?: boolean; onMax?: () => void }) {
  const { sid } = useGui();
  const [target, setTarget] = useState<Target | undefined>();
  // openRight("files", 路径): 文件页直接打开这个文件 (文件搜索回车)
  useEffect(() => {
    if (path && tab === "files") setTarget((t) => ({ path, n: (t?.n ?? 0) + 1 }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path]);
  const openAt = (p: string, line: number) => {
    setTarget((t) => ({ path: p, line, n: (t?.n ?? 0) + 1 }));
    setTab("files");
  };
  return (
    <Tabs value={tab} onValueChange={(v) => setTab(v as RightTab)} className="flex h-full min-h-0 flex-col gap-0">
      <div className="flex h-12 shrink-0 items-center gap-2 border-b px-3">
        <TabsList aria-label="右栏" className="h-8">
          <TabsTrigger value="changes" className={TAB}>
            <GitCompare className="size-3.5" />
            改动
          </TabsTrigger>
          <TabsTrigger value="files" className={TAB}>
            <FolderTree className="size-3.5" />
            文件
          </TabsTrigger>
          <TabsTrigger value="search" className={TAB}>
            <TextSearch className="size-3.5" />
            搜索
          </TabsTrigger>
          <TabsTrigger value="plan" className={TAB}>
            <ListTodo className="size-3.5" />
            计划
          </TabsTrigger>
          <TabsTrigger value="prs" className={TAB}>
            <GitPullRequest className="size-3.5" />
            PR
          </TabsTrigger>
          <TabsTrigger value="preview" className={TAB}>
            <Globe className="size-3.5" />
            预览
          </TabsTrigger>
        </TabsList>
        {onMax && (
          <IconButton label={max ? "还原右栏 (Ctrl Alt E)" : "最大化右栏 (Ctrl Alt E)"} onClick={onMax} className="ml-auto size-8 text-muted-foreground [&_svg]:size-4">
            {max ? <Minimize2 /> : <Maximize2 />}
          </IconButton>
        )}
        <IconButton label="收起右栏" onClick={onClose} className={`${onMax ? "" : "ml-auto "}size-8 text-muted-foreground [&_svg]:size-4`}>
          <X />
        </IconButton>
      </div>
      <TabsContent value="changes" className="min-h-0 flex-1 overflow-auto">
        <ChangesPane key={sid} focus={path} view={view} />
      </TabsContent>
      <TabsContent value="files" className="min-h-0 flex-1 overflow-auto">
        <Files target={target} />
      </TabsContent>
      <TabsContent value="search" className="min-h-0 flex-1 overflow-auto">
        <SearchPane onOpen={openAt} />
      </TabsContent>
      <TabsContent value="plan" className="min-h-0 flex-1 overflow-auto p-3">
        <Plans view={view} />
      </TabsContent>
      <TabsContent value="prs" className="min-h-0 flex-1 overflow-auto">
        <PrPane key={sid} />
      </TabsContent>
      <TabsContent value="preview" className="min-h-0 flex-1">
        <PreviewPane key={sid} />
      </TabsContent>
    </Tabs>
  );
}

function Files({ target }: { target?: Target }) {
  const { sid, insert } = useGui();
  const [dir, setDir] = useState(() => (target ? target.path.split("/").slice(0, -1).join("/") : ""));
  const [file, setFile] = useState<string | null>(target?.path ?? null);
  useEffect(() => {
    if (!target) return;
    setFile(target.path);
    setDir(target.path.split("/").slice(0, -1).join("/"));
  }, [target]);
  const tree = useHx<{ entries: AgFsEntry[] }>("fs/tree", dir ? { sid, path: dir } : { sid }, [sid, dir]);
  if (file) return <Preview key={`${file}#${target?.path === file ? target.n : 0}`} path={file} line={target?.path === file ? target.line : undefined} onBack={() => setFile(null)} onLine={(n) => insert(`@${file}:${n}`)} />;
  const join = (name: string) => (dir ? `${dir}/${name}` : name);
  const entries = (tree.data?.entries ?? []).slice().sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name));
  return (
    <div className="flex flex-col">
      <div className="flex items-center gap-1 px-2 py-1.5">
        {dir && (
          <Button size="icon-xs" variant="ghost" aria-label="上一级" onClick={() => setDir(dir.split("/").slice(0, -1).join("/"))}>
            <ArrowLeft />
          </Button>
        )}
        <span className="truncate font-mono text-xs text-muted-foreground">{dir || "."}</span>
      </div>
      <State s={tree} />
      <ul>
        {entries.map((e) => (
          <li key={e.name}>
            <button type="button" onClick={() => (e.dir ? setDir(join(e.name)) : setFile(join(e.name)))} className="flex w-full items-center gap-2 px-3 py-1 text-left text-sm hover:bg-muted [&_svg]:size-4 [&_svg]:shrink-0">
              {e.dir ? <Folder className="text-info" /> : <File className="text-muted-foreground" />}
              <span className="min-w-0 flex-1 truncate font-mono text-xs text-foreground">{e.name}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Preview({ path, line, onBack, onLine }: { path: string; line?: number; onBack: () => void; onLine: (n: number) => void }) {
  const { sid } = useGui();
  const r = useHx<{ text: string; truncated: boolean }>("fs/read", { sid, path }, [sid, path]);
  const lines = r.data?.text.split("\n") ?? [];
  const at = useRef<HTMLDivElement>(null);
  // 从搜索结果进来: 滚到那一行并标出来
  useEffect(() => at.current?.scrollIntoView({ block: "center" }), [r.data, line]);
  return (
    <div className="flex flex-col">
      <div className="sticky top-0 z-10 flex items-center gap-1 border-b bg-background px-2 py-1.5">
        <Button size="icon-xs" variant="ghost" aria-label="返回文件树" onClick={onBack}>
          <ArrowLeft />
        </Button>
        <span className="truncate font-mono text-xs text-foreground">{path}</span>
      </div>
      <State s={r} />
      <pre className="overflow-auto font-mono text-xs leading-5">
        {lines.map((l, i) => (
          <div key={i} ref={i + 1 === line ? at : undefined} className={`flex ${i + 1 === line ? "bg-warning/15" : ""}`}>
            <button type="button" title="插入 @文件:行 到输入框" onClick={() => onLine(i + 1)} className="w-10 shrink-0 pr-2 text-right text-muted-foreground select-none hover:text-foreground">
              {i + 1}
            </button>
            <span className="whitespace-pre text-foreground">{l}</span>
          </div>
        ))}
      </pre>
      {r.data?.truncated && <p className="p-2 text-xs text-muted-foreground">文件太大, 只显示了前 256 KB</p>}
    </div>
  );
}

function Plans({ view }: { view: View }) {
  const history = view.turns.flatMap((t) => t.items.flatMap((i) => (i.t === "plan" ? [{ key: i.key, entries: i.entries }] : []))).reverse();
  if (!view.plan && history.length === 0) return <p className="text-sm text-muted-foreground">这个会话还没有计划</p>;
  return (
    <div className="flex flex-col gap-3">
      {view.plan && <PlanCard items={planItems(view.plan)} />}
      {history.length > 1 && <p className="text-xs font-medium text-muted-foreground">历史计划</p>}
      {history.slice(1).map((p) => (
        <PlanCard key={p.key} items={planItems(p.entries)} defaultCollapsed />
      ))}
    </div>
  );
}
