import { BINDING_STAGES, LEDGER_REJECTED, ledgerFlag, ledgerKey, type BindingLedger, type LedgerRow, type LedgerSummary } from "@hx-aioa/protocol";

// 全局盘面的本地更新 (#2622, owner-lessons 第 12 条): 只换变了的那一行, 计数按这一行的进出增减, 不重拉整页
const DONE_AT = BINDING_STAGES.indexOf("deployed");
const same = (a: LedgerRow, b: LedgerRow) => JSON.stringify(a) === JSON.stringify(b);

function count(s: LedgerSummary, r: LedgerRow, d: 1 | -1): LedgerSummary {
  if (r.archived) return { ...s, archived: (s.archived ?? 0) + d };
  const flag = ledgerFlag(r);
  const done = !r.fakeDone && BINDING_STAGES.indexOf(r.stage) >= DONE_AT;
  const out = {
    ...s,
    total: s.total + d,
    fake: s.fake + (r.fakeDone ? d : 0),
    done: s.done + (done ? d : 0),
    waiting: s.waiting + (flag && flag !== LEDGER_REJECTED ? d : 0),
    rejected: s.rejected + (flag === LEDGER_REJECTED ? d : 0),
    byStage: { ...s.byStage, [r.stage]: s.byStage[r.stage] + d },
  };
  return { ...out, going: out.total - out.done - out.fake };
}

/** 一行换成写接口回的新行 (没有就插到最前), 别的行原样 (同一个对象, 不重绘); 归档进出了当前视图 (archived 为真是 已归档 筛选) 就从列表拿掉, 计数照样挪。 */
export function ledgerSwap(l: BindingLedger, row: LedgerRow, archived = false): BindingLedger {
  const k = ledgerKey(row);
  const at = l.rows.findIndex((r) => ledgerKey(r) === k);
  const old = at >= 0 ? l.rows[at]! : undefined;
  if (old && same(old, row)) return l;
  const summary = count(old ? count(l.summary, old, -1) : l.summary, row, 1);
  const stays = !!row.archived === archived;
  const rows = at >= 0 ? (stays ? l.rows.map((r, i) => (i === at ? row : r)) : l.rows.filter((_, i) => i !== at)) : stays ? [row, ...l.rows] : l.rows;
  return { ...l, rows, summary };
}

/** 进展帧后重读的第一页并进已加载的行: 第一页的按它的顺序在前, 已翻出来的更早的留在后面; 没变的行保持原对象。 */
export function ledgerMerge(prev: BindingLedger, fresh: BindingLedger): BindingLedger {
  const old = new Map(prev.rows.map((r) => [ledgerKey(r), r]));
  const head = fresh.rows.map((r) => {
    const o = old.get(ledgerKey(r));
    return o && same(o, r) ? o : r;
  });
  const seen = new Set(head.map(ledgerKey));
  const tail = prev.rows.filter((r) => !seen.has(ledgerKey(r)));
  const next = prev.rows.length > fresh.rows.length ? prev.next : fresh.next;
  const { next: _drop, ...rest } = fresh;
  return { ...rest, rows: [...head, ...tail], ...(next ? { next } : {}) };
}
