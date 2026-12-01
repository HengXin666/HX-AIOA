import { Alert, AlertAction, AlertDescription, AlertTitle } from "@hx/ui/ui/alert";
import { Badge } from "@hx/ui/ui/badge";
import { Button } from "@hx/ui/ui/button";
import { Spin } from "@hx/ui/ui/spin";
import { RotateCw, Unplug, X } from "lucide-react";
import { useEffect, useRef, useState, type DragEvent } from "react";
import { toast } from "sonner";
import { TXT_RECONNECTING } from "../../term/constants";
import { createEngine, type TermEngine } from "../../term/engine";
import { mods } from "../../term/keys";
import { termTabs, type Tab } from "../../term/tabs";
import { pickedFromDrop, uploadPicked } from "../../term/upload";
import { FindBar } from "./FindBar";
import { useSession } from "./hooks";

// 显示在哪: 占满, 分栏左边, 分栏右边, 不显示
export type Slot = "full" | "left" | "right" | null;
const SLOT_CLASS = { full: "inset-0", left: "inset-y-0 left-0 right-1/2", right: "inset-y-0 left-1/2 right-0 border-l" } as const;

// 一个标签的终端: 输出按会话推进, 断线时在右上角显示 "重连中" 而不是关闭; 文件拖进来上传到 shell 当前目录
export function TermView({ tab, slot, active, fontSize, onClose, onReopen }: { tab: Tab; slot: Slot; active: boolean; fontSize: number; onClose: () => void; onReopen: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const eng = useRef<TermEngine | null>(null);
  const s = useSession(tab.session);
  const [drop, setDrop] = useState(false);
  const [err, setErr] = useState("");
  const [finding, setFinding] = useState(false);

  useEffect(() => {
    let dead = false;
    const pending: Uint8Array[] = [];
    const offOut = tab.session.output.on((b) => (eng.current ? eng.current.write(b) : pending.push(b)));
    const cleanup: (() => void)[] = [offOut];
    void createEngine(box.current!, { fontSize })
      .then((e) => {
        if (dead) return e.dispose();
        eng.current = e;
        for (const b of pending.splice(0)) e.write(b);
        cleanup.push(
          e.onData((d) => tab.session.input(mods.apply(d))),
          e.onResize(({ cols, rows }) => tab.session.resize(cols, rows)),
          () => e.dispose(),
        );
        tab.session.resize(e.cols, e.rows);
        const ro = new ResizeObserver(() => e.fit());
        ro.observe(box.current!);
        cleanup.push(() => ro.disconnect());
        if (active) e.focus();
      })
      .catch((e: Error) => setErr(e.message));
    return () => {
      dead = true;
      eng.current = null;
      for (const f of cleanup.reverse()) f();
    };
    // 引擎只随标签建一次; 字号与激活单独处理
  }, [tab]);

  useEffect(() => eng.current?.setFontSize(fontSize), [fontSize]);
  useEffect(() => {
    if (!active) return;
    const r = requestAnimationFrame(() => (eng.current?.fit(), eng.current?.focus()));
    return () => cancelAnimationFrame(r);
  }, [active]);

  const onDrop = async (e: DragEvent) => {
    e.preventDefault();
    setDrop(false);
    if (!e.dataTransfer.types.includes("Files")) return;
    const picked = pickedFromDrop(e.dataTransfer);
    try {
      const cwd = await tab.fs.list();
      await uploadPicked(tab.fs, cwd.path, await picked);
      toast.success(`上传到 ${cwd.path}`);
    } catch (x) {
      toast.error((x as Error).message);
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
      {s.status === "reconnecting" && (
        <Badge role="status" variant="outline" className={`absolute ${finding ? "top-12" : "top-2"} right-3 bg-background/90 text-muted-foreground backdrop-blur`}>
          <Spin size={12} />
          {TXT_RECONNECTING}
          {s.reason ? ` · ${s.reason}` : ""}
        </Badge>
      )}
      {s.status === "opening" && (
        <Badge role="status" variant="outline" className="absolute top-2 right-3 bg-background/90 text-muted-foreground">
          <Spin size={12} />
          正在打开
        </Badge>
      )}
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
