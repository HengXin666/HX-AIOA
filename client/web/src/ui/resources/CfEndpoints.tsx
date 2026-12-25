import { CF_EP_DAYS_Q, CF_EP_DIMS, type CfEndpoints, type CfEpDays, type CfEpDim, type CfUsage, PATH_CF_ENDPOINTS, POINT_CF_EP_RANK } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { ListOrdered, RefreshCw } from "lucide-react";
import { useMemo, useState } from "react";
import { api } from "../../core/auth";
import { LOCALE } from "../../core/constants";
import { shortTime } from "../ChatList";
import { KitBars, KitBlock, KitError, KitLoading, KitRow, KitRowGroup, KitSegment, TONE, type KitCell } from "../kit";
import { after, amount, barsOf, DIM_LABEL, type EpKind, type EpRank, type EpRow, KIND_LABEL, pctText, rank, redTone, summaryOf } from "./cf-endpoints-model";
import { useOnce } from "./useOnce";

// CF 额度按接口 (#1504, 切点 ui.cf.endpoints.rank): 已有的 Hub SQL 计量画成排行, 一眼看出哪个入口吃得多; 打开读一次, 刷新按钮再读, 不轮询
const KIND_COLOR: Record<EpKind, string> = { http: TONE.primary, ws: TONE.teal, sched: TONE.amber, init: TONE.accent };
const KINDS = Object.keys(KIND_COLOR) as EpKind[];
const HATCH = `repeating-linear-gradient(135deg, ${TONE.muted} 0 2px, transparent 2px 6px)`;
const DAYS_OPTS = [
  { value: "1", label: "今天" },
  { value: "7", label: "近 7 天" },
] as const;
const DIM_OPTS = CF_EP_DIMS.map((d) => ({ value: d, label: DIM_LABEL[d] }));
const PCT = 100;

const hourText = (ms: number) => new Date(ms).toLocaleTimeString(LOCALE, { hour: "2-digit", hour12: false });
const dayText = (ms: number) => new Date(ms).toLocaleDateString(LOCALE, { month: "2-digit", day: "2-digit" });

/** 一条横条: 按种类着色, 未计量是灰色斜纹; 长度是该行占最长一行的比例。 */
function Bar({ f, color, hatch }: { f: number; color?: string; hatch?: boolean }) {
  return (
    <span className="block h-1.5 w-full overflow-hidden rounded-full bg-muted" role="presentation">
      <span className="block h-full rounded-full" style={{ width: `${Math.min(PCT, Math.max(0, f * PCT))}%`, background: hatch ? HATCH : color }} />
    </span>
  );
}

/** 行首的种类色块 (悬停看种类名), 与图例同色。 */
function Dot({ color, label }: { color: string; label: string }) {
  return <span aria-label={label} title={label} className="block size-2.5 rounded-[2px]" style={{ background: color }} />;
}

function Legend() {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
      {KINDS.map((k) => (
        <span key={k} className="inline-flex items-center gap-1.5">
          <span aria-hidden className="size-2.5 rounded-[2px]" style={{ background: KIND_COLOR[k] }} />
          {KIND_LABEL[k]}
        </span>
      ))}
      <span className="inline-flex items-center gap-1.5">
        <span aria-hidden className="size-2.5 rounded-[2px]" style={{ background: HATCH }} />
        未计量
      </span>
    </div>
  );
}

/** 点开一行: 每小时 (近 7 天时每天) 的柱 + 满载虚线, 下面是今天这个入口最费的语句。 */
function Detail({ ep, dim, entry }: { ep: CfEndpoints; dim: CfEpDim; entry: string }) {
  const b = barsOf(ep, dim, entry);
  const labels = b.at.map(b.step === "day" ? dayText : hourText);
  const focus = b.step === "day" ? labels.length - 1 : b.at.findIndex((t) => t > ep.at) - 1;
  const stmts = ep.stmts[entry] ?? [];
  return (
    <div className="flex flex-col gap-3 pb-2">
      <KitBars
        labels={labels}
        series={[{ label: DIM_LABEL[dim], values: b.values, tone: "primary" }]}
        avg={b.line}
        avgLabel="满载"
        focus={focus}
        title={b.step === "day" ? "每天" : "每小时 (本机时间)"}
        note={`虚线是满载: ${b.step === "day" ? "最忙一小时 × 24" : "窗口内最忙的一小时"}`}
      />
      {stmts.length > 0 && (
        <KitRowGroup>
          {stmts.map((s, i) => (
            <KitRow key={i} size="sm" title={s.stmt} sub={s.plugin ? `插件 ${s.plugin}` : undefined} value={`读 ${s.r.toLocaleString(LOCALE)} · 写 ${s.w.toLocaleString(LOCALE)} · ${s.n.toLocaleString(LOCALE)} 次`} />
          ))}
        </KitRowGroup>
      )}
      {!stmts.length && <p className="text-xs text-muted-foreground">今天这个入口没有语句计量</p>}
    </div>
  );
}

function factsOf(r: EpRow, dim: CfEpDim): KitCell[] {
  return [
    { label: "今天", value: amount(r.today, dim, LOCALE) },
    { label: "满载/天", value: amount(r.full, dim, LOCALE) },
    ...(r.red ? [{ label: "占红线", value: pctText(r.full / r.red), tone: redTone(r.full, r.red) }] : []),
  ];
}

function Rows({ rows, ep, rk, scale }: { rows: EpRow[]; ep: CfEndpoints; rk: EpRank; scale: number }) {
  const key = (r: EpRow) => (ep.days === 1 ? r.today : r.full);
  return (
    <>
      {rows.map((r) => (
        <KitRow
          key={r.entry}
          title={r.entry}
          attrs={{ "data-ep": r.entry }}
          facts={factsOf(r, rk.dim)}
          media={<Dot color={KIND_COLOR[r.kind]} label={KIND_LABEL[r.kind]} />}
          below={<Bar f={scale ? key(r) / scale : 0} color={KIND_COLOR[r.kind]} />}
          open={<Detail ep={ep} dim={rk.dim} entry={r.entry} />}
        />
      ))}
    </>
  );
}

function footerOf(ep: CfEndpoints): string {
  const since = `计量起点 ${shortTime(ep.since)}`;
  if (!ep.vps.on) return `VPS 不在线 (${ep.vps.reason}), 只画今天, 满载只按今天算 · ${since}`;
  const arc = ep.vps.archivedAt ? `最后归档 ${shortTime(ep.vps.archivedAt)}` : "窗口里还没有归档";
  return `历史来自主人 VPS 的 hxoad (pstore aioa.cf_meter, 每 30 分钟归档收完的小时) · ${arc} · ${since}`;
}

function Ranking({ ep, rk }: { ep: CfEndpoints; rk: EpRank }) {
  const all = [...rk.rows, ...rk.rest];
  const scale = Math.max(0, ...all.map((r) => (ep.days === 1 ? r.today : r.full)), ep.days === 1 ? (rk.unmetered ?? 0) : 0);
  const restSum = rk.rest.reduce((n, r) => n + r.today, 0);
  return (
    <div className="flex flex-col gap-3" data-point={POINT_CF_EP_RANK}>
      <p className="text-sm">{summaryOf(rk, LOCALE)}</p>
      <Legend />
      <KitRowGroup empty={`${after("今天还没有", DIM_LABEL[rk.dim])}计量`}>
        {all.length > 0 && <Rows rows={rk.rows} ep={ep} rk={rk} scale={scale} />}
        {rk.rest.length > 0 && (
          <KitRow
            title={`其他 ${rk.rest.length} 个入口`}
            facts={[{ label: "今天", value: amount(restSum, rk.dim, LOCALE) }]}
            open={
              <KitRowGroup>
                <Rows rows={rk.rest} ep={ep} rk={rk} scale={scale} />
              </KitRowGroup>
            }
          />
        )}
        {all.length > 0 && rk.unmetered !== undefined && (
          <KitRow
            title="未计量"
            dim
            media={<Dot color={TONE.muted} label="未计量" />}
            sub="CF 账单今天这一项 - 计量合计: 静态资源请求, 别的 DO 实例 (HxoaWatcher, 子号 Hub), 空转时长"
            facts={[{ label: "今天", value: amount(rk.unmetered, rk.dim, LOCALE) }, { label: "账单", value: amount(rk.billed ?? 0, rk.dim, LOCALE) }]}
            below={<Bar f={scale ? rk.unmetered / scale : 0} hatch />}
          />
        )}
      </KitRowGroup>
      <p className="text-xs text-muted-foreground">{footerOf(ep)}</p>
    </div>
  );
}

/** usage: 额度页已读到的 CF 账单 (算未计量用), 不另发请求。 */
export function CfEndpointsPanel({ usage }: { usage?: CfUsage | null }) {
  const [dim, setDim] = useState<CfEpDim>("rowsWritten");
  const [days, setDays] = useState<CfEpDays>(1);
  const [round, setRound] = useState(0);
  const r = useOnce(`cf-ep-${days}-${round}`, () => api<CfEndpoints>(`${PATH_CF_ENDPOINTS}?${CF_EP_DAYS_Q}=${days}`));
  const ep = r.data;
  const rk = useMemo(() => (ep ? rank(ep, dim, usage) : null), [ep, dim, usage]);
  const again = () => setRound((n) => n + 1);
  return (
    <KitBlock
      title="按接口"
      icon={<ListOrdered />}
      hint="Hub 已有的 SQL 计量按入口排, 满载 = 最忙一小时 × 24"
      action={
        <div className="flex flex-wrap items-center gap-2">
          <KitSegment label="维度" value={dim} onChange={setDim} options={DIM_OPTS} />
          <KitSegment label="范围" value={String(days) as "1" | "7"} onChange={(v) => setDays(Number(v) as CfEpDays)} options={DAYS_OPTS} />
          <Button variant="ghost" size="icon" aria-label="刷新" title="刷新" onClick={again} disabled={r.busy}>
            <RefreshCw />
          </Button>
        </div>
      }
    >
      {r.busy && <KitLoading rows={6} divided />}
      {r.error && <KitError reason={r.error} onRetry={again} />}
      {ep && rk && <Ranking ep={ep} rk={rk} />}
    </KitBlock>
  );
}
