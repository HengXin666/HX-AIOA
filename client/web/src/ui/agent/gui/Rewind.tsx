import { IconButton } from "@hx/ui/agent";
import { Badge } from "@hx/ui/ui/badge";
import { Spin } from "@hx/ui/ui/spin";
import { History } from "lucide-react";
import { useLayoutEffect, useState } from "react";
import { kitToast } from "../../kit/feedback";
import { CKPT_SHOW_FILES, ckptPreview, ckptRevert, statLine, statusZh, TXT_CKPT_BUSY, type AgCkptFile } from "../../../agentgui/ckpt";
import { KitConfirm } from "../../kit/confirm";
import { useGui } from "./ctx";

const TXT_REWIND = "回到这一轮之前";
const TXT_NOT_LISTED = "会改的文件还没列出来, 稍等再还原";
type Preview = { files: AgCkptFile[] } | { err: string } | null;

// 会改的文件与改动量; 说明在 DialogDescription (p) 里, 只用 span 排版
function PreviewList({ pv }: { pv: Preview }) {
  if (!pv) return <Spin className="mx-auto my-6 block" />;
  if ("err" in pv) return <span className="block text-destructive">{pv.err}</span>;
  const more = pv.files.length - CKPT_SHOW_FILES;
  return (
    <span className="flex min-w-0 flex-col gap-2 text-foreground">
      <span className="font-medium" data-testid="ckpt-stat">{statLine(pv.files)}</span>
      {pv.files.length > 0 && (
        <span className="flex max-h-64 flex-col overflow-auto rounded-md border text-xs">
          {pv.files.slice(0, CKPT_SHOW_FILES).map((f) => (
            <span key={f.path} className="flex items-center gap-2 border-b px-2.5 py-1.5 last:border-b-0">
              <Badge variant={f.status === "D" ? "destructive" : "secondary"} className="shrink-0">{statusZh(f.status)}</Badge>
              <span className="min-w-0 flex-1 truncate font-mono" title={f.path}>{f.path}</span>
              <span className="shrink-0 tabular-nums">
                {f.bin ? <span className="text-muted-foreground">二进制</span> : <><span className="text-success">+{f.add}</span> <span className="text-destructive">-{f.del}</span></>}
              </span>
            </span>
          ))}
          {more > 0 && <span className="px-2.5 py-1.5 text-muted-foreground">还有 {more} 个文件</span>}
        </span>
      )}
    </span>
  );
}

// 确认框 (对齐 t3code RevertConfirmHost, 件是 KitConfirm #535): 先列出回退会改的文件与改动量, 确认后探针还原工作区
export function RewindDialog({ seq, open, onOpenChange, onDone }: { seq: number; open: boolean; onOpenChange: (v: boolean) => void; onDone: () => void }) {
  const { conn, sid } = useGui();
  const [pv, setPv] = useState<Preview>(null);
  useLayoutEffect(() => {
    if (!open) return;
    let live = true;
    setPv(null);
    ckptPreview(conn, sid, seq)
      .then((r) => live && setPv({ files: r.files ?? [] }))
      .catch((e: Error) => live && setPv({ err: e.message }));
    return () => {
      live = false;
    };
  }, [open, conn, sid, seq]);
  const go = async () => {
    if (!pv || "err" in pv) throw new Error(pv ? pv.err : TXT_NOT_LISTED);
    const r = await ckptRevert(conn, sid, seq);
    onDone();
    kitToast.success(r.files.length ? `已回到这一轮之前, 还原了 ${r.files.length} 个文件` : "工作区和那时一样, 没有改动");
  };
  return (
    <KitConfirm
      open={open}
      onOpenChange={onOpenChange}
      title={`${TXT_REWIND}?`}
      action="还原文件"
      danger
      description={
        <span className="flex flex-col gap-3" data-testid="ckpt-dialog">
          <span>把会话目录的文件还原成这条消息发出前的样子, 包括你自己的改动; 对话记录不变。被 .gitignore 忽略的文件不动。</span>
          <PreviewList pv={pv} />
        </span>
      }
      onConfirm={go}
    />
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
