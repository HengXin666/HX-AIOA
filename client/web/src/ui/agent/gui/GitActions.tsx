import type { AgGitBranches, AgGitCommitResult, AgGitPr, AgGitPrInfo, AgGitPrResult, AgGitPushResult, AgGitStatus } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { Checkbox } from "@hx/ui/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@hx/ui/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuShortcut, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger } from "@hx/ui/ui/dropdown-menu";
import { Input } from "@hx/ui/ui/input";
import { Textarea } from "@hx/ui/ui/textarea";
import { Check, ChevronDown, Code2, Download, GitBranch, GitBranchPlus, GitCommitHorizontal, GitCompare, GitPullRequest, SquareTerminal, Upload } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { GIT_NET_TIMEOUT_MS, TXT_NEED_GIT_WRITE, TXT_NO_REMOTE } from "../../../agentgui/constants";
import { prDraft } from "../../../agentgui/changes";
import { useConn } from "../../../agentgui/hooks";
import { useGui } from "./ctx";

type Props = { host: string; sid: string; branch?: string; adds?: number; dels?: number; narrow: boolean; terminal: boolean; onTerminal: () => void };
type Dlg = null | "commit" | "pr" | "branch";
type PrReq = { title: string; body: string; base: string; draft: boolean };

// gh 的 PR 状态 (照 t3code pullRequestPresentation): 中文名与颜色
const PR_STATE: Record<string, [string, string]> = { OPEN: ["已打开", "text-success"], MERGED: ["已合并", "text-info"], CLOSED: ["已关闭", "text-destructive"] };
const prLabel = (pr: AgGitPr) => (pr.draft && pr.state === "OPEN" ? "草稿" : (PR_STATE[pr.state]?.[0] ?? pr.state));
const prTone = (pr: AgGitPr) => (pr.draft && pr.state === "OPEN" ? "text-muted-foreground" : (PR_STATE[pr.state]?.[1] ?? "text-muted-foreground"));
const openUrl = (url: string) => void window.open(url, "_blank", "noopener");

// 照 t3code GitActionsControl: 分支 + 改动; 提交 (可连推送 / 建 PR), 推送, 拉取 (只快进), 建 PR, 切换 / 新建分支, 在编辑器打开
// 能不能点按 git/status 算 (有改动才能提交, 领先才能推, 落后才能拉), 点不了的写明原因
export function GitActions({ host, sid, branch, adds = 0, dels = 0, narrow, terminal, onTerminal }: Props) {
  const { openRight, cmd } = useGui();
  const c = useConn(host);
  const [st, setSt] = useState<AgGitStatus | null>(null);
  const [brs, setBrs] = useState<AgGitBranches | null>(null);
  const [busy, setBusy] = useState("");
  const [dlg, setDlg] = useState<Dlg>(null);
  // 建 PR 预填与已有 PR (旧探针没有 git/prinfo: 留 null, 照旧可建)
  const [info, setInfo] = useState<AgGitPrInfo | null>(null);
  const can = c.state === "ready" && Boolean(c.caps?.git);
  const hx = <T,>(m: string, p: object = {}, t?: number) => c.c.hx<T>(m, { sid, ...p }, t);
  const loadPr = () => void hx<AgGitPrInfo>("git/prinfo", {}, GIT_NET_TIMEOUT_MS).then(setInfo, () => setInfo(null));
  const refresh = () => {
    if (!can) return;
    void hx<AgGitStatus>("git/status").then(setSt, () => setSt(null));
    void hx<AgGitBranches>("git/branches").then(setBrs, () => setBrs(null));
    loadPr();
  };
  // 进会话就取一次 PR 状态, 顶栏按钮上显示
  useEffect(() => {
    setInfo(null);
    if (can) loadPr();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [can, sid, branch]);
  const title = c.sessions.find((x) => x.id === sid)?.title;
  const pr = info?.pr ?? null;
  // mod+shift+g: 打开 git 菜单选分支 (t3code 选分支)
  const [menu, setMenu] = useState(false);
  useEffect(() => cmd.on((k) => k === "git.branchPicker" && (setMenu(true), refresh())), [cmd]); // eslint-disable-line react-hooks/exhaustive-deps
  // mod+shift+k: 复制当前分支 PR 号 (t3code pullRequest.copyNumber)
  useEffect(() => cmd.on((k) => k === "pullRequest.copyNumber" && (pr ? void navigator.clipboard.writeText(`#${pr.number}`).then(() => toast.success(`已复制 #${pr.number}`)) : toast.info("当前分支没有 PR"))), [cmd, pr]);
  // 跑一个 git 动作: 期间整组禁用, 结果用 toast 报, 之后刷新状态
  const run = async <T,>(label: string, fn: () => Promise<T>, done: (r: T) => string, link?: (r: T) => string | undefined) => {
    setBusy(label);
    try {
      const r = await fn();
      const url = link?.(r);
      toast.success(done(r), url ? { action: { label: "打开", onClick: () => openUrl(url) } } : undefined);
      return r;
    } catch (e) {
      toast.error(`${label}失败: ${(e as Error).message}`);
      throw e;
    } finally {
      setBusy("");
      refresh();
    }
  };
  const push = () => run("推送", () => hx<AgGitPushResult>("git/push", {}, GIT_NET_TIMEOUT_MS), (r) => `已推送到 ${r.upstream}`);
  const createPr = (q: Partial<PrReq> = {}) => run("创建 PR", () => hx<AgGitPrResult>("git/pr", q, GIT_NET_TIMEOUT_MS), (r) => (r.existing ? "这个分支已有 PR" : "已创建 PR"), (r) => r.url);
  const commit = async (message: string, then: "" | "push" | "pr") => {
    await run("提交", () => hx<AgGitCommitResult>("git/commit", { message, all: true }), (r) => `已提交 ${r.sha.slice(0, 7)} ${r.subject}`);
    if (then === "push") await push();
    if (then === "pr") await createPr(prDraft(info?.commits ?? [], title));
  };
  const checkout = (name: string, create = false, remote = false) => run("切换分支", () => hx<AgGitBranches>("git/checkout", { branch: name, create, remote }), (r) => `已切到 ${r.current ?? name}`);

  const files = st?.files.length ?? 0;
  const ahead = st?.ahead ?? 0;
  const behind = st?.behind ?? 0;
  const noUpstream = Boolean(st && !st.upstream);
  // 旧探针不带 remotes (undefined), 照旧可点
  const noRemote = st?.remotes === 0;
  const why = {
    commit: !files ? "没有改动" : "",
    push: noRemote ? TXT_NO_REMOTE : behind > 0 ? "落后上游, 先拉取" : !ahead && !noUpstream ? "没有要推送的提交" : "",
    pull: noRemote ? TXT_NO_REMOTE : !st?.upstream ? "没有上游分支" : !behind ? "已是最新" : "",
    pr: noRemote ? TXT_NO_REMOTE : info && !info.gh ? "主机上没有 gh" : behind > 0 ? "落后上游, 先拉取" : "",
  };
  const cur = st?.branch ?? branch;
  const item = (label: string, icon: ReactNode, reason: string, onSelect: () => void) => (
    <DropdownMenuItem disabled={!can || Boolean(busy) || Boolean(reason)} onSelect={onSelect} title={reason || undefined}>
      {icon}
      {label}
      {reason && can && <span className="ml-auto pl-3 text-xs text-muted-foreground">{reason}</span>}
    </DropdownMenuItem>
  );
  const local = brs?.branches.filter((b) => !b.remote) ?? [];
  const remote = brs?.branches.filter((b) => b.remote && !local.some((l) => b.name.endsWith(`/${l.name}`))) ?? [];

  return (
    <>
      <DropdownMenu open={menu} onOpenChange={(o) => (setMenu(o), o && refresh())}>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" size="sm" className="h-8 min-w-0 max-w-48 gap-1.5 px-2.5 text-[13px]" aria-label="git 操作">
            <GitBranch />
            {!narrow && <span className="truncate">{cur || "分支"}</span>}
            {pr && (
              <span className={`flex shrink-0 items-center gap-0.5 text-xs ${prTone(pr)}`} title={`PR #${pr.number} ${prLabel(pr)}`}>
                <GitPullRequest className="size-3.5" />#{pr.number}
              </span>
            )}
            {(adds > 0 || dels > 0) && !narrow && (
              <span className="num shrink-0 text-xs">
                <span className="text-success">+{adds}</span> <span className="text-destructive">-{dels}</span>
              </span>
            )}
            <ChevronDown className="text-muted-foreground" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-72">
          <DropdownMenuLabel className="truncate text-xs font-normal text-muted-foreground">
            {cur ? `当前分支 ${cur}` : "未取到分支"}
            {st?.upstream ? ` · ${st.upstream}` : st ? " · 无上游" : ""}
            {ahead > 0 && ` ↑${ahead}`}
            {behind > 0 && ` ↓${behind}`}
            {busy && ` · ${busy}中`}
          </DropdownMenuLabel>
          <DropdownMenuItem onSelect={() => openRight("changes")}>
            <GitCompare />
            查看改动{files > 0 && ` (${files})`}
            <DropdownMenuShortcut>Ctrl D</DropdownMenuShortcut>
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={onTerminal}>
            <SquareTerminal />
            {terminal ? "收起终端" : "终端"}
            <DropdownMenuShortcut>Ctrl J</DropdownMenuShortcut>
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          {item("提交…", <GitCommitHorizontal />, why.commit, () => setDlg("commit"))}
          {item("推送", <Upload />, why.push, () => void push().catch(() => undefined))}
          {item("拉取", <Download />, why.pull, () => void run("拉取", () => hx<{ log: string }>("git/pull", {}, GIT_NET_TIMEOUT_MS), () => "已拉取").catch(() => undefined))}
          {pr && (
            <DropdownMenuItem onSelect={() => openUrl(pr.url)} title={pr.title}>
              <GitPullRequest className={prTone(pr)} />
              <span className="truncate">PR #{pr.number} {pr.title}</span>
              <span className={`ml-auto shrink-0 whitespace-nowrap pl-3 text-xs ${prTone(pr)}`}>{prLabel(pr)}</span>
            </DropdownMenuItem>
          )}
          {pr?.state !== "OPEN" && item("创建 PR…", <GitPullRequest />, why.pr, () => setDlg("pr"))}
          <DropdownMenuItem onSelect={() => openRight("prs")} disabled={!c.caps?.pr}>
            <GitPullRequest />
            全部 PR
          </DropdownMenuItem>
          <DropdownMenuSub>
            <DropdownMenuSubTrigger disabled={!can || Boolean(busy)}>
              <GitBranch />
              切换分支
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent className="max-h-80 min-w-52 overflow-y-auto">
              <DropdownMenuItem onSelect={() => setDlg("branch")}>
                <GitBranchPlus />
                新建分支…
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              {local.map((b) => (
                <DropdownMenuItem key={b.name} disabled={b.current} onSelect={() => void checkout(b.name).catch(() => undefined)}>
                  {b.current ? <Check /> : <GitBranch />}
                  <span className="truncate">{b.name}</span>
                </DropdownMenuItem>
              ))}
              {remote.length > 0 && <DropdownMenuLabel className="text-xs text-muted-foreground">远端</DropdownMenuLabel>}
              {remote.map((b) => (
                <DropdownMenuItem key={b.name} onSelect={() => void checkout(b.name, false, true).catch(() => undefined)}>
                  <GitBranch />
                  <span className="truncate">{b.name}</span>
                </DropdownMenuItem>
              ))}
              {!brs && <p className="px-2 py-1.5 text-xs text-muted-foreground">读取中</p>}
            </DropdownMenuSubContent>
          </DropdownMenuSub>
          {item("在编辑器打开", <Code2 />, "", () => void run("打开编辑器", () => hx<{ editor: string }>("editor/open"), (r) => `已在主机上用 ${r.editor} 打开`).catch(() => undefined))}
          {!can && <p className="px-2 py-1.5 text-xs text-muted-foreground">{c.state !== "ready" ? "未连上主机" : TXT_NEED_GIT_WRITE}</p>}
        </DropdownMenuContent>
      </DropdownMenu>
      {dlg === "commit" && <CommitDialog files={files} canPush={!why.pr} onClose={() => setDlg(null)} onCommit={commit} />}
      {dlg === "pr" && <PrDialog info={info} title={title} onClose={() => setDlg(null)} onCreate={createPr} />}
      {dlg === "branch" && <BranchDialog onClose={() => setDlg(null)} onCreate={(n) => checkout(n, true)} />}
    </>
  );
}

function useSubmit(fn: () => Promise<unknown>, onClose: () => void) {
  const [busy, setBusy] = useState(false);
  return {
    busy,
    go: () => {
      if (busy) return;
      setBusy(true);
      fn().then(onClose, () => setBusy(false));
    },
  };
}

function CommitDialog({ files, canPush, onClose, onCommit }: { files: number; canPush: boolean; onClose: () => void; onCommit: (m: string, then: "" | "push" | "pr") => Promise<unknown> }) {
  const [msg, setMsg] = useState("");
  const [then, setThen] = useState<"" | "push" | "pr">("");
  const s = useSubmit(() => onCommit(msg.trim(), then), onClose);
  return (
    <Dialog open onOpenChange={(o) => !o && !s.busy && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>提交</DialogTitle>
          <DialogDescription>全部 {files} 个改动 (含未跟踪文件) 一起提交。</DialogDescription>
        </DialogHeader>
        <Textarea autoFocus value={msg} onChange={(e) => setMsg(e.target.value)} placeholder="提交说明" aria-label="提交说明" rows={4} onKeyDown={(e) => (e.ctrlKey || e.metaKey) && e.key === "Enter" && msg.trim() && s.go()} />
        <div className="flex flex-col gap-2 text-sm">
          {(["push", "pr"] as const).map((k) => (
            <label key={k} className="flex items-center gap-2">
              <Checkbox checked={then === k} disabled={!canPush} onCheckedChange={(v) => setThen(v ? k : "")} />
              {k === "push" ? "提交后推送" : "提交后推送并创建 PR"}
            </label>
          ))}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose} disabled={s.busy}>
            取消
          </Button>
          <Button onClick={s.go} disabled={s.busy || !msg.trim()}>
            {s.busy ? "提交中" : then === "push" ? "提交并推送" : then === "pr" ? "提交, 推送并建 PR" : "提交"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// 照 t3code PullRequestComposer: 标题 / 说明按会话与提交预填, 可改基分支, 可建草稿
function PrDialog({ info, title: sessionTitle, onClose, onCreate }: { info: AgGitPrInfo | null; title?: string; onClose: () => void; onCreate: (q: PrReq) => Promise<unknown> }) {
  const draft0 = prDraft(info?.commits ?? [], sessionTitle);
  const [title, setTitle] = useState(draft0.title);
  const [body, setBody] = useState(draft0.body);
  const [base, setBase] = useState(info?.base ?? "");
  const [draft, setDraft] = useState(false);
  const s = useSubmit(() => onCreate({ title: title.trim(), body, base: base.trim(), draft }), onClose);
  const n = info?.commits.length ?? 0;
  return (
    <Dialog open onOpenChange={(o) => !o && !s.busy && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>创建 PR</DialogTitle>
          <DialogDescription>
            {info ? `从 ${info.branch} 合到 ${base || "默认分支"}, ${n ? `共 ${n} 个提交` : "还没有新提交"}。` : ""}用主机上的 gh 创建; 标题留空就按提交自动填, 没推送的会先推送。
          </DialogDescription>
        </DialogHeader>
        <Input autoFocus value={title} onChange={(e) => setTitle(e.target.value)} placeholder="标题 (可留空)" aria-label="PR 标题" />
        <Textarea value={body} onChange={(e) => setBody(e.target.value)} placeholder="说明 (可留空)" aria-label="PR 说明" rows={6} disabled={!title.trim()} />
        <div className="flex items-center gap-3 text-sm">
          <Input value={base} onChange={(e) => setBase(e.target.value)} placeholder="基分支 (留空用仓库默认)" aria-label="基分支" className="h-8 flex-1" />
          <label className="flex shrink-0 items-center gap-2">
            <Checkbox checked={draft} onCheckedChange={(v) => setDraft(Boolean(v))} />
            草稿
          </label>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose} disabled={s.busy}>
            取消
          </Button>
          <Button onClick={s.go} disabled={s.busy}>
            {s.busy ? "创建中" : draft ? "创建草稿 PR" : "创建 PR"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function BranchDialog({ onClose, onCreate }: { onClose: () => void; onCreate: (name: string) => Promise<unknown> }) {
  const [name, setName] = useState("");
  const s = useSubmit(() => onCreate(name.trim()), onClose);
  return (
    <Dialog open onOpenChange={(o) => !o && !s.busy && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>新建分支</DialogTitle>
          <DialogDescription>从当前提交新建并切过去, 未提交的改动跟着带过去。</DialogDescription>
        </DialogHeader>
        <Input autoFocus value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && !e.nativeEvent.isComposing && name.trim() && s.go()} placeholder="分支名, 如 feat/tree" aria-label="分支名" />
        <DialogFooter>
          <Button variant="ghost" onClick={onClose} disabled={s.busy}>
            取消
          </Button>
          <Button onClick={s.go} disabled={s.busy || !name.trim()}>
            {s.busy ? "创建中" : "新建并切换"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
