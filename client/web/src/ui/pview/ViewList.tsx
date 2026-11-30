import type { ViewRow } from "@hx-aioa/protocol";
import { Sparkline } from "@hx/ui/data";
import { Badge } from "@hx/ui/ui/badge";
import { Switch } from "@hx/ui/ui/switch";
import { ChevronRight, ExternalLink } from "lucide-react";
import { useContext, useEffect, useState } from "react";
import { EXTERNAL } from "../../core/constants";
import { TONE_DOT, TONE_TEXT } from "../../core/pview-fmt";
import { TONE } from "../overview/parts";
import { ActCtx, ActionButton, TimeText } from "./ctx";
import { Nodes } from "./nodes";

const MUTED = "text-xs text-muted-foreground";
const SPARK_H = 28;
const stop = (e: React.SyntheticEvent) => e.stopPropagation();
// 窄 (卡片): 名称 + 操作 / 值 + 走势 / 其余; 宽 (表格行): 一行排开
const GRID =
  "grid gap-x-4 gap-y-2 p-3 [grid-template-areas:'main_act'_'value_spark'_'meta_meta'] grid-cols-[minmax(0,1fr)_auto] @3xl:items-center @3xl:[grid-template-areas:'main_spark_value_meta_act'] @3xl:grid-cols-[minmax(0,1fr)_6rem_9rem_10rem_auto]";

function Toggle({ r }: { r: ViewRow }) {
  const act = useContext(ActCtx);
  const [on, setOn] = useState(r.toggle!.on);
  useEffect(() => setOn(r.toggle!.on), [r.toggle]);
  const flip = async (v: boolean) => {
    setOn(v);
    if (!(await act(r.toggle!.action, { on: v }))) setOn(!v);
  };
  return <Switch size="sm" aria-label={r.toggle!.action.label} checked={on} onCheckedChange={(v) => void flip(v)} />;
}

function Row({ r }: { r: ViewRow }) {
  const [open, setOpen] = useState(false);
  const toggle = () => setOpen((o) => !o);
  const canOpen = !!(r.detail?.length || r.links?.length);
  const spark = r.spark ?? [];
  const color = spark.length > 1 && spark.at(-1)! < spark[0]! ? TONE.success : TONE.primary;
  return (
    <div className={`min-w-0 rounded-lg border border-border bg-card @3xl:rounded-none @3xl:border-0 @3xl:bg-transparent ${r.dim ? "opacity-60" : ""}`}>
      <div
        role={canOpen ? "button" : undefined}
        tabIndex={canOpen ? 0 : undefined}
        aria-expanded={canOpen ? open : undefined}
        className={`${GRID} rounded-lg @3xl:rounded-none ${canOpen ? "cursor-pointer transition-colors hover:bg-muted/40" : ""}`}
        onClick={canOpen ? toggle : undefined}
        onKeyDown={(e) => canOpen && (e.key === "Enter" || e.key === " ") && (e.preventDefault(), toggle())}
      >
        <div className="flex min-w-0 flex-col gap-1 [grid-area:main]">
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            {canOpen && <ChevronRight className={`size-3.5 shrink-0 text-muted-foreground transition-transform ${open ? "rotate-90" : ""}`} />}
            <span className="min-w-0 truncate text-sm font-medium" title={r.title}>
              {r.title}
            </span>
            {r.badges?.map((b, i) => (
              <Badge key={`${b.text}-${i}`} variant={b.tone ? "outline" : "secondary"} dot={b.tone ? TONE_DOT[b.tone] : undefined}>
                {b.text}
              </Badge>
            ))}
          </div>
          {r.subtitle && (
            <span className={`truncate ${canOpen ? "pl-5" : ""} ${MUTED}`} title={r.subtitle}>
              {r.subtitle}
            </span>
          )}
        </div>
        <div className="flex items-center self-center [grid-area:spark]">
          {spark.length > 1 && (
            <div className="w-24 @3xl:w-full">
              <Sparkline values={spark} color={color} height={SPARK_H} animate={false} />
            </div>
          )}
        </div>
        <div className="flex flex-col [grid-area:value]">
          <span className={`font-mono text-xl font-semibold tabular-nums ${r.value ? TONE_TEXT[r.tone ?? "default"] : "text-muted-foreground"}`}>{r.value ?? "-"}</span>
          {r.delta && <span className={`text-xs tabular-nums ${TONE_TEXT[r.delta.tone ?? "muted"]}`}>{r.delta.text}</span>}
        </div>
        <div className={`flex flex-wrap gap-x-3 gap-y-0.5 tabular-nums @3xl:flex-col [grid-area:meta] ${MUTED}`}>
          {r.note && <span>{r.note}</span>}
          {r.time && (
            <span>
              {r.time.label ?? ""}
              <TimeText t={r.time} />
            </span>
          )}
        </div>
        <div className="flex items-center gap-1 self-start [grid-area:act] @3xl:self-center" onClick={stop} onKeyDown={stop}>
          {r.toggle && <Toggle r={r} />}
          {r.actions?.map((a, i) => (
            <ActionButton key={`${a.call}-${i}`} a={a} size="xs" />
          ))}
        </div>
      </div>
      {open && (
        <div className="flex flex-col gap-1.5 border-t border-border px-3 py-2 @3xl:pl-8">
          {r.detail && <Nodes nodes={r.detail} />}
          {r.links?.map((l, i) => (
            <a key={`${l.url}-${i}`} href={l.url} {...EXTERNAL} className="flex items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-muted/60" title={l.label}>
              <span className="min-w-0 flex-1 truncate">{l.label}</span>
              <ExternalLink className="size-3.5 shrink-0 text-muted-foreground" />
            </a>
          ))}
        </div>
      )}
    </div>
  );
}

/** 列表: 窄时一行一张卡, 宽时排成表格行; 有详情或链接的行点开看。 */
export function ViewList({ rows, empty }: { rows: ViewRow[]; empty?: string }) {
  if (!rows.length) return <p className={`py-3 ${MUTED}`}>{empty ?? "暂无"}</p>;
  return (
    <div className="flex flex-col gap-2 @3xl:gap-0 @3xl:divide-y @3xl:divide-border @3xl:overflow-hidden @3xl:rounded-lg @3xl:border @3xl:border-border">
      {rows.map((r) => (
        <Row key={r.id} r={r} />
      ))}
    </div>
  );
}
