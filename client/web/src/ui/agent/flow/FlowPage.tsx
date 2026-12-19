import { PATH_WORKFLOW_RUNS, type WfRun, type WfRunsResp } from "@hx-aioa/protocol";
import { Badge } from "@hx/ui/ui/badge";
import { useEffect, useState } from "react";
import { api } from "../../../core/auth";
import { KitLoading, KitQuiet } from "../../kit";
import { PageHeader } from "../../kit/Panes";
import { FlowGraph } from "./FlowGraph";
import { ROUTE_TEXT, STATE_TEXT, runState, stageStates } from "./flow-model";

// 云 Agent 工作流 (#768 #806): 阶段图 + 评审节点的每次运行; 启用要在仓库配评审 Agent 与签名密钥
const TONE = { pass: "default", changes: "destructive", failed: "destructive", going: "secondary", idle: "outline", off: "outline" } as const;
const when = (at: number) => new Date(at).toLocaleString("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });

function RunRow({ r }: { r: WfRun }) {
  const s = runState(r);
  return (
    <a href={r.url} target="_blank" rel="noreferrer" className="group flex items-center gap-3 rounded-lg px-3 py-2.5 hover:bg-muted" data-testid="flow-run">
      <Badge variant={TONE[s]} className={s === "pass" ? "bg-sem-success text-white" : undefined}>{STATE_TEXT[s]}</Badge>
      <span className="min-w-0 flex-1 truncate text-sm group-hover:underline">
        #{r.number} {r.title}
      </span>
      <span className="shrink-0 text-xs text-muted-foreground">
        {r.name} · {r.sha.slice(0, 7)}
        {r.route ? ` · ${ROUTE_TEXT[r.route]}` : ""} · {when(r.at)}
      </span>
    </a>
  );
}

export default function FlowPage() {
  const [data, setData] = useState<WfRunsResp | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    api<WfRunsResp>(PATH_WORKFLOW_RUNS).then(setData, (e: unknown) => setErr(e instanceof Error ? e.message : String(e)));
  }, []);
  const runs = data?.runs ?? [];
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
      <PageHeader title="工作流" />
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-4 p-4">
        <p className="text-sm text-muted-foreground">PR 打开或更新时, 自动新开一个云 Agent 会话做独立评审, 只看需求原话和改动, 结论贴回 PR; 需改退回作者修, 第 3 次需改告警到群。其余阶段还没接上。</p>
        {data && !data.enabled && (
          <KitQuiet hint="仓库还没配评审用的云 Agent 与签名密钥, PR 来了不会触发评审。">评审节点还没启用</KitQuiet>
        )}
        <FlowGraph states={stageStates(runs)} />
        <section className="flex flex-col gap-1">
          <h2 className="px-3 text-sm font-medium">最近的评审</h2>
          {!data && !err && <KitLoading />}
          {err && <p className="px-3 text-sm text-destructive">读不到运行记录: {err}</p>}
          {data && runs.length === 0 && <p className="px-3 text-sm text-muted-foreground">还没有运行过</p>}
          {runs.map((r) => (
            <RunRow key={r.key} r={r} />
          ))}
        </section>
      </div>
    </div>
  );
}
