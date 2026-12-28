import { useMemo, useState } from "react";
import { LedgerBoard } from "./Ledger";
import { sampleLedger } from "./ledger-sample";

// ?mock=ledger: 不登录看落实总账 (#2259), 六句样例覆盖各阶段与假完成, 生产包里剔除
export default function LedgerHarness() {
  const l = useMemo(() => sampleLedger(Date.now()), []);
  const [filter, setFilter] = useState<Parameters<typeof LedgerBoard>[0]["filter"]>(null);
  const shown = useMemo(() => ({ ...l, rows: l.rows.filter((r) => !filter || (filter === "fake" ? r.fakeDone : r.stage === filter)) }), [l, filter]);
  return (
    <div className="min-h-screen bg-sem-background p-6">
      <div className="mx-auto max-w-5xl">
        <LedgerBoard l={shown} filter={filter} onFilter={setFilter} />
      </div>
    </div>
  );
}
