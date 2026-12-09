import { IconButton } from "@hx/ui/agent";
import { Badge } from "@hx/ui/ui/badge";
import { Button } from "@hx/ui/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@hx/ui/ui/dialog";
import { Spin } from "@hx/ui/ui/spin";
import { History } from "lucide-react";
import { useLayoutEffect, useState } from "react";
import { kitToast } from "../../kit/feedback";
import { CKPT_SHOW_FILES, ckptPreview, ckptRevert, statLine, statusZh, TXT_CKPT_BUSY, type AgCkptFile } from "../../../agentgui/ckpt";
import { useGui } from "./ctx";

const TXT_REWIND = "回到这一轮之前";
type Preview = { files: AgCkptFile[] } | { err: string } | null;

// 确认框 (对齐 t3code RevertConfirmHost): 先列出回退会改的文件与改动量, 确认后探针还原工作区
export function RewindDialog({ seq, open, onOpenChange, onDone }: { seq: number; open: boolean; onOpenChange: (v: boolean) => void; onDone: () => void }) {
  const { conn, sid } = useGui();
  const [pv, setPv] = useState<Preview>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  useLayoutEffect(() => {
    if (!open) return;
    let live = true;
    setPv(null);
    setErr("");
    ckptPreview(conn, sid, seq)
      .then((r) => live && setPv({ files: r.files ?? [] }))
      .catch((e: Error) => live && setPv({ err: e.message }));
    return () => {
      live = false;
    };
  }, [open, conn, sid, seq]);
  const files = pv && "files" in pv ? pv.files : null;
  const go = () => {
    setBusy(true);
    setErr("");
    ckptRevert(conn, sid, seq)
      .then((r) => {
        onOpenChange(false);
        onDone();
        kitToast.success(r.files.length ? `已回到这一轮之前, 还原了 ${r.files.length} 个文件` : "工作区和那时一样, 没有改动");
      })
      .catch((e: Error) => setErr(e.message))
      .finally(() => setBusy(false));
  };
  return (
    <Dialog open={open} onOpenChange={(v) => !busy && onOpenChange(v)}>
      <DialogContent className="sm:max-w-lg" data-testid="ckpt-dialog">
        <DialogHeader>
          <DialogTitle>{TXT_REWIND}?</DialogTitle>
          <DialogDescription>把会话目录的文件还原成这条消息发出前的样子, 包括你自己的改动; 对话记录不变。被 .gitignore 忽略的文件不动。</DialogDescription>
        </DialogHeader>
        {!pv ? (
          <Spin className="mx-auto my-6" />
        ) : "err" in pv ? (
          <p className="text-sm text-destructive">{pv.err}</p>
        ) : (
          <div className="flex min-w-0 flex-col gap-2 text-sm">
            <p className="font-medium" data-testid="ckpt-stat">{statLine(pv.files)}</p>
            {pv.files.length > 0 && (
              <ul className="max-h-64 overflow-auto rounded-md border text-[13px]">
                {pv.files.slice(0, CKPT_SHOW_FILES).map((f) => (
                  <li key={f.path} className="flex items-center gap-2 border-b px-2.5 py-1.5 last:border-b-0">
                    <Badge variant={f.status === "D" ? "destructive" : "secondary"} className="shrink-0">{statusZh(f.status)}</Badge>
                    <span className="min-w-0 flex-1 truncate font-mono" title={f.path}>{f.path}</span>
                    <span className="shrink-0 tabular-nums">
                      {f.bin ? <span className="text-muted-foreground">二进制</span> : <><span className="text-success">+{f.add}</span> <span className="text-destructive">-{f.del}</span></>}
                    </span>
                  </li>
                ))}
                {pv.files.length > CKPT_SHOW_FILES && <li className="px-2.5 py-1.5 text-muted-foreground">还有 {pv.files.length - CKPT_SHOW_FILES} 个文件</li>}
              </ul>
            )}
          </div>
        )}
        {err && <p aria-live="assertive" className="text-sm text-destructive">{err}</p>}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>
            取消
          </Button>
          <Button variant="destructive" onClick={go} disabled={busy || !files}>
            {busy ? "还原中" : files && !files.length ? "确定" : "还原文件"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

type ActionProps = { seq: number; running: boolean; onDone: () => void };

// "回到这一轮之前": 由 Timeline 经 HX-UI MessageList 的 userActions 放进用户消息操作条 (复制, 编辑旁边)
export function RewindAction({ seq, running, onDone }: ActionProps) {
  const [open, setOpen] = useState(false);
  const click = () => (running ? kitToast.info(TXT_CKPT_BUSY) : setOpen(true));
  return (
    <>
      <IconButton label={TXT_REWIND} title={TXT_REWIND} onClick={click} data-testid="ckpt-rewind" data-find-ignore>
        <History />
      </IconButton>
      <RewindDialog seq={seq} open={open} onOpenChange={setOpen} onDone={onDone} />
    </>
  );
}
