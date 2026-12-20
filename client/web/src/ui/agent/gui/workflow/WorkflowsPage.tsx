import { Button } from "@hx/ui/ui/button";
import { Plus, RefreshCw, X } from "lucide-react";
import { AnimatePresence, LayoutGroup, m } from "motion/react";
import { spring } from "@hx/ui/motion";
import { useCallback, useEffect, useMemo, useState } from "react";
import { NavLink } from "../../../../app/nav-link";
import { kitToast } from "../../../kit/feedback";
import { useConn } from "../../../../agentgui/hooks";
import { STORAGE_ISSUE_CWD } from "../../../../agentgui/issue";
import { filterRuns, progress, RUN_FILTERS, type RunFilter, type WfDef, type WfProblem, type WfRun } from "../../../../agentgui/workflow";
import { BP_MID } from "../../../../core/constants";
import { ProjectMenu } from "../issue/IssuesPage";
import { useWide } from "../layout";
import { guiLink, WORKFLOWS } from "../parts";
import { EDIT_SEG, fileName } from "../../../../agentgui/workflow-edit";
import { DefEditor } from "./DefEditor";
import { RunDetail } from "./RunDetail";
import { DefRow, DefsEmpty, ProblemList, RunItem, RunsEmpty } from "./WorkflowParts";
import { KitError, KitLoading, KitQuiet } from "../../../kit";

const HX_TIMEOUT_MS = 20_000;

/** 推来的整条运行 -> 列表摘要 (和 workflow/runs 给的同形) */
function summary(r: WfRun): WfRun {
  const { steps, plan: _plan, question: _q, ...rest } = r;
  const { done, total } = progress(r);
  return { ...rest, done, total, step: steps?.at(-1)?.name };
}

// 照 t3code 工作流页: 选项目, 上面是项目里的工作流定义 (运行 / 点一下筛选), 下面是运行列表 (进行中 / 已结束 / 全部);
// 宽屏左列表右详情。探针推 workflow 帧, 列表与详情实时更新。edit: undefined 不在编辑, "" 新建, 否则是定义文件名
export function WorkflowsPage({ host, focus, edit }: { host: string; focus?: string; edit?: string }) {
  const c = useConn(host);
  const wide = useWide(BP_MID);
  const on = c.state === "ready" && Boolean(c.caps?.workflow);
  const canEdit = Boolean(c.caps?.workflowEdit);
  const editing = canEdit && edit !== undefined;
  const [dirs, setDirs] = useState<string[]>([]);
  const [cwd, setCwd] = useState(() => localStorage.getItem(STORAGE_ISSUE_CWD) ?? "");
  const [defs, setDefs] = useState<WfDef[] | null>(null);
  const [problems, setProblems] = useState<WfProblem[]>([]);
  const [runs, setRuns] = useState<WfRun[] | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [starting, setStarting] = useState("");
  const [filter, setFilter] = useState<RunFilter>("live");
  const [only, setOnly] = useState("");
  const [detail, setDetail] = useState<WfRun | null>(null);
  const [detailErr, setDetailErr] = useState("");
  const open = focus && focus !== EDIT_SEG ? focus : null;

  useEffect(() => {
    if (!on) return;
    void c.c.hx<{ dirs: string[] }>("dirs/recent").then((r) => setDirs(r.dirs ?? []), () => undefined);
  }, [on, c.c]);
  const projects = useMemo(() => [...new Set([...[...c.sessions].sort((a, b) => b.updated - a.updated).map((s) => s.worktree?.repo || s.cwd), ...dirs].filter(Boolean))], [c.sessions, dirs]);
  const here = cwd || projects[0] || "";
  const call = useCallback(<T,>(m: string, p: object = {}) => c.c.hx<T>(m, { cwd: here, ...p }, HX_TIMEOUT_MS), [c.c, here]);

  const load = useCallback(() => {
    if (!on || !here) return;
    setBusy(true);
    setErr("");
    Promise.all([call<{ defs: WfDef[]; problems: WfProblem[] }>("workflow/defs"), call<{ runs: WfRun[] }>("workflow/runs")])
      .then(([d, r]) => (setDefs(d.defs), setProblems(d.problems ?? []), setRuns(r.runs)), (e: Error) => setErr(e.message))
      .finally(() => setBusy(false));
  }, [on, here, call]);
  useEffect(load, [load]);
  useEffect(() => (setDefs(null), setRuns(null), setOnly("")), [here]);

  const loadDetail = useCallback(() => {
    if (!on || !open) return;
    setDetailErr("");
    c.c.hx<WfRun>("workflow/run", { runId: open }, HX_TIMEOUT_MS).then(setDetail, (e: Error) => setDetailErr(e.message));
  }, [on, open, c.c]);
  useEffect(() => (setDetail(null), loadDetail()), [loadDetail]);

  // 探针推的运行变化: 合进列表 (本项目的), 正在看的直接换掉
  useEffect(
    () =>
      c.c.workflow.on((r) => {
        if (r.cwd === here) setRuns((list) => (list ? [summary(r), ...list.filter((x) => x.runId !== r.runId)] : list));
        if (r.runId === open) setDetail(r);
      }),
    [c.c, here, open],
  );

  const hrefOf = (id: string | null) => (id ? guiLink(WORKFLOWS, id) : guiLink(WORKFLOWS));
  const editHref = (file?: string) => (file ? guiLink(WORKFLOWS, EDIT_SEG, fileName(file)) : guiLink(WORKFLOWS, EDIT_SEG));
  const go = (id: string | null) => (location.hash = hrefOf(id));
  const goEdit = (file?: string) => (location.hash = editHref(file));
  const pick = (d: string) => {
    localStorage.setItem(STORAGE_ISSUE_CWD, d);
    setCwd(d);
    go(null);
  };
  const start = async (d: WfDef) => {
    setStarting(d.name);
    try {
      const r = await call<WfRun>("workflow/start", { name: d.name });
      setRuns((list) => [summary(r), ...(list ?? []).filter((x) => x.runId !== r.runId)]);
      setFilter("live");
      go(r.runId);
    } catch (e) {
      kitToast.error(`启动失败: ${(e as Error).message}`);
    } finally {
      setStarting("");
    }
  };
  const act = async (m: string, p?: object) => {
    const r = await c.c.hx<WfRun>(m, p ?? {}, HX_TIMEOUT_MS);
    setDetail(r);
    setRuns((list) => (list ? list.map((x) => (x.runId === r.runId ? summary(r) : x)) : list));
    return r;
  };
  const shown = runs ? filterRuns(runs, filter, only) : null;
  const counts = useMemo(() => Object.fromEntries(RUN_FILTERS.map((f) => [f.value, runs ? filterRuns(runs, f.value, only).length : 0])), [runs, only]);

  if (!on) return <p className="p-6 text-sm text-muted-foreground">{c.state === "ready" ? "探针版本旧, 在主机页重装或更新探针后可用工作流" : "正在连接主机"}</p>;
  if (!here) return <KitQuiet size="page" action={<Button asChild size="sm" variant="outline"><NavLink href={guiLink()}>开一个会话</NavLink></Button>}>这台主机上还没有会话用过的目录, 先开一个会话</KitQuiet>;

  const editor = editing && (
    <DefEditor
      key={`${here}/${edit}`}
      file={edit || undefined}
      call={call}
      onSaved={(f) => (load(), location.replace(guiLink(WORKFLOWS, EDIT_SEG, fileName(f))))}
      onDeleted={() => (load(), go(null))}
      onClose={() => go(null)}
    />
  );
  const detailPane = editor || (open !== null && <RunDetail key={open} host={host} run={detail} err={detailErr} onRetry={loadDetail} act={act} backHref={wide ? undefined : hrefOf(null)} />);
  const onlyDef = defs?.find((d) => d.name === only);
  const listPane = (
    <div className="flex min-h-0 flex-col">
      <div className="sticky top-0 z-10 flex items-center gap-2 border-b bg-background/95 p-3 backdrop-blur">
        <ProjectMenu projects={projects} here={here} onPick={pick} />
        <Button size="icon-xs" variant="ghost" className="ml-auto" aria-label="刷新工作流" disabled={busy} onClick={load}>
          <RefreshCw className={busy ? "animate-spin" : undefined} />
        </Button>
      </div>
      {err ? (
        <KitError size="page" title="读不到工作流" reason={err} onRetry={load} />
      ) : (
        <>
          <section className="flex flex-col gap-2 border-b p-3" aria-label="工作流">
            <div className="flex items-center">
              <h4 className="text-xs font-medium text-muted-foreground">工作流</h4>
              {canEdit && (
                <Button asChild size="xs" variant="ghost" className="ml-auto">
                  <NavLink href={editHref()} aria-current={editing && !edit ? "page" : undefined}>
                    <Plus />
                    新建
                  </NavLink>
                </Button>
              )}
            </div>
            <ProblemList problems={problems} onEdit={canEdit ? goEdit : undefined} />
            {!defs ? (
              <KitLoading divided rows={2} />
            ) : defs.length === 0 ? (
              !problems.length && <DefsEmpty onNew={canEdit ? () => goEdit() : undefined} />
            ) : (
              <ul className="flex flex-col gap-1.5">
                {defs.map((d) => (
                  <DefRow key={d.name} def={d} busy={starting === d.name} active={only === d.name} editing={editing && Boolean(d.file) && fileName(d.file ?? "") === edit} onRun={() => void start(d)} onFilter={() => setOnly(only === d.name ? "" : d.name)} onEdit={canEdit && d.file ? () => goEdit(d.file) : undefined} />
                ))}
              </ul>
            )}
          </section>
          <section className="flex min-h-0 flex-col" aria-label="运行">
            <div className="flex flex-col gap-2 px-3 pt-3 pb-2">
              <LayoutGroup id="wf-filter">
                <div className="flex items-center gap-1 rounded-lg bg-muted p-0.5" role="radiogroup" aria-label="运行状态">
                  {RUN_FILTERS.map((f) => (
                    <Button key={f.value} size="xs" variant="ghost" role="radio" aria-checked={filter === f.value} onClick={() => setFilter(f.value)} className="relative flex-1 hover:bg-transparent">
                      {filter === f.value && <m.span layoutId="wf-filter-pill" className="absolute inset-0 rounded-md bg-background shadow-sm" transition={spring.snappy} />}
                      <span className="relative">
                        {f.label} <span className="num text-muted-foreground">{counts[f.value]}</span>
                      </span>
                    </Button>
                  ))}
                </div>
              </LayoutGroup>
              <AnimatePresence initial={false}>
                {onlyDef && (
                  <m.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} className="overflow-hidden">
                    <Button size="xs" variant="secondary" onClick={() => setOnly("")} aria-label="不再只看这个工作流">
                      只看 {onlyDef.title ?? onlyDef.name}
                      <X />
                    </Button>
                  </m.div>
                )}
              </AnimatePresence>
            </div>
            {!shown ? (
              <KitLoading divided rows={4} />
            ) : shown.length === 0 ? (
              <RunsEmpty filtered={filter !== "all" || Boolean(only)} onReset={() => (setFilter("all"), setOnly(""))} />
            ) : (
              <LayoutGroup id="wf-runs">
                <ul className="flex flex-col border-t" aria-label="运行列表">
                  <AnimatePresence initial={false}>
                    {shown.map((r) => (
                      <RunItem key={r.runId} run={r} active={r.runId === open} href={hrefOf(r.runId)} />
                    ))}
                  </AnimatePresence>
                </ul>
              </LayoutGroup>
            )}
          </section>
        </>
      )}
    </div>
  );

  return (
    <div className="flex min-h-0 flex-1">
      {wide && !editor ? (
        <>
          <div className="w-[26rem] shrink-0 overflow-y-auto border-r">{listPane}</div>
          <div className="min-w-0 flex-1 overflow-y-auto">{detailPane || <NoPick />}</div>
        </>
      ) : (
        <div className="min-w-0 flex-1 overflow-y-auto">{detailPane || listPane}</div>
      )}
    </div>
  );
}

/** 宽屏右侧还没选运行: 三个节点依次点亮, 连线描出来 */
function NoPick() {
  const nodes = [12, 32, 52];
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 p-8 text-center text-sm text-muted-foreground">
      <m.svg viewBox="0 0 64 24" className="h-8 w-24 text-primary/70" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden initial="a" animate="b">
        <m.path d="M12 12H52" variants={{ a: { pathLength: 0 }, b: { pathLength: 1, transition: { duration: 0.8 } } }} />
        {nodes.map((x, i) => (
          <m.circle key={x} cx={x} cy="12" r="5" className="fill-background" variants={{ a: { scale: 0 }, b: { scale: 1, transition: { delay: 0.2 + i * 0.25, ...spring.bouncy } } }} style={{ originX: `${x}px`, originY: "12px" }} />
        ))}
      </m.svg>
      <p>选一次运行看每一步, 或在左边运行一个工作流</p>
    </div>
  );
}
