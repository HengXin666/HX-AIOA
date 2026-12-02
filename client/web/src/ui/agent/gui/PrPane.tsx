import { Button } from "@hx/ui/ui/button";
import { Input } from "@hx/ui/ui/input";
import { GitPullRequest, GitPullRequestDraft, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { GIT_NET_TIMEOUT_MS } from "../../../agentgui/constants";
import { useConn } from "../../../agentgui/hooks";
import { checksText, PR_STATES, STATE_ZH, REVIEW_ZH, type PrRow, type PrState } from "../../../agentgui/pr";
import { useGui } from "./ctx";
import { ago } from "./parts";
import { PrDetailView } from "./PrDetail";

const SEARCH_MS = 400;

// 照 t3code PullRequestsPage: 右栏 PR 页, 当前会话仓库的 PR (gh), 按状态筛, 搜索; 点开看详情 (检查, 评审, 合并)
export function PrPane() {
  const { host, sid } = useGui();
  const c = useConn(host);
  const [state, setState] = useState<PrState>("open");
  const [q, setQ] = useState("");
  const [list, setList] = useState<PrRow[] | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<number | null>(null);
  const on = c.state === "ready" && Boolean(c.caps?.pr);
  const load = useCallback(() => {
    if (!on) return;
    setBusy(true);
    setErr("");
    c.c
      .hx<{ list: PrRow[] }>("pr/list", { sid, state, ...(q.trim() ? { search: q.trim() } : {}) }, GIT_NET_TIMEOUT_MS)
      .then((r) => setList(r.list), (e: Error) => setErr(e.message))
      .finally(() => setBusy(false));
  }, [on, c.c, sid, state, q]);
  useEffect(() => {
    const t = setTimeout(load, SEARCH_MS);
    return () => clearTimeout(t);
  }, [load]);

  if (!on) return <p className="p-4 text-sm text-muted-foreground">{c.state === "ready" ? "探针版本旧, 重装后可看 PR" : "正在连接主机"}</p>;
  if (open !== null) return <PrDetailView number={open} onBack={() => setOpen(null)} onChanged={load} />;
  return (
    <div className="flex min-h-full flex-col">
      <div className="sticky top-0 z-10 flex flex-col gap-2 border-b bg-background p-2">
        <div className="flex items-center gap-1" role="radiogroup" aria-label="PR 状态">
          {PR_STATES.map((s) => (
            <Button key={s.value} size="xs" variant={state === s.value ? "secondary" : "ghost"} role="radio" aria-checked={state === s.value} onClick={() => setState(s.value)}>
              {s.label}
            </Button>
          ))}
          <Button size="icon-xs" variant="ghost" className="ml-auto text-muted-foreground" aria-label="刷新 PR 列表" disabled={busy} onClick={load}>
            <RefreshCw className={busy ? "animate-spin" : undefined} />
          </Button>
        </div>
        <Input aria-label="搜索 PR" placeholder="搜索标题, 作者, 分支 (gh 搜索语法)" value={q} onChange={(e) => setQ(e.target.value)} className="h-8" />
      </div>
      {err ? (
        <p role="alert" className="p-4 text-sm text-destructive">
          {err}
        </p>
      ) : !list ? (
        <p className="p-4 text-sm text-muted-foreground">正在读取 PR…</p>
      ) : list.length === 0 ? (
        <p className="p-4 text-sm text-muted-foreground">没有{PR_STATES.find((s) => s.value === state)?.label}的 PR</p>
      ) : (
        <ul className="flex flex-col" aria-label="PR 列表">
          {list.map((pr) => (
            <li key={pr.number}>
              <PrItem pr={pr} onOpen={() => setOpen(pr.number)} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function PrItem({ pr, onOpen }: { pr: PrRow; onOpen: () => void }) {
  const ck = checksText(pr.checks);
  const [st, tone] = pr.draft && pr.state === "OPEN" ? ["草稿", "text-muted-foreground"] : (STATE_ZH[pr.state] ?? [pr.state, "text-muted-foreground"]);
  const Icon = pr.draft ? GitPullRequestDraft : GitPullRequest;
  return (
    <Button variant="ghost" onClick={onOpen} className="h-auto w-full items-start justify-start gap-2 whitespace-normal rounded-none border-b px-3 py-2 text-left font-normal" aria-label={`PR #${pr.number} ${pr.title}`}>
      <Icon className={`mt-0.5 size-4 shrink-0 ${tone}`} />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="truncate text-sm font-medium">{pr.title}</span>
        <span className="flex min-w-0 flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
          <span>#{pr.number}</span>
          <span className={tone}>{st}</span>
          <span className="truncate">{pr.author}</span>
          <span className="truncate font-mono">
            {pr.head} → {pr.base}
          </span>
          {ck && <span className={ck.tone}>检查 {ck.text}</span>}
          {pr.review && <span>{REVIEW_ZH[pr.review] ?? pr.review}</span>}
          <span className="num">
            <span className="text-success">+{pr.adds}</span> <span className="text-destructive">-{pr.dels}</span>
          </span>
          {pr.updated > 0 && <span>{ago(pr.updated)}前</span>}
        </span>
      </span>
    </Button>
  );
}
