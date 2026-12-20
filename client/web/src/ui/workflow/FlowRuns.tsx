import { flowRunOpen, type FlowRun } from "@hx-aioa/protocol";
import { Badge } from "@hx/ui/ui/badge";
import { Button } from "@hx/ui/ui/button";
import { useState } from "react";
import { nav } from "../../app/router";
import { actRun } from "../../core/flows";
import { KitOverlay, KitQuiet, KitRow, KitRowGroup, kitToast } from "../kit";
import { FLOW_POINT, RUN_BADGE, RUN_TEXT, STEP_TEXT, TRIGGER_TEXT, took, when } from "./flow-model";

// 运行记录抽屉 (#819): 每次运行一段, 每步谁做, 状态, 耗时; 点一步跳到群里那条; 开着的运行可 停止, 停在确认的可 继续
const OUTPUT_SHOWN = 120;

function Run({ r, canEdit, onChange }: { r: FlowRun; canEdit: boolean; onChange: (r: FlowRun) => void }) {
  const [busy, setBusy] = useState(false);
  const act = (what: "stop" | "continue") => {
    setBusy(true);
    actRun(r.id, what).then(
      (next) => (setBusy(false), onChange(next)),
      (e: unknown) => (setBusy(false), kitToast.error(e instanceof Error ? e.message : String(e))),
    );
  };
  const jump = (seq?: number) => (seq ? () => nav("chat", r.channel, String(seq)) : undefined);
  return (
    <section className="flex flex-col gap-2" data-testid="flow-run">
      <div className="flex items-center gap-2">
        <Badge variant={RUN_BADGE[r.state]}>{RUN_TEXT[r.state]}</Badge>
        <span className="min-w-0 flex-1 truncate text-sm">
          {TRIGGER_TEXT[r.trigger.mode]} · {when(r.at)}
          {r.end ? ` · ${took(r.at, r.end)}` : ""}
        </span>
        {canEdit && r.state === "waiting" && (
          <Button size="xs" disabled={busy} onClick={() => act("continue")}>
            继续
          </Button>
        )}
        {canEdit && flowRunOpen(r) && (
          <Button size="xs" variant="outline" disabled={busy} onClick={() => act("stop")}>
            停止
          </Button>
        )}
      </div>
      {r.note && <p className="text-xs text-muted-foreground">{r.note}</p>}
      <KitRowGroup empty={<span className="px-3 text-xs text-muted-foreground">没有走到任何节点</span>}>
        {r.steps.map((s, i) => (
          <KitRow
            key={`${s.node}-${i}`}
            size="sm"
            title={s.title}
            sub={[s.output ? s.output.replace(/\s+/g, " ").slice(0, OUTPUT_SHOWN) : "", s.note ?? ""].filter(Boolean).join(" · ") || undefined}
            value={<span className="text-xs text-muted-foreground tabular-nums">{took(s.at, s.end)}</span>}
            badges={[{ text: STEP_TEXT[s.state], tone: s.state === "failed" ? "danger" : s.state === "done" ? "success" : "primary" }]}
            onOpen={jump(s.seq)}
            arrow={!!s.seq}
          />
        ))}
      </KitRowGroup>
    </section>
  );
}

export function FlowRuns({ open, onClose, runs, canEdit, onChange }: { open: boolean; onClose: () => void; runs: FlowRun[]; canEdit: boolean; onChange: (r: FlowRun) => void }) {
  return (
    <KitOverlay open={open} onClose={onClose} kind="drawer" size="lg" title="运行记录" description="每步谁做, 状态与耗时; 点一步跳到群里那条" testId="flow-runs">
      <div className="flex flex-col gap-5" data-point={FLOW_POINT.runs}>
        {runs.length ? runs.map((r) => <Run key={r.id} r={r} canEdit={canEdit} onChange={onChange} />) : <KitQuiet hint="点 运行 跑一次, 群里会一步步出现">还没运行过</KitQuiet>}
      </div>
    </KitOverlay>
  );
}
