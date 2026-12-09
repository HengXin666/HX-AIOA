import { Alert, AlertAction, AlertDescription, AlertTitle } from "@hx/ui/ui/alert";
import { Button } from "@hx/ui/ui/button";
import { RotateCw, Unplug, X } from "lucide-react";
import { useRef, useState, type DragEvent } from "react";
import { kitToast } from "../kit/feedback";
import { mods } from "../../term/keys";
import { termTabs, type Tab } from "../../term/tabs";
import { pickedFromDrop, uploadPicked } from "../../term/upload";
import { FindBar } from "./FindBar";
import { useSession } from "./hooks";
import { SessionBadge, useTermEngine } from "./useTermEngine";

// 显示在哪: 占满, 分栏左边, 分栏右边, 不显示
export type Slot = "full" | "left" | "right" | null;
const SLOT_CLASS = { full: "inset-0", left: "inset-y-0 left-0 right-1/2", right: "inset-y-0 left-1/2 right-0 border-l" } as const;

// 一个标签的终端: 输出按会话推进, 断线时在右上角显示 "重连中" 而不是关闭; 文件拖进来上传到 shell 当前目录
export function TermView({ tab, slot, active, fontSize, onClose, onReopen }: { tab: Tab; slot: Slot; active: boolean; fontSize: number; onClose: () => void; onReopen: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const s = useSession(tab.session);
  const [drop, setDrop] = useState(false);
  const [finding, setFinding] = useState(false);
  const { eng, err } = useTermEngine(tab.session, box, { fontSize, active, input: (d) => mods.apply(d) });

  const onDrop = async (e: DragEvent) => {
    e.preventDefault();
    setDrop(false);
    if (!e.dataTransfer.types.includes("Files")) return;
    const picked = pickedFromDrop(e.dataTransfer);
    try {
      const cwd = await tab.fs.list();
      await uploadPicked(tab.fs, cwd.path, await picked);
      kitToast.success(`上传到 ${cwd.path}`);
    } catch (x) {
      kitToast.error((x as Error).message);
    }
  };

  return (
    <div
      hidden={!slot}
      className={`absolute flex flex-col ${slot ? SLOT_CLASS[slot] : "inset-0"} ${active && (slot === "left" || slot === "right") ? "shadow-[inset_0_2px_0_0_var(--ring)]" : ""}`}
      onPointerDownCapture={() => termTabs.focusTab(tab.id)}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes("Files") || !s.live) return;
        e.preventDefault();
        setDrop(true);
      }}
      onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setDrop(false)}
      onDrop={(e) => void onDrop(e)}
      onKeyDownCapture={(e) => {
        // 在 xterm 拿到按键之前截下查找快捷键, 不发给 shell
        if (!(e.ctrlKey || e.metaKey) || !e.shiftKey || e.key.toLowerCase() !== "f") return;
        e.preventDefault();
        e.stopPropagation();
        setFinding(true);
      }}
    >
      <div ref={box} className="min-h-0 flex-1 px-2 py-1" />
      {err && (
        <Alert variant="destructive" className="absolute inset-x-3 top-3 w-auto">
          <AlertTitle>终端加载失败</AlertTitle>
          <AlertDescription>{err}</AlertDescription>
        </Alert>
      )}
      {finding && <FindBar engine={eng.current} onClose={() => setFinding(false)} />}
      <SessionBadge session={tab.session} low={finding} />
      {s.status === "closed" && (
        <Alert className="absolute inset-x-3 bottom-3 w-auto">
          <Unplug />
          <AlertTitle>会话已结束</AlertTitle>
          {s.reason && <AlertDescription>{s.reason}</AlertDescription>}
          <AlertAction className="flex gap-1">
            <Button size="sm" variant="outline" onClick={onReopen}>
              <RotateCw />
              重新打开
            </Button>
            <Button size="sm" variant="ghost" onClick={onClose}>
              <X />
              关闭标签
            </Button>
          </AlertAction>
        </Alert>
      )}
      {drop && (
        <div className="pointer-events-none absolute inset-2 grid place-items-center rounded-lg border-2 border-dashed border-ring bg-background/70 text-sm text-foreground">
          松开上传到 shell 当前目录
        </div>
      )}
    </div>
  );
}
