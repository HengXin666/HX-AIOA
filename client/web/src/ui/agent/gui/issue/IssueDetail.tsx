import { Markdown } from "@hx/ui/agent";
import { Button } from "@hx/ui/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@hx/ui/ui/dropdown-menu";
import { Input } from "@hx/ui/ui/input";
import { Skeleton } from "@hx/ui/ui/skeleton";
import { Textarea } from "@hx/ui/ui/textarea";
import { ArrowLeft, Bot, ChevronDown, ExternalLink, MessageSquare, Pencil, Plus, RefreshCw, Tag, Users } from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import { useCallback, useEffect, useState, type ComponentProps, type ReactNode } from "react";
import { kitToast } from "../../../kit/feedback";
import { issuePrompt, kindOf, sessionsOf, STORAGE_NEW_ISSUE, STORAGE_NEW_TEXT, type IssueDetail, type IssueLabel } from "../../../../agentgui/issue";
import { useConn } from "../../../../agentgui/hooks";
import { clientPrompts } from "../../../../core/client-prompts";
import { STORAGE_NEW_CWD } from "../NewSession";
import { ago, guiLink, sessionLink } from "../parts";
import { IssueGlyph, IssueStatePill, LabelChip, People } from "./IssueGlyph";
import { NamePicker } from "./NamePicker";

type Call = <T>(m: string, p?: object) => Promise<T>;
const openUrl = (url: string) => void window.open(url, "_blank", "noopener");

// 照 t3code IssueDetailPanel: 标题 (可改), 状态 (关闭为完成 / 不打算做, 重新打开), 标签, 指派, 正文, 评论; 交给 Agent 开会话
export function IssueDetailView({ host, cwd, repo, number, call, labels, onBack, onChanged }: { host: string; cwd: string; repo: string; number: number; call: Call; labels: () => Promise<IssueLabel[]>; onBack?: () => void; onChanged: () => void }) {
  const c = useConn(host);
  const [it, setIt] = useState<IssueDetail | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState("");
  const [title, setTitle] = useState<string | null>(null);
  const [reply, setReply] = useState("");
  const load = useCallback(() => {
    setErr("");
    call<IssueDetail>("issue/view", { number }).then(setIt, (e: Error) => setErr(e.message));
  }, [call, number]);
  useEffect(() => {
    setIt(null);
    setTitle(null);
    setReply("");
    load();
  }, [load]);
  const act = async (label: string, m: string, p: object) => {
    setBusy(label);
    try {
      await call(m, { number, ...p });
      load();
      onChanged();
      return true;
    } catch (e) {
      kitToast.error(`${label}失败: ${(e as Error).message}`);
      return false;
    } finally {
      setBusy("");
    }
  };
  const toAgent = async () => {
    if (!it) return;
    let template: string;
    try {
      template = (await clientPrompts.load()).issue;
    } catch (e) {
      kitToast.error(`取会话模板失败: ${(e as Error).message}`);
      return;
    }
    localStorage.setItem(STORAGE_NEW_CWD, cwd);
    localStorage.setItem(STORAGE_NEW_TEXT, issuePrompt(template, it));
    localStorage.setItem(STORAGE_NEW_ISSUE, JSON.stringify({ repo, number: it.number, title: it.title, url: it.url }));
    location.hash = guiLink();
  };

  const head = (
    <div className="sticky top-0 z-10 flex items-center gap-1 border-b bg-background/95 px-2 py-1.5 backdrop-blur">
      {onBack && (
        <Button size="xs" variant="ghost" onClick={onBack}>
          <ArrowLeft />
          全部 issue
        </Button>
      )}
      <span className="num px-1 text-xs text-muted-foreground">#{number}</span>
      <div className="ml-auto flex items-center gap-1">
        <Button size="icon-xs" variant="ghost" aria-label="刷新这个 issue" onClick={load}>
          <RefreshCw />
        </Button>
        {it && (
          <Button size="xs" variant="ghost" className="text-muted-foreground" onClick={() => openUrl(it.url)}>
            <ExternalLink />
            在 GitHub 打开
          </Button>
        )}
      </div>
    </div>
  );
  if (err) return (<div>{head}<p role="alert" className="p-4 text-sm text-destructive">{err}</p></div>);
  if (!it) return (<div>{head}<DetailSkeleton /></div>);
  const kind = kindOf(it);
  const linked = sessionsOf(host, repo, it.number).map((sid) => c.sessions.find((s) => s.id === sid)).filter((s) => s !== undefined);
  const saveTitle = async () => {
    const t = (title ?? "").trim();
    if (t && t !== it.title && !(await act("改标题", "issue/edit", { title: t }))) return;
    setTitle(null);
  };
  const toggle = (k: "Labels" | "Assignees") => (v: string, on: boolean) => void act(k === "Labels" ? "改标签" : "改指派", "issue/edit", { [`${on ? "add" : "remove"}${k}`]: [v] });
  const comment = async (close: boolean) => {
    if (!reply.trim()) return;
    if (!(await act("评论", "issue/comment", { body: reply }))) return;
    setReply("");
    if (close) await act("关闭", "issue/state", { open: false, reason: "completed" });
  };

  return (
    <m.div key={it.number} initial={{ opacity: 0, x: 12 }} animate={{ opacity: 1, x: 0 }} className="flex min-h-full flex-col">
      {head}
      <div className="flex flex-col gap-4 p-4 text-sm">
        <div className="flex flex-col gap-2">
          {title === null ? (
            <h3 className="group flex items-start gap-1 text-lg font-semibold leading-snug">
              <span className="min-w-0 flex-1">{it.title}</span>
              <Button size="icon-xs" variant="ghost" className="mt-1 opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100" aria-label="改标题" onClick={() => setTitle(it.title)}>
                <Pencil />
              </Button>
            </h3>
          ) : (
            <Input autoFocus aria-label="Issue 标题" value={title} onChange={(e) => setTitle(e.target.value)} onBlur={() => void saveTitle()} onKeyDown={(e) => (e.key === "Enter" ? void saveTitle() : e.key === "Escape" && setTitle(null))} className="text-base font-semibold" />
          )}
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <StateMenu kind={kind} busy={busy === "改状态"} onPick={(p) => void act("改状态", "issue/state", p)} />
            <span>
              <b className="font-medium text-foreground">{it.author}</b> 提于 {ago(it.created)}前
            </span>
            {it.milestone && <span>· 里程碑 {it.milestone}</span>}
          </div>
        </div>

        <div className="grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-2 rounded-lg border bg-muted/30 p-3 text-xs">
          <Meta icon={<Tag className="size-3.5" />} label="标签">
            <AnimatePresence initial={false}>
              {it.labels.map((l) => (
                <m.span key={l.name} initial={{ opacity: 0, scale: 0.8 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.8 }}>
                  <LabelChip label={l} />
                </m.span>
              ))}
            </AnimatePresence>
            <NamePicker title="标签" load={async () => (await labels()).map((l) => ({ value: l.name, label: l.name, hint: l.desc, icon: <LabelChip label={{ ...l, name: "" }} /> }))} picked={it.labels.map((l) => l.name)} onToggle={toggle("Labels")} empty="仓库还没有标签" trigger={<AddButton label="改标签" />} />
          </Meta>
          <Meta icon={<Users className="size-3.5" />} label="指派">
            {it.assignees.length ? <People names={it.assignees} /> : <span className="text-muted-foreground">没人</span>}
            <span className="truncate text-muted-foreground">{it.assignees.join(", ")}</span>
            <NamePicker title="指派人" load={async () => (await call<{ people: string[] }>("issue/people")).people.map((p) => ({ value: p, label: p }))} picked={it.assignees} onToggle={toggle("Assignees")} trigger={<AddButton label="改指派" />} />
          </Meta>
          <Meta icon={<Bot className="size-3.5" />} label="会话">
            {linked.map((s) => (
              <a key={s.id} href={sessionLink(host, s.id)} className="max-w-48 truncate rounded-md border bg-background px-1.5 py-0.5 hover:border-primary hover:text-primary">
                {s.title}
              </a>
            ))}
            <Button size="xs" variant={linked.length ? "ghost" : "default"} onClick={() => void toAgent()} disabled={!it.open}>
              <Bot />
              交给 Agent 做
            </Button>
          </Meta>
        </div>

        <section aria-label="正文" className="min-w-0">
          {it.body.trim() ? <Markdown>{it.body}</Markdown> : <p className="text-muted-foreground italic">没有写描述。</p>}
        </section>

        <Thread items={it.thread} />

        <div className="flex flex-col gap-2 rounded-lg border p-2 focus-within:border-primary/60 focus-within:ring-2 focus-within:ring-primary/15">
          <Textarea aria-label="写评论" placeholder="写评论 (支持 Markdown), Ctrl+回车 发送" value={reply} onChange={(e) => setReply(e.target.value)} onKeyDown={(e) => e.key === "Enter" && (e.ctrlKey || e.metaKey) && void comment(false)} className="min-h-20 resize-y border-0 shadow-none focus-visible:ring-0" />
          <div className="flex items-center justify-end gap-2">
            {it.open && (
              <Button size="sm" variant="ghost" disabled={!reply.trim() || Boolean(busy)} onClick={() => void comment(true)}>
                <IssueGlyph kind="done" className="size-3.5" />
                评论并关闭
              </Button>
            )}
            <Button size="sm" disabled={!reply.trim() || Boolean(busy)} onClick={() => void comment(false)}>
              <MessageSquare />
              {busy === "评论" ? "正在发…" : "评论"}
            </Button>
          </div>
        </div>
      </div>
    </m.div>
  );
}

function StateMenu({ kind, busy, onPick }: { kind: ReturnType<typeof kindOf>; busy: boolean; onPick: (p: { open: boolean; reason?: string }) => void }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size="xs" variant="ghost" className="h-auto gap-0.5 p-0 hover:bg-transparent" aria-label="改状态" disabled={busy}>
          <IssueStatePill kind={kind} />
          <ChevronDown className="size-3 text-muted-foreground" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        {kind !== "open" && (
          <DropdownMenuItem onSelect={() => onPick({ open: true })}>
            <IssueGlyph kind="open" />
            重新打开
          </DropdownMenuItem>
        )}
        {kind !== "done" && (
          <DropdownMenuItem onSelect={() => onPick({ open: false, reason: "completed" })}>
            <IssueGlyph kind="done" />
            关闭: 已完成
          </DropdownMenuItem>
        )}
        {kind !== "dropped" && (
          <DropdownMenuItem onSelect={() => onPick({ open: false, reason: "not_planned" })}>
            <IssueGlyph kind="dropped" />
            关闭: 不打算做
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function Meta({ icon, label, children }: { icon: ReactNode; label: string; children: ReactNode }) {
  return (
    <>
      <span className="flex items-center gap-1.5 text-muted-foreground">
        {icon}
        {label}
      </span>
      <div className="flex min-w-0 flex-wrap items-center gap-1.5">{children}</div>
    </>
  );
}

const AddButton = ({ label, ...rest }: { label: string } & ComponentProps<typeof Button>) => (
  <Button size="icon-xs" variant="ghost" className="size-5 rounded-full border border-dashed text-muted-foreground hover:border-primary hover:text-primary" aria-label={label} {...rest}>
    <Plus className="size-3" />
  </Button>
);

/** 评论串: 左侧一条竖线把头像串起来 (SVG 描线动画), 每条评论是一张小卡片 */
function Thread({ items }: { items: IssueDetail["thread"] }) {
  if (!items.length) return null;
  return (
    <section aria-label="评论" className="relative flex flex-col gap-3 pl-8">
      <svg className="absolute top-2 bottom-2 left-3 w-px overflow-visible text-border" aria-hidden preserveAspectRatio="none" viewBox="0 0 1 100">
        <m.line x1="0.5" y1="0" x2="0.5" y2="100" stroke="currentColor" strokeWidth="2" vectorEffect="non-scaling-stroke" initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 0.5 }} />
      </svg>
      {items.map((cm, i) => (
        <m.article key={`${cm.at}-${i}`} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: Math.min(i, 8) * 0.04 }} className="relative rounded-lg border bg-card">
          <span className="absolute top-2 -left-8">
            <People names={[cm.author]} />
          </span>
          <header className="flex items-center gap-2 border-b bg-muted/40 px-3 py-1.5 text-xs text-muted-foreground">
            <b className="font-medium text-foreground">{cm.author}</b>
            <span>{ago(cm.at)}前</span>
          </header>
          <div className="min-w-0 px-3 py-2">
            <Markdown>{cm.body}</Markdown>
          </div>
        </m.article>
      ))}
    </section>
  );
}

function DetailSkeleton() {
  return (
    <div className="flex flex-col gap-3 p-4" aria-label="正在读取 issue">
      <Skeleton className="h-6 w-3/4" />
      <Skeleton className="h-4 w-1/3" />
      <Skeleton className="h-20" />
      <Skeleton className="h-4 w-5/6" />
      <Skeleton className="h-4 w-2/3" />
    </div>
  );
}
