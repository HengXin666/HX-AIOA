import type { FlowConfirm, FlowConfirmState, FlowRunAct } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { Play, Square } from "lucide-react";
import { useState } from "react";
import { currentUser } from "../../core/auth";
import { actRun } from "../../core/flows";
import { KitAgentCard, kitToast, type KitTone } from "../kit";

// 工作流 "等我确认" 的卡 (#819, 界面部位 ui.chat.card.flow-confirm): 服务端切点 workflow.confirm.card 发, 放行后同 id 重发换状态
export const POINT_FLOW_CONFIRM = "ui.chat.card.flow-confirm";
const STATE: Record<FlowConfirmState, { label: string; tone: KitTone; live?: boolean }> = {
  waiting: { label: "等确认", tone: "warning", live: true },
  continued: { label: "已继续", tone: "success" },
  stopped: { label: "已停止", tone: "muted" },
};
const DONE: Record<Exclude<FlowConfirmState, "waiting">, string> = { continued: "点了继续", stopped: "停止了这次运行" };

export function FlowConfirmCardView({ run, confirm }: { run: string; confirm: FlowConfirm }) {
  const [busy, setBusy] = useState(false);
  const mine = currentUser()?.id === confirm.owner;
  const act = async (a: FlowRunAct) => {
    setBusy(true);
    try {
      await actRun(run, a);
      kitToast.success(a === "continue" ? "已继续, 工作流往下走" : "已停止这次运行");
    } catch (e) {
      kitToast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  const s = confirm.state;
  const waiting = s === "waiting";
  const line = s === "waiting" ? (mine ? "看过后点 继续, 不往下走点 停止" : `等 ${confirm.ownerName} 点 继续 或 停止`) : `${confirm.byName ?? confirm.ownerName} ${DONE[s]}`;
  return (
    <div className="w-[28rem] max-w-full" data-point={POINT_FLOW_CONFIRM} data-flow-confirm={confirm.state}>
      <KitAgentCard
        title={`等 ${confirm.ownerName} 确认`}
        state={STATE[confirm.state]}
        body={
          <>
            {confirm.text && <p className="text-sm whitespace-pre-wrap break-words">{confirm.text}</p>}
            <p className="text-xs text-sem-text-muted">{line}</p>
            {waiting && mine && (
              <span className="flex gap-2">
                <Button size="sm" disabled={busy} onClick={() => void act("continue")} data-testid="flow-confirm-continue">
                  <Play />
                  继续
                </Button>
                <Button size="sm" variant="outline" disabled={busy} onClick={() => void act("stop")} data-testid="flow-confirm-stop">
                  <Square />
                  停止
                </Button>
              </span>
            )}
          </>
        }
      />
    </div>
  );
}
