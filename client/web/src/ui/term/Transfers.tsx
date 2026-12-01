import { Button } from "@hx/ui/ui/button";
import { UploadList, type UploadFile, type UploadStatus } from "@hx/ui/ui/upload-list";
import { ArrowDownToLine, ArrowUpFromLine, ChevronDown, ChevronUp } from "lucide-react";
import { useState } from "react";
import { fmtBytes } from "../../term/codec";
import { transfers, type Transfer, type TransferStatus } from "../../term/transfers";
import { useTransfers } from "./hooks";

const STATUS: Record<TransferStatus, UploadStatus> = { queued: "queued", running: "uploading", waiting: "paused", done: "done", error: "error" };

function metaOf(t: Transfer): string {
  const amount = t.size > 0 ? `${fmtBytes(t.done)} / ${fmtBytes(t.size)}` : fmtBytes(t.done);
  if (t.status === "waiting") return `${amount} · 等终端重连后续传`;
  if (t.status === "running") return `${amount} · ${fmtBytes(t.speed)}/s`;
  return amount;
}

const toItem = (t: Transfer): UploadFile => ({
  id: t.id,
  name: t.name,
  size: Math.max(t.size, t.done),
  status: STATUS[t.status],
  progress: t.size > 0 ? Math.min(100, (t.done / t.size) * 100) : t.status === "done" ? 100 : null,
  error: t.error,
  meta: metaOf(t),
});

// 底部的传输列表: 上传与下载都在这里, 百分比 / 速度 / 取消; 没有传输时不占地方
export function TransferPanel() {
  const list = useTransfers();
  const [open, setOpen] = useState(true);
  if (!list.length) return null;
  const busy = list.filter((t) => t.status === "running" || t.status === "waiting" || t.status === "queued").length;
  return (
    <section aria-label="传输" className="flex max-h-[40%] shrink-0 flex-col border-t">
      <header className="flex h-8 shrink-0 items-center gap-2 px-2 text-xs text-muted-foreground">
        <Button size="xs" variant="ghost" onClick={() => setOpen(!open)} aria-expanded={open} className="text-muted-foreground">
          {open ? <ChevronDown /> : <ChevronUp />}
          传输 {busy ? `(${busy} 进行中)` : ""}
        </Button>
        <Button size="xs" variant="ghost" onClick={() => transfers.clearDone()} className="ml-auto text-muted-foreground">
          清除已完成
        </Button>
      </header>
      {open && (
        <div className="min-h-0 overflow-y-auto px-1 pb-1">
          <UploadList
            items={list.map(toItem)}
            density="compact"
            thumbnail={false}
            onCancel={(f) => transfers.cancel(f.id)}
            onRemove={(f) => transfers.remove(f.id)}
            renderItem={(f, node) => (
              <div className="flex items-center gap-1">
                {list.find((t) => t.id === f.id)?.kind === "up" ? (
                  <ArrowUpFromLine aria-label="上传" className="size-3 shrink-0 text-muted-foreground" />
                ) : (
                  <ArrowDownToLine aria-label="下载" className="size-3 shrink-0 text-muted-foreground" />
                )}
                <div className="min-w-0 flex-1">{node}</div>
              </div>
            )}
          />
        </div>
      )}
    </section>
  );
}
