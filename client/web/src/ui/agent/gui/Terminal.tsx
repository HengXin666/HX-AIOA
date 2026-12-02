import { IconButton } from "@hx/ui/agent";
import { Empty, EmptyDescription, EmptyMedia, EmptyTitle } from "@hx/ui/ui/empty";
import { Button } from "@hx/ui/ui/button";
import { MessageSquareQuote, Plus, SquareTerminal, X } from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore, type PointerEvent } from "react";
import { STORAGE_AG_TERM_H, TERM_H, TXT_NEED_PTY, TXT_TERM_OFF } from "../../../agentgui/constants";
import { useConn } from "../../../agentgui/hooks";
import { AgentTermLink } from "../../../agentgui/term-link";
import type { TermSession } from "../../../term/session";
import { FindBar } from "../../term/FindBar";
import { useSession } from "../../term/hooks";
import { SessionBadge, useTermEngine } from "../../term/useTermEngine";
import { termContext } from "../../../agentgui/attach";
import { localTarget, requestPreview } from "../../../agentgui/preview";
import { useGui } from "./ctx";

// 照 t3code ThreadTerminalDrawer: 会话底部的终端抽屉 (mod+j), 可开多个标签, 拖上沿改高度 (记在本机)
// 与终端页同一套会话 (#126, term/session.ts + useTermEngine): 断线显示 "重连中" 并接回; 收起只是藏起来,
// 离开这个会话只脱离 (探针保留到保留时长), 回来或刷新后凭恢复凭证接回; 关掉标签才结束 shell
const clampH = (h: number) => Math.min(TERM_H.max, Math.max(TERM_H.min, Math.round(h)));
const TERM_FONT_SIZE = 13;
const NONE: TermSession[] = [];

export function TerminalDrawer({ host, sid, open, run, onClose }: { host: string; sid: string; open: boolean; run?: { cmd: string; n: number } | null; onClose: () => void }) {
  const c = useConn(host);
  const [link, setLink] = useState<AgentTermLink | null>(null);
  const [cur, setCur] = useState<TermSession | null>(null);
  const [h, setH] = useState(() => clampH(Number(localStorage.getItem(STORAGE_AG_TERM_H)) || TERM_H.base));
  const list = useSyncExternalStore(
    (fn) => link?.changed.on(fn) ?? (() => undefined),
    () => link?.sessions() ?? NONE,
  );
  const can = c.state === "ready" && Boolean(c.caps?.term);
  useEffect(() => {
    const l = new AgentTermLink(c.c, sid);
    setLink(l);
    return () => l.dispose();
  }, [c.c, sid]);
  // 第一次打开抽屉才挂终端并开始接回 (挂在藏起来的盒子里量不出尺寸)
  const [shown, setShown] = useState(open);
  useEffect(() => {
    if (open) setShown(true);
  }, [open]);
  // 项目脚本: 开一个新标签, 命令排进输入队列 (终端连上就执行); 跑过的 n 不再跑
  const ran = useRef(0);
  useEffect(() => {
    if (!run || run.n === ran.current || !link || !can) return;
    ran.current = run.n;
    setShown(true);
    link.show();
    const t = link.open();
    t.input(`${run.cmd}\r`);
    setCur(t);
  }, [run, link, can]);
  // 终端挂上之后 (子组件的 effect 先跑, 已订阅输出) 才开始接回
  useEffect(() => {
    if (!shown || !link) return;
    link.show();
    if (open && can && link.sessions().length === 0) setCur(link.open());
  }, [shown, open, can, link, list.length]);
  const active = cur && list.includes(cur) ? cur : (list[list.length - 1] ?? null);
  const closeTab = (s: TermSession) => {
    link?.close(s);
    if (list.length <= 1) onClose();
  };
  const drag = (e: PointerEvent<HTMLDivElement>) => {
    const y0 = e.clientY;
    const h0 = h;
    const move = (ev: globalThis.PointerEvent) => setH(clampH(h0 + y0 - ev.clientY));
    const up = (ev: globalThis.PointerEvent) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      localStorage.setItem(STORAGE_AG_TERM_H, String(clampH(h0 + y0 - ev.clientY)));
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  return (
    <section aria-label="终端" hidden={!open} className="relative flex shrink-0 flex-col border-t" style={{ height: h }}>
      <div role="separator" aria-orientation="horizontal" aria-label="拖动改终端高度" onPointerDown={drag} className="absolute inset-x-0 -top-1 z-10 h-2 cursor-row-resize touch-none" />
      <header className="flex h-9 shrink-0 items-center gap-1 border-b px-2 text-[13px]">
        <SquareTerminal className="mx-1 size-3.5 text-muted-foreground" />
        <div role="tablist" aria-label="终端标签" className="flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto">
          {list.map((s, i) => (
            <TabButton key={s.sid} session={s} n={i + 1} on={s === active} onPick={() => setCur(s)} onClose={() => closeTab(s)} />
          ))}
          {can && link && (
            <IconButton label="新终端" onClick={() => setCur(link.open())} className="size-7 text-muted-foreground [&_svg]:size-3.5">
              <Plus />
            </IconButton>
          )}
        </div>
        <IconButton label="收起终端 (Ctrl J)" onClick={onClose} className="size-7 text-muted-foreground [&_svg]:size-3.5">
          <X />
        </IconButton>
      </header>
      {!shown ? null : list.length === 0 ? (
        <Empty className="min-h-0 flex-1 border-0 p-4">
          <EmptyMedia variant="icon">
            <SquareTerminal />
          </EmptyMedia>
          <EmptyTitle>{c.state !== "ready" ? "未连上主机" : can ? "正在打开" : "终端用不了"}</EmptyTitle>
          <EmptyDescription>{c.state !== "ready" ? "连上后再开" : can ? "" : c.caps ? TXT_TERM_OFF : TXT_NEED_PTY}</EmptyDescription>
        </Empty>
      ) : (
        <div className="relative min-h-0 flex-1">
          {list.map((s) => (
            <DrawerTerm key={s.sid} session={s} active={open && s === active} />
          ))}
        </div>
      )}
    </section>
  );
}

function TabButton({ session, n, on, onPick, onClose }: { session: TermSession; n: number; on: boolean; onPick: () => void; onClose: () => void }) {
  const s = useSession(session);
  return (
    <span className={`group flex h-7 shrink-0 items-center rounded-md pl-2.5 pr-1 ${on ? "bg-accent text-foreground" : "text-muted-foreground hover:bg-accent/60"}`}>
      <button type="button" role="tab" aria-selected={on} onClick={onPick} title={s.status === "closed" ? s.reason : undefined} className={s.status === "closed" ? "line-through opacity-70" : undefined}>
        终端 {n}
      </button>
      <IconButton label={`关闭终端 ${n}`} onClick={onClose} className="ml-1 size-5 opacity-60 group-hover:opacity-100 [&_svg]:size-3">
        <X />
      </IconButton>
    </span>
  );
}

// 本体与终端页同一个引擎 (term/engine.ts): 同款字体, webgl, 链接, 剪贴板, 查找 (Ctrl+Shift+F), 跟随主题
function DrawerTerm({ session, active }: { session: TermSession; active: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const [finding, setFinding] = useState(false);
  const { insert, sid, openRight } = useGui();
  // 本机地址的链接开在预览里, 其余新标签
  const onLink = (uri: string) => {
    const t = localTarget(uri);
    if (!t) return false;
    requestPreview({ sid, ...t });
    openRight("preview");
    return true;
  };
  const { eng, err } = useTermEngine(session, box, { fontSize: TERM_FONT_SIZE, active, onLink });
  // 选中一段输出: 右上角出 "带入输入框" (照 t3code ComposerPendingTerminalContexts), 插成代码块
  const [sel, setSel] = useState("");
  // 引擎是异步建的, 在松开鼠标 / 按键时读选区最稳
  const readSel = () => setSel(eng.current?.selection() ?? "");
  const take = () => {
    insert(termContext(sel));
    setSel("");
  };
  return (
    <div
      hidden={!active}
      className="absolute inset-0 px-2 py-1"
      onMouseUp={readSel}
      onKeyUp={readSel}
      onKeyDownCapture={(e) => {
        if (!(e.ctrlKey || e.metaKey) || !e.shiftKey || e.key.toLowerCase() !== "f") return;
        e.preventDefault();
        e.stopPropagation();
        setFinding(true);
      }}
    >
      {err ? <p className="p-2 text-sm text-destructive">{err}</p> : <div ref={box} className="size-full" />}
      {finding && <FindBar engine={eng.current} onClose={() => setFinding(false)} />}
      {sel.trim() && (
        <Button size="xs" variant="secondary" className="absolute right-3 top-2 z-10 shadow-sm" onMouseDown={(e) => e.preventDefault()} onClick={take}>
          <MessageSquareQuote />
          带入输入框
        </Button>
      )}
      <SessionBadge session={session} low={finding} />
    </div>
  );
}
