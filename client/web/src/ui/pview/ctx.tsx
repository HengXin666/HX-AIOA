import type { ViewAction, ViewTime } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { ConfirmDialog } from "@hx/ui/ui/confirm-dialog";
import { createContext, useContext, useEffect, useState } from "react";
import { SECOND, timeText, type FormValues } from "../../core/pview-fmt";

// 插件界面 (#209) 的共享上下文: 动作交回 usePluginView, 时刻每秒走 (只有用到时刻的格子订阅它)
export type Act = (a: ViewAction, form?: FormValues) => Promise<boolean>;
export const ActCtx = createContext<Act>(async () => false);
export const NowCtx = createContext<number>(0);

export function useNowTicker(): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), SECOND);
    return () => clearInterval(id);
  }, []);
  return now;
}

export function TimeText({ t }: { t: ViewTime }) {
  const now = useContext(NowCtx);
  return <span className="tabular-nums">{timeText(t, now || Date.now())}</span>;
}

const VARIANT = { danger: "destructive", primary: "default" } as const;

/** 一个动作按钮: 写了 confirm 先弹确认; 执行中禁用。form 给了就把表单值一起带上。 */
export function ActionButton({ a, form, size = "sm", disabled }: { a: ViewAction; form?: () => FormValues; size?: "xs" | "sm"; disabled?: boolean }) {
  const act = useContext(ActCtx);
  const [busy, setBusy] = useState(false);
  const [ask, setAsk] = useState(false);
  const run = async () => {
    setBusy(true);
    try {
      await act(a, form?.());
    } finally {
      setBusy(false);
    }
  };
  const variant = VARIANT[a.tone as keyof typeof VARIANT] ?? "outline";
  return (
    <>
      <Button size={size} variant={variant} disabled={busy || disabled} onClick={() => (a.confirm ? setAsk(true) : void run())}>
        {a.label}
      </Button>
      {a.confirm && (
        <ConfirmDialog open={ask} onOpenChange={setAsk} title={a.label} description={a.confirm} confirmLabel={a.label} tone={a.tone === "danger" ? "destructive" : "default"} onConfirm={run} />
      )}
    </>
  );
}
