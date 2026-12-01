import { Markdown } from "@hx/ui/agent";
import { Button } from "@hx/ui/ui/button";
import { Checkbox } from "@hx/ui/ui/checkbox";
import { ConfirmDialog } from "@hx/ui/ui/confirm-dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "@hx/ui/ui/dropdown-menu";
import { Textarea } from "@hx/ui/ui/textarea";
import { ArrowLeft, Check, ChevronDown, CircleDashed, CircleMinus, ExternalLink, GitBranch, GitMerge, X } from "lucide-react";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { GIT_NET_TIMEOUT_MS } from "../../../agentgui/constants";
import { useConn } from "../../../agentgui/hooks";
import { MERGE_METHODS, mergeMethod, REVIEW_ZH, runTone, STATE_ZH, STORAGE_PR_MERGE, type MergeMethod, type PrDetail } from "../../../agentgui/pr";
import { useGui } from "./ctx";
import { ago } from "./parts";

const RUN_ICON = { pass: <Check className="size-3.5 text-success" />, fail: <X className="size-3.5 text-destructive" />, pending: <CircleDashed className="size-3.5 text-warning" />, skip: <CircleMinus className="size-3.5 text-muted-foreground" /> };
const openUrl = (url: string) => void window.open(url, "_blank", "noopener");

// 照 t3code PullRequestDetailPanel: 标题, 状态, 检查, 评审 / 评论, 改动文件; 签出到本地, 标为就绪, 评审, 合并 (方式记在本机)
export function PrDetailView({ number, onBack, onChanged }: { number: number; onBack: () => void; onChanged: () => void }) {
  const { host, sid } = useGui();
  const c = useConn(host);
  const [pr, setPr] = useState<PrDetail | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState("");
  const [method, setMethod] = useState<MergeMethod>(mergeMethod);
  const [delBranch, setDelBranch] = useState(true);
  const [merging, setMerging] = useState(false);
  const [review, setReview] = useState("");
  const hx = useCallback(<T,>(m: string, p: object = {}) => c.c.hx<T>(m, { sid, number, ...p }, GIT_NET_TIMEOUT_MS), [c.c, sid, number]);
  const load = useCallback(() => void hx<PrDetail>("pr/view").then(setPr, (e: Error) => setErr(e.message)), [hx]);
  useEffect(load, [load]);
  const act = async (label: string, m: string, p: object = {}, done = `已${label}`) => {
    setBusy(label);
    try {
      await hx(m, p);
      toast.success(done);
      load();
      onChanged();
    } catch (e) {
      toast.error(`${label}失败: ${(e as Error).message}`);
      throw e;
    } finally {
      setBusy("");
    }
  };
  const pickMethod = (v: string) => {
    setMethod(v as MergeMethod);
    localStorage.setItem(STORAGE_PR_MERGE, v);
  };

  const head = (
    <div className="sticky top-0 z-10 flex items-center gap-1 border-b bg-background px-2 py-1.5">
      <Button size="xs" variant="ghost" onClick={onBack}>
        <ArrowLeft />
        全部 PR
      </Button>
      {pr && (
        <Button size="xs" variant="ghost" className="ml-auto text-muted-foreground" onClick={() => openUrl(pr.url)}>
          <ExternalLink />
          在 GitHub 打开
        </Button>
      )}
    </div>
  );
  if (err) return (<div>{head}<p role="alert" className="p-4 text-sm text-destructive">{err}</p></div>);
  if (!pr) return (<div>{head}<p className="p-4 text-sm text-muted-foreground">正在读取 PR #{number}…</p></div>);
  const [st, tone] = pr.draft && pr.state === "OPEN" ? ["草稿", "text-muted-foreground"] : (STATE_ZH[pr.state] ?? [pr.state, "text-muted-foreground"]);
  const open = pr.state === "OPEN";
  const mLabel = MERGE_METHODS.find((m) => m.value === method)?.label ?? method;
  const conflict = pr.mergeable === "CONFLICTING";
  return (
    <div className="flex min-h-full flex-col">
      {head}
      <div className="flex flex-col gap-3 p-3 text-sm">
        <div className="flex flex-col gap-1">
          <h3 className="text-base font-semibold leading-snug">
            {pr.title} <span className="font-normal text-muted-foreground">#{pr.number}</span>
          </h3>
          <div className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
            <span className={tone}>{st}</span>
            <span>{pr.author}</span>
            <span className="font-mono">{pr.head} → {pr.base}</span>
            <span>{pr.commits} 个提交</span>
            {pr.review && <span>{REVIEW_ZH[pr.review] ?? pr.review}</span>}
            {pr.updated > 0 && <span>{ago(pr.updated)}更新</span>}
          </div>
        </div>
        {open && (
          <div className="flex flex-wrap items-center gap-1.5">
            <div className="flex items-center" role="group" aria-label="合并">
              <Button size="sm" className="rounded-r-none" disabled={!!busy || pr.draft || conflict} title={conflict ? "有冲突, 先解决" : pr.draft ? "草稿不能合并, 先标为就绪" : undefined} onClick={() => setMerging(true)}>
                <GitMerge />
                {mLabel}
              </Button>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button size="sm" className="rounded-l-none border-l border-primary-foreground/20 px-1.5" aria-label="合并方式">
                    <ChevronDown />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start">
                  <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">合并方式 (记在本机)</DropdownMenuLabel>
                  <DropdownMenuRadioGroup value={method} onValueChange={pickMethod}>
                    {MERGE_METHODS.map((m) => (
                      <DropdownMenuRadioItem key={m.value} value={m.value}>
                        {m.label} <span className="ml-auto pl-3 text-xs text-muted-foreground">{m.description}</span>
                      </DropdownMenuRadioItem>
                    ))}
                  </DropdownMenuRadioGroup>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
            {pr.draft && (
              <Button size="sm" variant="outline" disabled={!!busy} onClick={() => void act("标为就绪", "pr/ready").catch(() => undefined)}>
                标为就绪
              </Button>
            )}
            <Button size="sm" variant="outline" disabled={!!busy} title="gh pr checkout, 会话目录切到这个 PR 的分支" onClick={() => void act("签出", "pr/checkout", {}, `已签出 ${pr.head}`).catch(() => undefined)}>
              <GitBranch />
              签出到本地
            </Button>
            {conflict && <span className="text-xs text-destructive">有冲突</span>}
          </div>
        )}
        <Section title={`检查 (${pr.runs.length})`}>
          {pr.runs.length === 0 ? <p className="text-xs text-muted-foreground">没有检查</p> : pr.runs.map((r, i) => (
            <button key={`${r.name}-${i}`} type="button" disabled={!r.url} onClick={() => openUrl(r.url)} className="flex w-full items-center gap-2 rounded px-1 py-0.5 text-left text-xs hover:bg-accent/50">
              {RUN_ICON[runTone(r.state)]}
              <span className="truncate">{r.name}</span>
            </button>
          ))}
        </Section>
        {pr.body.trim() && (
          <Section title="说明">
            <Markdown size="sm">{pr.body}</Markdown>
          </Section>
        )}
        <Section title={`改动文件 (${pr.files.length})`}>
          {pr.files.map((f) => (
            <div key={f.path} className="flex items-center gap-2 text-xs">
              <span className="min-w-0 flex-1 truncate font-mono" title={f.path}>{f.path}</span>
              <span className="num shrink-0"><span className="text-success">+{f.add}</span> <span className="text-destructive">-{f.del}</span></span>
            </div>
          ))}
        </Section>
        <Section title={`评审与评论 (${pr.reviews.length + pr.comments.length})`}>
          {[...pr.reviews.map((r) => ({ ...r, kind: REVIEW_ZH[r.state] ?? r.state })), ...pr.comments.map((x) => ({ ...x, kind: "评论" }))]
            .sort((a, b) => a.at - b.at)
            .map((x, i) => (
              <div key={i} className="flex flex-col gap-0.5 rounded-md border p-2 text-xs">
                <span className="text-muted-foreground">{x.author} · {x.kind}{x.at > 0 && ` · ${ago(x.at)}`}</span>
                {x.body && <p className="whitespace-pre-wrap break-words">{x.body}</p>}
              </div>
            ))}
          {open && (
            <div className="flex flex-col gap-1.5">
              <Textarea aria-label="评审内容" placeholder="写评审或评论 (批准可以不写)" value={review} onChange={(e) => setReview(e.target.value)} className="min-h-16 text-xs" />
              <div className="flex gap-1.5">
                {(["approve", "comment", "request_changes"] as const).map((ev) => (
                  <Button key={ev} size="xs" variant={ev === "approve" ? "default" : "outline"} disabled={!!busy || (ev !== "approve" && !review.trim())} onClick={() => void act({ approve: "批准", comment: "评论", request_changes: "要求修改" }[ev], "pr/review", { event: ev, body: review }).then(() => setReview(""), () => undefined)}>
                    {{ approve: "批准", comment: "评论", request_changes: "要求修改" }[ev]}
                  </Button>
                ))}
              </div>
            </div>
          )}
        </Section>
      </div>
      <ConfirmDialog
        open={merging}
        onOpenChange={setMerging}
        title={`合并 PR #${pr.number}?`}
        description={
          <span className="flex flex-col gap-2">
            <span>用 {mLabel} 把 {pr.head} 合进 {pr.base}。</span>
            <label className="flex items-center gap-2 text-foreground">
              <Checkbox checked={delBranch} onCheckedChange={(v) => setDelBranch(v === true)} />
              合并后删掉分支 {pr.head}
            </label>
          </span>
        }
        confirmLabel="合并"
        onConfirm={() => act("合并", "pr/merge", { method, deleteBranch: delBranch })}
      />
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-1.5" aria-label={title}>
      <h4 className="text-xs font-medium text-muted-foreground">{title}</h4>
      {children}
    </section>
  );
}
