import { MAX_MMB_OFFERS, type MmbOffer } from "@hx-aioa/protocol";
import { Sparkline } from "@hx/ui/data";
import { Badge } from "@hx/ui/ui/badge";
import { Button } from "@hx/ui/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@hx/ui/ui/dropdown-menu";
import { Switch } from "@hx/ui/ui/switch";
import { ChevronRight, Ellipsis, ExternalLink, Pencil, Trash2 } from "lucide-react";
import { EXTERNAL } from "../../core/constants";
import { mmb, type WatchRow as Row } from "../../core/mmb";
import { ago } from "../chat/agent-status";
import { TONE } from "../overview/parts";
import { CAT_LABEL, day, hitTarget, MUTED, PERCENT, price, yuan } from "./model";

const SPARK_H = 28;
const stop = (e: React.SyntheticEvent) => e.stopPropagation();
// 窄 (卡片): 名称 + 操作 / 价格 + 走势 / 其余; 宽 (表格行): 一行排开
const GRID =
  "grid gap-x-4 gap-y-2 p-3 [grid-template-areas:'main_act'_'price_spark'_'meta_meta'] grid-cols-[minmax(0,1fr)_auto] @3xl:items-center @3xl:[grid-template-areas:'main_spark_price_meta_act'] @3xl:grid-cols-[minmax(0,1fr)_6rem_9rem_10rem_auto]";

function Change({ p, prev }: { p: number; prev?: number }) {
  if (prev === undefined || prev === 0) return null;
  if (p === prev) return <span className={MUTED}>持平</span>;
  const down = p < prev;
  const diff = Math.abs(prev - p);
  const pct = ((diff / prev) * PERCENT).toFixed(1);
  return (
    <span className={`text-xs tabular-nums ${down ? "text-success" : "text-destructive"}`}>
      {down ? "↓" : "↑"} {yuan(diff)} ({pct}%)
    </span>
  );
}

function States({ r }: { r: Row }) {
  const s = r.snap;
  return (
    <>
      {r.w.cat && <Badge variant="secondary">{CAT_LABEL[r.w.cat]}</Badge>}
      {hitTarget(r) && (
        <Badge variant="outline" dot="success">
          到价
        </Badge>
      )}
      {!r.w.on && <Badge variant="outline">已停用</Badge>}
      {!s && r.w.on && (
        <Badge variant="outline" dot="muted">
          等待采集
        </Badge>
      )}
      {s?.state === "no_match" && (
        <Badge variant="outline" dot="warning">
          没匹配到
        </Badge>
      )}
      {s?.state === "error" && (
        <Badge variant="outline" dot="destructive" title={s.err}>
          出错
        </Badge>
      )}
    </>
  );
}

function Offer({ o }: { o: MmbOffer }) {
  const body = (
    <>
      <span className="w-20 shrink-0 font-mono text-sm font-semibold tabular-nums">{yuan(o.p)}</span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="truncate text-sm">{o.title}</span>
        <span className={`truncate ${MUTED}`}>{[o.mall, o.shop].filter(Boolean).join(" · ")}</span>
      </span>
      {o.url && <ExternalLink className="size-3.5 shrink-0 text-muted-foreground" />}
    </>
  );
  const cls = "flex items-center gap-3 rounded-md px-2 py-1.5";
  return o.url ? (
    <a href={o.url} {...EXTERNAL} className={`${cls} hover:bg-muted/60`} title={o.title}>
      {body}
    </a>
  ) : (
    <div className={cls}>{body}</div>
  );
}

/** 一个监控项: 点开看前几条报价, 每条新标签页跳到商品页。 */
export function WatchRow({ r, open, toggle, now, onEdit, onDelete }: { r: Row; open: boolean; toggle: () => void; now: number; onEdit: () => void; onDelete: () => void }) {
  const s = r.snap;
  const p = price(r);
  const pts = (s?.hist ?? []).map((h) => h[1]);
  const color = pts.length > 1 && pts.at(-1)! < pts[0]! ? TONE.success : TONE.primary;
  return (
    <div className={`min-w-0 rounded-lg border border-border bg-card @3xl:rounded-none @3xl:border-0 @3xl:bg-transparent ${r.w.on ? "" : "opacity-60"}`}>
      <div
        role="button"
        tabIndex={0}
        aria-expanded={open}
        className={`${GRID} cursor-pointer rounded-lg transition-colors hover:bg-muted/40 @3xl:rounded-none`}
        onClick={toggle}
        onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), toggle())}
      >
        <div className="flex min-w-0 flex-col gap-1 [grid-area:main]">
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            <ChevronRight className={`size-3.5 shrink-0 text-muted-foreground transition-transform ${open ? "rotate-90" : ""}`} />
            <span className="min-w-0 truncate text-sm font-medium" title={r.w.title}>
              {r.w.title}
            </span>
            <States r={r} />
          </div>
          {s?.best && (
            <span className={`truncate pl-5 ${MUTED}`} title={s.best.title}>
              {[s.best.mall, s.best.shop].filter(Boolean).join(" · ")} · {s.best.title}
            </span>
          )}
        </div>
        <div className="flex items-center self-center [grid-area:spark]">{pts.length > 1 && <div className="w-24 @3xl:w-full"><Sparkline values={pts} color={color} height={SPARK_H} animate={false} /></div>}</div>
        <div className="flex flex-col [grid-area:price]">
          <span className={`font-mono text-xl font-semibold tabular-nums ${p === undefined ? "text-muted-foreground" : ""}`}>{p === undefined ? "-" : yuan(p)}</span>
          {p !== undefined && <Change p={p} prev={s?.prev} />}
        </div>
        <div className={`flex flex-wrap gap-x-3 gap-y-0.5 tabular-nums @3xl:flex-col [grid-area:meta] ${MUTED}`}>
          {s?.low !== undefined && (
            <span>
              历史最低 {yuan(s.low)}
              {s.lowAt ? ` (${day(s.lowAt)})` : ""}
            </span>
          )}
          {r.w.target !== undefined && <span className={hitTarget(r) ? "text-success" : undefined}>目标 {yuan(r.w.target)}</span>}
          {s && <span>{ago(s.at, now)}更新</span>}
        </div>
        <div className="flex items-center gap-1 self-start [grid-area:act] @3xl:self-center" onClick={stop} onKeyDown={stop}>
          <Switch size="sm" aria-label={r.w.on ? "停用" : "启用"} checked={r.w.on} onCheckedChange={(v) => void mmb.toggle(r.id, v)} />
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="icon-xs" variant="ghost" aria-label="更多">
                <Ellipsis />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={onEdit}>
                <Pencil />
                编辑
              </DropdownMenuItem>
              <DropdownMenuItem variant="destructive" onSelect={onDelete}>
                <Trash2 />
                删除
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
      {open && (
        <div className="flex flex-col gap-1 border-t border-border px-3 py-2 @3xl:pl-8">
          <span className={MUTED}>
            搜索词 {r.w.kw}
            {r.w.must?.length ? `, 必须有 ${r.w.must.join(" ")}` : ""}
            {r.w.not?.length ? `, 排除 ${r.w.not.join(" ")}` : ""}
            {r.w.min !== undefined || r.w.max !== undefined ? `, 价格 ${r.w.min ?? 0} - ${r.w.max ?? "不限"}` : ""}
          </span>
          {s?.err && <span className="break-all text-xs text-destructive">{s.err}</span>}
          {s?.offers.slice(0, MAX_MMB_OFFERS).map((o, i) => <Offer key={`${o.url ?? o.title}-${i}`} o={o} />)}
          {!s?.offers.length && <span className={`py-1 ${MUTED}`}>{s ? "这一轮没有符合条件的报价" : "还没采集过"}</span>}
        </div>
      )}
    </div>
  );
}
