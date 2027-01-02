import { LEDGER_NOTE_MAX, type BindingVerdict, type LedgerRow } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { Field } from "@hx/ui/ui/field";
import { Input } from "@hx/ui/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@hx/ui/ui/popover";
import { Spin } from "@hx/ui/ui/spin";
import { Archive, ArchiveRestore, Check, Undo2 } from "lucide-react";
import { useState } from "react";
import { kitToast } from "../kit";

// 主人验收 (#2622): 通过一键; 打回弹一行输入, 写一句话回给执行者 (群里派的活在原话下 @ 他, 登记的活留在行上)
export type LedgerReviewFn = (row: LedgerRow, verdict: BindingVerdict, note?: string) => Promise<void>;
// 归档 (#2622): 归档后默认不在列表里, 在 已归档 筛选下可以取消归档
export type LedgerArchiveFn = (row: LedgerRow, archived: boolean) => Promise<void>;
const REJECT = "打回";
const PASS = "通过";

const reason = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function LedgerReview({ row, onReview }: { row: LedgerRow; onReview: LedgerReviewFn }) {
  const [busy, setBusy] = useState<BindingVerdict | null>(null);
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  const passed = row.review?.verdict === "pass";
  const run = async (verdict: BindingVerdict, text?: string) => {
    setBusy(verdict);
    try {
      await onReview(row, verdict, text);
      if (verdict === "reject") (setOpen(false), setNote(""));
      kitToast.success(verdict === "pass" ? "已通过" : "已打回");
    } catch (e) {
      kitToast.error(reason(e), { retry: () => void run(verdict, text) });
    } finally {
      setBusy(null);
    }
  };
  const text = note.trim();
  // 还没派给谁的没有可验收的东西
  if (!row.agents.length) return null;
  return (
    <span className="relative z-10 flex items-center gap-1.5" data-ledger-review={row.review?.verdict ?? "none"}>
      {!passed && (
        <Button size="sm" variant="outline" disabled={!!busy} onClick={() => void run("pass")} data-ledger-pass="">
          {busy === "pass" ? <Spin /> : <Check />}
          {PASS}
        </Button>
      )}
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button size="sm" variant="ghost" className="text-sem-danger" disabled={!!busy} data-ledger-reject="">
            <Undo2 />
            {REJECT}
          </Button>
        </PopoverTrigger>
        <PopoverContent align="end" className="w-80">
          <form
            className="flex flex-col gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (text) void run("reject", text);
            }}
          >
            <Field label="一句话回给执行者" aside={`${note.length}/${LEDGER_NOTE_MAX}`}>
              <Input autoFocus value={note} maxLength={LEDGER_NOTE_MAX} placeholder="如: 合入了但没部署, 线上没看到实测" onChange={(e) => setNote(e.target.value)} data-ledger-note="" />
            </Field>
            <Button type="submit" size="sm" variant="destructive" className="self-end" disabled={!text || !!busy}>
              {busy === "reject" && <Spin />}
              {REJECT}
            </Button>
          </form>
        </PopoverContent>
      </Popover>
    </span>
  );
}

/** 每行一个小按钮: 没归档的是 归档, 归档了的是 取消归档。 */
export function LedgerArchiveButton({ row, onArchive }: { row: LedgerRow; onArchive: LedgerArchiveFn }) {
  const [busy, setBusy] = useState(false);
  const to = !row.archived;
  const label = to ? "归档" : "取消归档";
  const run = async () => {
    setBusy(true);
    try {
      await onArchive(row, to);
      kitToast.success(to ? "已归档" : "已取消归档");
    } catch (e) {
      kitToast.error(reason(e), { retry: () => void run() });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Button size="icon-sm" variant="ghost" className="relative z-10 text-sem-text-muted" aria-label={label} title={label} disabled={busy} onClick={() => void run()} data-ledger-archive={to ? "archive" : "restore"}>
      {busy ? <Spin /> : to ? <Archive /> : <ArchiveRestore />}
    </Button>
  );
}
