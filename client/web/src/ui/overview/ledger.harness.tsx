import { LEDGER_ROOM_TITLE, applyBindingEvent, ledgerFlag, ledgerItems, ledgerRoomOf, type BindingLedger, type LedgerRow } from "@hx-aioa/protocol";
import { useCallback, useMemo, useState } from "react";
import { LedgerBoard, LedgerFrame, type LedgerFilter } from "./Ledger";
import type { LedgerRegisterFn } from "./LedgerRegister";
import type { LedgerReviewFn } from "./LedgerReview";
import { ledgerSwap } from "./ledger-state";
import { sampleLedger } from "./ledger-2617";

// ?mock=ledger: 不登录看全局盘面 (#2622), 样例是 #2617 的真派活; 通过 / 打回 / 登记在本地套同一个 reducer, 只换那一行; 生产包里剔除
const OWNER = "u_owner";
const shown = (r: LedgerRow, f: LedgerFilter | null) => !f || (f === "fake" ? r.fakeDone : f === "waiting" || f === "rejected" ? ledgerFlag(r) === f : r.stage === f);

export default function LedgerHarness() {
  const [l, setL] = useState<BindingLedger>(() => sampleLedger(Date.now()));
  const [filter, setFilter] = useState<LedgerFilter | null>(null);
  const view = useMemo(() => ({ ...l, rows: l.rows.filter((r) => shown(r, filter)) }), [l, filter]);
  const onReview = useCallback<LedgerReviewFn>(async (r, verdict, note) => {
    const next = applyBindingEvent(r, r, { kind: "review", verdict, ...(note ? { note } : {}), by: OWNER, at: Date.now() }) as LedgerRow;
    setL((p) => ledgerSwap(p, next));
  }, []);
  const onRegister = useCallback<LedgerRegisterFn>(async (x) => {
    const at = Date.now();
    const b = applyBindingEvent(undefined, { room: ledgerRoomOf(OWNER), seq: at }, { kind: "register", text: x.text, name: "Heng_Xin", agents: x.agents, issues: x.issues, prs: x.prs, ...(x.entry ? { entry: x.entry } : {}), shots: x.shots, at });
    const open = { known: false, issues: [], prs: [] };
    setL((p) => ledgerSwap(p, { ...b, roomTitle: LEDGER_ROOM_TITLE, ...ledgerItems(b, open), fakeDone: false }));
  }, []);
  return (
    <div className="min-h-screen bg-sem-background">
      <div className="mx-auto flex max-w-6xl">
        <LedgerFrame onRegister={onRegister}>
          <LedgerBoard l={view} filter={filter} onFilter={setFilter} onReview={onReview} />
        </LedgerFrame>
      </div>
    </div>
  );
}
