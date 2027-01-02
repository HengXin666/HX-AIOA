import {
  BINDING_STAGES,
  BINDINGS_Q,
  HXOA_LEDGER_COLL,
  HXOA_PLUGIN,
  LEDGER_ARCHIVED,
  LEDGER_FAKE,
  LEDGER_REJECTED,
  LEDGER_TITLE,
  LEDGER_WAITING,
  PATH_BINDINGS,
  PATH_BINDINGS_ARCHIVE,
  PATH_BINDINGS_REVIEW,
  POINT_LEDGER_VIEW,
  ledgerKey,
  type BindingLedger,
  type BindingStage,
  type Envelope,
  type LedgerRow,
} from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { link } from "../../app/router";
import { NavLink } from "../../app/nav-link";
import { api } from "../../core/auth";
import { link as hub } from "../../core/link";
import { KitChips, KitError, KitLoading, KitRowGroup, KitStats } from "../kit";
import { PageHeader } from "../kit/Panes";
import { LedgerRegisterButton, type LedgerRegisterFn } from "./LedgerRegister";
import type { LedgerArchiveFn, LedgerReviewFn } from "./LedgerReview";
import { LedgerRowView, STAGE_LABEL } from "./LedgerRow";
import { ledgerMerge, ledgerSwap } from "./ledger-state";

// 全局盘面整页 (#2259 #2622): #/overview/ledger[/<阶段|fake|waiting|rejected|archived>], 一行一件事: 原话, 派给谁与 hxoa 状态, 六格, PR / 部署, 证据, 主人验收, 归档
// 打开读一次; 进度卡与议题卡的 ev 帧, hxoa 派活上报的 pdata_sync 来了攒 2 秒重读第一页并按行合并, 验收, 归档与登记只换那一行, 不轮询不整页重载
const REFRESH_MS = 2_000;
export type LedgerFilter = BindingStage | typeof LEDGER_FAKE | typeof LEDGER_WAITING | typeof LEDGER_REJECTED | typeof LEDGER_ARCHIVED;
const FLAG_LABEL = { [LEDGER_WAITING]: "待验收", [LEDGER_REJECTED]: "打回", [LEDGER_FAKE]: "假完成" } as const;
type BoardActs = { onReview?: LedgerReviewFn; onArchive?: LedgerArchiveFn };

/** 顶上的数与筛选, 下面一件事一行; more 给了才有 "更早的", onReview / onArchive 给了每行才有 通过 / 打回 / 归档。 */
export function LedgerBoard({ l, filter, onFilter, more, ...acts }: { l: BindingLedger; filter: LedgerFilter | null; onFilter: (f: LedgerFilter | null) => void; more?: () => void } & BoardActs) {
  const s = l.summary;
  const flags = ([LEDGER_WAITING, LEDGER_REJECTED, LEDGER_FAKE] as const).map((v) => ({ value: v as LedgerFilter, label: FLAG_LABEL[v], count: v === LEDGER_FAKE ? s.fake : s[v] }));
  const stages = BINDING_STAGES.map((v) => ({ value: v as LedgerFilter, label: STAGE_LABEL[v], count: s.byStage[v] }));
  const options = [...flags, ...stages, { value: LEDGER_ARCHIVED as LedgerFilter, label: "已归档", count: s.archived ?? 0 }];
  return (
    <div className="flex flex-col gap-4" data-point={POINT_LEDGER_VIEW}>
      <KitStats
        items={[
          { label: "几件事", value: s.total },
          { label: "在途", value: s.going, tone: "primary" },
          { label: "待验收", value: s.waiting, tone: "warning", hint: "合入了或交了截图, 等你点 通过 / 打回" },
          { label: "打回", value: s.rejected, tone: "danger", hint: "你打回的, 执行者有新进展后回到待验收" },
          { label: "假完成", value: s.fake, tone: "danger", hint: "issue 全关了却没部署, 或还有 PR 开着" },
          { label: "已落实", value: s.done, tone: "success" },
        ]}
      />
      {!l.known && <span className="text-xs text-sem-text-muted">没接 GitHub, 看不到 issue / PR 开没开, 不判假完成</span>}
      <KitChips label="筛选" wrap all="全部" allCount={s.total} value={filter} options={options} onChange={onFilter} />
      <KitRowGroup empty={filter === LEDGER_ARCHIVED ? "还没有归档的事" : filter ? "这个筛选下没有事" : "还没有派出去的事。在群里 @ Agent 派活, 或点右上 登记 补一行"}>
        {l.rows.map((r) => (
          <LedgerRowView key={ledgerKey(r)} r={r} {...acts} />
        ))}
      </KitRowGroup>
      {more && (
        <Button variant="outline" size="sm" className="self-center" onClick={more}>
          更早的
        </Button>
      )}
    </div>
  );
}

/** 页头 (标题, 登记, 全局进展) 加滚动区; 整页与截图入口共用。 */
export function LedgerFrame({ onRegister, children }: { onRegister?: LedgerRegisterFn; children: ReactNode }) {
  return (
    <div className="flex h-full min-h-0 w-full min-w-0 flex-1 flex-col">
      <PageHeader
        title={LEDGER_TITLE}
        sub="leader 派了谁, 在做什么, 落实没有; 你看图, 点进去实操, 再通过或打回"
        back={link("overview")}
        actions={
          <>
            <Button size="sm" variant="ghost" asChild>
              <NavLink href={link("overview", "progress")}>全局进展</NavLink>
            </Button>
            {onRegister && <LedgerRegisterButton onRegister={onRegister} />}
          </>
        }
      />
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4 md:p-6 [&>*]:shrink-0">{children}</div>
    </div>
  );
}

const FILTERS: readonly string[] = [...BINDING_STAGES, LEDGER_FAKE, LEDGER_WAITING, LEDGER_REJECTED, LEDGER_ARCHIVED];
const isFilter = (v: string | undefined): v is LedgerFilter => !!v && FILTERS.includes(v);
const urlOf = (f: LedgerFilter | null, before?: string) => {
  const q = new URLSearchParams();
  if (f) q.set(BINDINGS_Q.stage, f);
  if (before) q.set(BINDINGS_Q.before, before);
  const s = q.toString();
  return s ? `${PATH_BINDINGS}?${s}` : PATH_BINDINGS;
};
// 原话绑定会跟着变的帧: 进度卡 (派活, 开工, PR, 合入) 与议题卡
const touches = (ev: Envelope) => ev.kind === "event" && (!!ev.data.progress || !!ev.data.topic);
const post = (path: string, body: unknown) => api<LedgerRow>(path, { method: "POST", body: JSON.stringify(body) });

/** 整页: 读第一页, 翻更早的接在后面; 筛选在地址里; 进展与验收都只动变了的行。 */
export function LedgerPage({ path }: { path: string[] }) {
  const filter = isFilter(path[1]) ? path[1] : null;
  const [l, setL] = useState<BindingLedger>();
  const [err, setErr] = useState("");
  const load = useCallback(
    (merge: boolean) => {
      api<BindingLedger>(urlOf(filter))
        .then((x) => (setL((p) => (merge && p ? ledgerMerge(p, x) : x)), setErr("")))
        .catch((e: unknown) => setErr(e instanceof Error ? e.message : String(e)));
    },
    [filter],
  );
  useEffect(() => (setL(undefined), load(false)), [load]);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => {
    const off = hub.frames.on((f) => {
      const moved = f.t === "ev" ? touches(f.ev as Envelope) : f.t === "pdata_sync" && f.plugin === HXOA_PLUGIN && f.coll === HXOA_LEDGER_COLL;
      if (!moved || timer.current) return;
      timer.current = setTimeout(() => ((timer.current = undefined), load(true)), REFRESH_MS);
    });
    return () => (off(), clearTimeout(timer.current), (timer.current = undefined));
  }, [load]);
  const onReview = useCallback<LedgerReviewFn>(
    async (r, verdict, note) => {
      const row = await post(PATH_BINDINGS_REVIEW, { room: r.room, seq: r.seq, verdict, ...(note ? { note } : {}) });
      setL((p) => p && ledgerSwap(p, row, filter === LEDGER_ARCHIVED));
    },
    [filter],
  );
  const onArchive = useCallback<LedgerArchiveFn>(
    async (r, archived) => {
      const row = await post(PATH_BINDINGS_ARCHIVE, { room: r.room, seq: r.seq, archived });
      setL((p) => p && ledgerSwap(p, row, filter === LEDGER_ARCHIVED));
    },
    [filter],
  );
  const onRegister = useCallback<LedgerRegisterFn>(
    async (input) => {
      const row = await post(PATH_BINDINGS, input);
      setL((p) => p && ledgerSwap(p, row, filter === LEDGER_ARCHIVED));
    },
    [filter],
  );
  const more = l?.next ? () => void api<BindingLedger>(urlOf(filter, l.next)).then((x) => setL((p) => p && { ...x, summary: p.summary, rows: [...p.rows, ...x.rows] })) : undefined;
  const pick = (f: LedgerFilter | null) => (location.hash = f ? link("overview", "ledger", f) : link("overview", "ledger"));
  return (
    <LedgerFrame onRegister={onRegister}>
      {err && !l ? <KitError reason={err} onRetry={() => load(false)} /> : l ? <LedgerBoard l={l} filter={filter} onFilter={pick} onReview={onReview} onArchive={onArchive} {...(more ? { more } : {})} /> : <KitLoading rows={6} />}
    </LedgerFrame>
  );
}
