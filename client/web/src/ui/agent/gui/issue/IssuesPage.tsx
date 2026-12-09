import { Button } from "@hx/ui/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@hx/ui/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "@hx/ui/ui/dropdown-menu";
import { Input } from "@hx/ui/ui/input";
import { Textarea } from "@hx/ui/ui/textarea";
import { ArrowDownWideNarrow, ChevronDown, CircleDot, ExternalLink, FolderGit2, Plus, RefreshCw, Search, Tag, UserRound } from "lucide-react";
import { AnimatePresence, LayoutGroup, m } from "motion/react";
import { spring } from "@hx/ui/motion";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { kitToast } from "../../../kit/feedback";
import { GIT_NET_TIMEOUT_MS } from "../../../../agentgui/constants";
import { useConn } from "../../../../agentgui/hooks";
import { DEFAULT_QUERY, INVOLVES, ISSUE_STATES, matches, queryParams, SORTS, STORAGE_ISSUE_CWD, type IssueLabel, type IssueQuery, type IssueRepo, type IssueRow } from "../../../../agentgui/issue";
import { BP_MID } from "../../../../core/constants";
import { useWide } from "../layout";
import { basename, guiLink, ISSUES } from "../parts";
import { IssueDetailView } from "./IssueDetail";
import { IssueEmpty, IssueItem, issueHint } from "./IssueParts";
import { LabelChip } from "./IssueGlyph";
import { NamePicker } from "./NamePicker";
import { SavedViews } from "./SavedViews";
import { KitError, KitLoading, KitQuiet } from "../../../kit";

const SEARCH_MS = 400;

// 照 t3code IssuesPage: 选项目 (主机上会话用过的目录), 列出它 GitHub 仓库的 issue; 状态 / 与我相关 / 标签 / 排序 / 搜索, 存成视图; 宽屏左列表右详情
export function IssuesPage({ host, focus }: { host: string; focus?: string }) {
  const c = useConn(host);
  const wide = useWide(BP_MID);
  const on = c.state === "ready" && Boolean(c.caps?.issue);
  const [dirs, setDirs] = useState<string[]>([]);
  const [cwd, setCwd] = useState(() => localStorage.getItem(STORAGE_ISSUE_CWD) ?? "");
  const [repo, setRepo] = useState<IssueRepo | null>(null);
  const [q, setQ] = useState<IssueQuery>(DEFAULT_QUERY);
  const [list, setList] = useState<IssueRow[] | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [creating, setCreating] = useState(false);
  const open = Number(focus) || null;
  const labelsCache = useRef<Promise<IssueLabel[]> | null>(null);
  const [known, setKnown] = useState<IssueLabel[]>([]);

  // 项目: 会话的目录在前 (最近用的), 再接探针记的最近目录
  useEffect(() => {
    if (!on) return;
    void c.c.hx<{ dirs: string[] }>("dirs/recent").then((r) => setDirs(r.dirs ?? []), () => undefined);
  }, [on, c.c]);
  const projects = useMemo(() => [...new Set([...[...c.sessions].sort((a, b) => b.updated - a.updated).map((s) => s.worktree?.repo || s.cwd), ...dirs].filter(Boolean))], [c.sessions, dirs]);
  const here = cwd || projects[0] || "";
  const call = useCallback(<T,>(m: string, p: object = {}) => c.c.hx<T>(m, { cwd: here, ...p }, GIT_NET_TIMEOUT_MS), [c.c, here]);
  const labels = useCallback(() => (labelsCache.current ??= call<{ labels: IssueLabel[] }>("issue/labels").then((r) => r.labels)), [call]);
  useEffect(() => {
    labelsCache.current = null;
    setRepo(null);
    if (on && here) call<IssueRepo>("issue/repo").then(setRepo, () => undefined);
  }, [on, here, call]);
  // 已选标签的筛选药丸要用标签色: 选过标签就读一次标签表
  useEffect(() => {
    if (q.labels.length && !known.length) labels().then(setKnown, () => undefined);
  }, [q.labels.length, known.length, labels]);

  const load = useCallback(() => {
    if (!on || !here) return;
    setBusy(true);
    setErr("");
    call<{ list: IssueRow[] }>("issue/list", queryParams(q))
      .then((r) => setList(r.list), (e: Error) => setErr(e.message))
      .finally(() => setBusy(false));
  }, [on, here, call, q]);
  useEffect(() => {
    const t = setTimeout(load, SEARCH_MS);
    return () => clearTimeout(t);
  }, [load]);
  useEffect(() => setList(null), [here]);

  const pick = (d: string) => {
    localStorage.setItem(STORAGE_ISSUE_CWD, d);
    setCwd(d);
    go(null);
  };
  const go = (n: number | null) => (location.hash = (n ? guiLink(ISSUES, String(n)) : guiLink(ISSUES)));
  const set = (p: Partial<IssueQuery>) => setQ((v) => ({ ...v, ...p }));
  const toggleLabel = (name: string, want = !q.labels.includes(name)) => set({ labels: want ? [...new Set([...q.labels, name])] : q.labels.filter((l) => l !== name) });
  const filtered = q.state !== DEFAULT_QUERY.state || q.involve !== "all" || q.labels.length > 0 || Boolean(q.search.trim());
  const shown = list?.filter((i) => matches(i, q.search)) ?? null;

  if (!on) return <p className="p-6 text-sm text-muted-foreground">{c.state === "ready" ? "探针版本旧, 在主机页重装或更新探针后可看 issue" : "正在连接主机"}</p>;
  if (!here) return <KitQuiet size="page" action={<Button size="sm" variant="outline" onClick={() => (location.hash = guiLink())}>开一个会话</Button>}>这台主机上还没有项目目录, 先开一个会话</KitQuiet>;

  const detail = open !== null && <IssueDetailView key={`${here}/${open}`} host={host} cwd={here} repo={repo?.repo ?? here} number={open} call={call} labels={labels} onBack={wide ? undefined : () => go(null)} onChanged={load} />;
  const listPane = (
    <div className="flex min-h-0 flex-col">
      <div className="sticky top-0 z-10 flex flex-col gap-2 border-b bg-background/95 p-3 backdrop-blur">
        <div className="flex items-center gap-2">
          <ProjectMenu projects={projects} here={here} onPick={pick} />
          {repo && (
            <a href={`${repo.url}/issues`} target="_blank" rel="noopener" className="flex min-w-0 items-center gap-1 truncate text-xs text-muted-foreground hover:text-primary" title="在 GitHub 打开">
              {repo.repo}
              <ExternalLink className="size-3" />
            </a>
          )}
          <div className="ml-auto flex items-center gap-1">
            <Button size="icon-xs" variant="ghost" aria-label="刷新 issue 列表" disabled={busy} onClick={load}>
              <RefreshCw className={busy ? "animate-spin" : undefined} />
            </Button>
            <Button size="xs" onClick={() => setCreating(true)}>
              <Plus />
              新建
            </Button>
          </div>
        </div>
        <LayoutGroup id="issue-state">
          <div className="flex items-center gap-1 rounded-lg bg-muted p-0.5" role="radiogroup" aria-label="Issue 状态">
            {ISSUE_STATES.map((s) => (
              <Button key={s.value} size="xs" variant="ghost" role="radio" aria-checked={q.state === s.value} onClick={() => set({ state: s.value })} className="relative flex-1 hover:bg-transparent">
                {q.state === s.value && <m.span layoutId="issue-state-pill" className="absolute inset-0 rounded-md bg-background shadow-sm" transition={spring.snappy} />}
                <span className="relative">{s.label}</span>
              </Button>
            ))}
          </div>
        </LayoutGroup>
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input aria-label="搜索 issue" placeholder="搜索标题, #号, 作者, 标签" value={q.search} onChange={(e) => set({ search: e.target.value })} className="h-8 pl-8" />
        </div>
        <div className="flex flex-wrap items-center gap-1">
          <Radio icon={<UserRound />} label="与我相关" value={q.involve} options={INVOLVES} onPick={(v) => set({ involve: v })} />
          <NamePicker title="标签" align="start" load={async () => (await labels()).map((l) => ({ value: l.name, label: l.name, hint: l.desc, icon: <LabelChip label={{ ...l, name: "" }} /> }))} picked={q.labels} onToggle={(v, want) => toggleLabel(v, want)} empty="仓库还没有标签" trigger={<Button size="xs" variant={q.labels.length ? "secondary" : "ghost"}><Tag />标签{q.labels.length ? ` ${q.labels.length}` : ""}<ChevronDown className="opacity-60" /></Button>} />
          <Radio icon={<ArrowDownWideNarrow />} label="排序" value={q.sort} options={SORTS} onPick={(v) => set({ sort: v })} />
        </div>
        <AnimatePresence initial={false}>
          {q.labels.length > 0 && (
            <m.div initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} className="flex flex-wrap gap-1 overflow-hidden" aria-label="已选标签, 点一下去掉">
              {q.labels.map((n) => (
                <LabelChip key={n} label={{ name: `${n} ×`, color: known.find((l) => l.name === n)?.color ?? "", desc: "点一下去掉" }} onClick={() => toggleLabel(n, false)} />
              ))}
            </m.div>
          )}
        </AnimatePresence>
        <SavedViews cwd={here} query={q} onApply={setQ} />
      </div>
      {err ? (
        <KitError size="page" title="读不到 issue" reason={err} onRetry={load}>
          {issueHint(err)}
        </KitError>
      ) : !shown ? (
        <KitLoading divided rows={6} />
      ) : shown.length === 0 ? (
        <IssueEmpty filtered={filtered} onReset={() => setQ(DEFAULT_QUERY)} onCreate={() => setCreating(true)} />
      ) : (
        <LayoutGroup id="issue-list">
          <ul className="flex flex-col" aria-label="Issue 列表">
            <AnimatePresence initial={false}>
              {shown.map((i) => (
                <IssueItem key={i.number} issue={i} active={i.number === open} onOpen={() => go(i.number)} />
              ))}
            </AnimatePresence>
          </ul>
        </LayoutGroup>
      )}
    </div>
  );

  return (
    <div className="flex min-h-0 flex-1">
      {wide ? (
        <>
          <div className="w-[26rem] shrink-0 overflow-y-auto border-r">{listPane}</div>
          <div className="min-w-0 flex-1 overflow-y-auto">{detail || <NoPick />}</div>
        </>
      ) : (
        <div className="min-w-0 flex-1 overflow-y-auto">{detail || listPane}</div>
      )}
      <CreateDialog open={creating} onOpenChange={setCreating} call={call} onMade={(n) => (load(), go(n))} />
    </div>
  );
}

function NoPick() {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 p-8 text-center text-sm text-muted-foreground">
      <m.svg viewBox="0 0 64 64" className="size-16 text-primary/70" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden initial="a" animate="b">
        <m.circle cx="32" cy="32" r="22" variants={{ a: { pathLength: 0 }, b: { pathLength: 1, transition: { duration: 0.8 } } }} />
        <m.circle cx="32" cy="32" r="6" fill="currentColor" stroke="none" variants={{ a: { scale: 0 }, b: { scale: 1, transition: { delay: 0.6, ...spring.bouncy } } }} />
      </m.svg>
      <p>选一个 issue 看详情, 或把它交给 Agent 去做</p>
    </div>
  );
}

export function ProjectMenu({ projects, here, onPick }: { projects: string[]; here: string; onPick: (d: string) => void }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size="xs" variant="outline" className="min-w-0 max-w-44" aria-label="选项目" title={here}>
          <FolderGit2 />
          <span className="truncate">{basename(here)}</span>
          <ChevronDown className="opacity-60" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="max-w-80">
        <DropdownMenuLabel>项目</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={here} onValueChange={onPick}>
          {projects.map((d) => (
            <DropdownMenuRadioItem key={d} value={d}>
              <span className="flex min-w-0 flex-col">
                <span className="truncate">{basename(d)}</span>
                <span className="truncate text-xs text-muted-foreground">{d}</span>
              </span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function Radio<T extends string>({ icon, label, value, options, onPick }: { icon: ReactNode; label: string; value: T; options: { value: T; label: string }[]; onPick: (v: T) => void }) {
  const cur = options.find((o) => o.value === value);
  const isDefault = value === options[0]?.value;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size="xs" variant={isDefault ? "ghost" : "secondary"} aria-label={`${label}: ${cur?.label}`}>
          {icon}
          {cur?.label ?? label}
          <ChevronDown className="opacity-60" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        <DropdownMenuLabel>{label}</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={value} onValueChange={(v) => onPick(v as T)}>
          {options.map((o) => (
            <DropdownMenuRadioItem key={o.value} value={o.value}>
              {o.label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function CreateDialog({ open, onOpenChange, call, onMade }: { open: boolean; onOpenChange: (v: boolean) => void; call: <T>(m: string, p?: object) => Promise<T>; onMade: (n: number) => void }) {
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    if (!title.trim() || busy) return;
    setBusy(true);
    try {
      const r = await call<{ number: number }>("issue/create", { title, body });
      kitToast.success(`已新建 #${r.number}`);
      setTitle("");
      setBody("");
      onOpenChange(false);
      onMade(r.number);
    } catch (e) {
      kitToast.error(`新建失败: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <CircleDot className="size-4 text-success" />
            新建 issue
          </DialogTitle>
          <DialogDescription>建在当前项目的 GitHub 仓库里, 用主机上 gh 登录的账号。</DialogDescription>
        </DialogHeader>
        <Input autoFocus aria-label="标题" placeholder="标题" value={title} onChange={(e) => setTitle(e.target.value)} onKeyDown={(e) => e.key === "Enter" && void submit()} />
        <Textarea aria-label="描述" placeholder="描述 (支持 Markdown)" value={body} onChange={(e) => setBody(e.target.value)} className="min-h-32" />
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button disabled={!title.trim() || busy} onClick={() => void submit()}>
            {busy ? "正在新建…" : "新建"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
