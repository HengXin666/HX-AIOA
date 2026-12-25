import { confirmParts, type ViewAction, type ViewTime } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { createContext, useContext, useEffect, useState } from "react";
import { SECOND, timeText, type FormValues } from "../../core/pview-fmt";
import { Puzzle } from "lucide-react";
import { KitConfirm } from "../kit";
import { NavIcon } from "../shell/NavIcon";

// 插件界面 (#209) 的共享上下文: 动作交回 usePluginView, 时刻每秒走 (只有用到时刻的格子订阅它)
export type Act = (a: ViewAction, form?: FormValues) => Promise<boolean>;
export const ActCtx = createContext<Act>(async () => false);
export const NowCtx = createContext<number>(0);
// 宿主接管条目里的链接与图片 (信息流详情经切点 ui.feed.open, #666): 返回 true 表示已处理; 不给时链接照常开新标签页, 图片由 KitMedia 看大图
export type PvOpen = (t: { kind: "link" | "image"; url: string; label?: string }) => boolean;
export const OpenCtx = createContext<PvOpen | null>(null);
// 依赖流点行与看板点卡 (#1160, #1309): 宿主接管时返回 true (待办页打开自己的详情, 切点 ui.todo.flow.open); 不接管才回到插件的 open 动作
export type FlowOpen = (id: string) => boolean;
export const FlowOpenCtx = createContext<FlowOpen | null>(null);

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

const VARIANT = { primary: "default" } as const;
// 危险动作入口是红字中性按钮, 实心红只在确认键上 (patterns/confirm.md 第 5, 8 条)
const DANGER_TEXT = "text-sem-danger";

/** 一个动作按钮: 写了 confirm 先弹确认 (问句是标题, 其余是后果); 执行中禁用。form 给了就把表单值一起带上; quiet 是常显在行尾的中性小按钮, 红色只在确认键上 (#612)。 */
const ICON_SIZE = { xs: "size-3", sm: "size-3.5" } as const;

export function ActionButton({ a, form, size = "sm", disabled, quiet }: { a: ViewAction; form?: () => FormValues; size?: "xs" | "sm"; disabled?: boolean; quiet?: boolean }) {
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
  const variant = quiet ? "outline" : (VARIANT[a.tone as keyof typeof VARIANT] ?? "outline");
  const ask2 = a.confirm ? confirmParts(a.confirm, a.label) : null;
  return (
    <>
      <Button size={size} variant={variant} className={a.tone === "danger" && !quiet ? DANGER_TEXT : undefined} disabled={busy || disabled} onClick={() => (a.confirm ? setAsk(true) : void run())}>
        {a.icon && <NavIcon icon={a.icon} fallback={Puzzle} className={ICON_SIZE[size]} />}
        {a.label}
      </Button>
      {ask2 && <KitConfirm open={ask} onOpenChange={setAsk} title={ask2.title} description={ask2.description} action={a.label} danger={a.tone === "danger"} onConfirm={run} />}
    </>
  );
}
