import { LEDGER_ARCHIVED, ledgerRoomTitle, applyBindingEvent, ledgerFlag, ledgerItems, ledgerRoomOf, type BindingEvent, type BindingLedger, type LedgerRow } from "@hx-aioa/protocol";
import { useCallback, useMemo, useState } from "react";
import { LedgerBoard, LedgerFrame, type LedgerFilter } from "./Ledger";
import type { LedgerRegisterFn } from "./LedgerRegister";
import type { LedgerArchiveFn, LedgerReviewFn } from "./LedgerReview";
import { ledgerSwap } from "./ledger-state";
import { sampleLedger } from "./ledger-2617";

// ?mock=ledger[&filter=<筛选>]: 不登录看全局盘面 (#2622), 样例是 #2617 的真派活; 通过 / 打回 / 归档 / 登记在本地套同一个 reducer, 只换那一行; 生产包里剔除
const OWNER = "u_owner";
const shown = (r: LedgerRow, f: LedgerFilter | null) => {
  if (f === LEDGER_ARCHIVED || r.archived) return f === LEDGER_ARCHIVED && !!r.archived;
  return !f || (f === "fake" ? r.fakeDone : f === "waiting" || f === "rejected" ? ledgerFlag(r) === f : r.stage === f);
};
const first = () => (new URLSearchParams(location.search).get("filter") as LedgerFilter | null) || null;

export default function LedgerHarness() {
  const [l, setL] = useState<BindingLedger>(() => sampleLedger(Date.now()));
  const [filter, setFilter] = useState<LedgerFilter | null>(first);
  const view = useMemo(() => ({ ...l, rows: l.rows.filter((r) => shown(r, filter)) }), [l, filter]);
  // 样例里保留全部行, 归档进出只挪计数, 列表按筛选现算
  const apply = useCallback((r: LedgerRow, ev: BindingEvent) => {
    const next = applyBindingEvent(r, r, ev) as LedgerRow;
    setL((p) => ledgerSwap(p, next, !!next.archived));
  }, []);
  const onReview = useCallback<LedgerReviewFn>(async (r, verdict, note) => apply(r, { kind: "review", verdict, ...(note ? { note } : {}), by: OWNER, at: Date.now() }), [apply]);
  const onArchive = useCallback<LedgerArchiveFn>(async (r, archived) => apply(r, { kind: "archive", archived, at: Date.now() }), [apply]);
  const onRegister = useCallback<LedgerRegisterFn>(async (x) => {
    const at = Date.now();
    const b = applyBindingEvent(undefined, { room: ledgerRoomOf(OWNER), seq: at }, { kind: "register", text: x.text, name: "Heng_Xin", agents: x.agents, issues: x.issues, prs: x.prs, ...(x.entry ? { entry: x.entry } : {}), shots: x.shots, at });
    const open = { known: false, issues: [], prs: [] };
    setL((p) => ledgerSwap(p, { ...b, roomTitle: ledgerRoomTitle(b), ...ledgerItems(b, open), fakeDone: false }));
  }, []);
  return (
    <div className="min-h-screen bg-sem-background">
      <div className="mx-auto flex max-w-6xl">
        <LedgerFrame onRegister={onRegister}>
          <LedgerBoard l={view} filter={filter} onFilter={setFilter} onReview={onReview} onArchive={onArchive} />
        </LedgerFrame>
      </div>
    </div>
  );
}
