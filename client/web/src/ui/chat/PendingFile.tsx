import { Button } from "@hx/ui/ui/button";
import { Progress } from "@hx/ui/ui/progress";
import { RotateCcw, X } from "lucide-react";
import { useEffect, useState } from "react";
import { useChatLook } from "../../core/appearance";
import { FILE_TEXT_PREFIX } from "../../core/constants";
import { phaseOf, type Pending } from "../../core/outbox";
import { pendingSide } from "../chat-view/model";
import { FileFace, sizeText, THUMB_BOX, THUMB_IMG, FILE_CARD } from "../MessageParts";

// 自己选的图片直接用本机副本预览, 不等上传
function useLocalUrl(file: File, image: boolean): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!image) return;
    const u = URL.createObjectURL(file);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [file, image]);
  return url;
}

/** 正在传的附件 (同安卓 GroupRoom pendingNote): 图片或文件卡 + 进度条, 传的时候可取消; 失败显示原因, 重试会重新上传。 */
export function PendingFile({ p, onRetry, onDiscard }: { p: Pending; onRetry: () => void; onDiscard: () => void }) {
  const file = p.upload!.file;
  const image = file.type.startsWith("image/");
  const src = useLocalUrl(file, image);
  const ph = phaseOf(p);
  const pct = ph.s === "uploading" ? Math.round(ph.ratio * 100) : 100;
  const side = pendingSide(useChatLook());
  return (
    <div className={`mt-0.5 flex flex-col gap-1 ${side}`} data-pending={ph.s}>
      <div className={`relative ${ph.s === "failed" ? "" : "opacity-80"}`}>
        {image && src ? (
          <span className={THUMB_BOX}>
            <img src={src} alt={file.name} className={THUMB_IMG} />
          </span>
        ) : (
          <span className={FILE_CARD}>
            <FileFace name={file.name} sub={ph.s === "uploading" ? `${sizeText(p.upload!.done)} / ${sizeText(file.size)}` : sizeText(file.size)} />
          </span>
        )}
        {ph.s === "uploading" && <Progress value={pct} size="sm" className="absolute inset-x-2.5 bottom-1.5 w-auto" aria-label={`已上传 ${pct}%`} />}
      </div>
      {!p.text.startsWith(FILE_TEXT_PREFIX) && <span className="max-w-[78%] whitespace-pre-wrap break-words text-sm opacity-80">{p.text}</span>}
      {ph.s === "failed" ? (
        <span className="flex max-w-[78%] items-center gap-2 text-xs text-destructive">
          <span className="min-w-0 truncate" title={ph.error}>
            {ph.error ? `发送失败: ${ph.error}` : "发送失败"}
          </span>
          <Button size="xs" variant="ghost" onClick={onRetry}>
            <RotateCcw />
            重试
          </Button>
          <Button size="xs" variant="ghost" onClick={onDiscard}>
            放弃
          </Button>
        </span>
      ) : ph.s === "uploading" ? (
        <span className="flex items-center gap-2 text-xs text-muted-foreground">
          上传中 {pct}%
          <Button size="xs" variant="ghost" onClick={onDiscard}>
            <X />
            取消
          </Button>
        </span>
      ) : (
        <span className="text-xs text-muted-foreground">发送中</span>
      )}
    </div>
  );
}
