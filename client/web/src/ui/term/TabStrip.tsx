import { ConfirmDialog } from "@hx/ui/ui/confirm-dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@hx/ui/ui/dropdown-menu";
import { Monitor, Plus, X } from "lucide-react";
import { useState, type ReactNode } from "react";
import { termTabs, type Tab } from "../../term/tabs";
import { useSession } from "./hooks";

const MIME = "application/x-hx-term-tab";
export type HostOpt = { subject: string; name: string };

// 标签栏: 可横滑, 拖动排序, 双击改名, 关闭要确认 (shell 会结束); 右侧 "+" 选主机新开
export function TabStrip({ tabs, active, hosts, onNew, trailing }: { tabs: Tab[]; active: string; hosts: HostOpt[]; onNew: (h: HostOpt) => void; trailing?: ReactNode }) {
  const [closing, setClosing] = useState<Tab | null>(null);
  const [over, setOver] = useState<string | null>(null);
  return (
    <div className="flex h-10 shrink-0 items-center gap-1 border-b px-1.5">
      <div role="tablist" aria-label="终端标签" className="flex min-w-0 flex-1 snap-x items-center gap-0.5 overflow-x-auto [scrollbar-width:none]">
        {tabs.map((t) => (
          <TabChip
            key={t.id}
            tab={t}
            active={t.id === active}
            over={over === t.id}
            onOver={setOver}
            onClose={() => (t.session.status === "closed" ? termTabs.close(t.id) : setClosing(t))}
          />
        ))}
      </div>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button type="button" aria-label="新开终端" title="新开终端" className="grid size-7 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground">
            <Plus className="size-4" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-52">
          <DropdownMenuLabel>在哪台主机上开</DropdownMenuLabel>
          {hosts.length ? (
            hosts.map((h) => (
              <DropdownMenuItem key={h.subject} onSelect={() => onNew(h)}>
                <Monitor />
                {h.name}
              </DropdownMenuItem>
            ))
          ) : (
            <DropdownMenuItem disabled>没有开了终端的在线主机</DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      {trailing}
      <ConfirmDialog
        open={!!closing}
        onOpenChange={(v) => !v && setClosing(null)}
        title={`关闭 ${closing?.title ?? ""}?`}
        description="shell 和其中正在运行的程序会被结束。只是暂时不看的话, 切到别的标签或离开页面即可, 会话会在主机上保留。"
        confirmLabel="关闭"
        tone="destructive"
        onConfirm={() => {
          if (closing) termTabs.close(closing.id);
          setClosing(null);
        }}
      />
    </div>
  );
}

function TabChip({ tab, active, over, onOver, onClose }: { tab: Tab; active: boolean; over: boolean; onOver: (id: string | null) => void; onClose: () => void }) {
  const s = useSession(tab.session);
  const [edit, setEdit] = useState(false);
  const dot = s.status === "live" ? "bg-emerald-500" : s.status === "closed" ? "bg-muted-foreground/40" : "animate-pulse bg-amber-500";
  return (
    <div
      role="tab"
      aria-selected={active}
      tabIndex={active ? 0 : -1}
      draggable={!edit}
      title={`${tab.title} · ${tab.subject}`}
      onClick={() => termTabs.select(tab.id)}
      onDoubleClick={() => setEdit(true)}
      onAuxClick={(e) => e.button === 1 && onClose()}
      onDragStart={(e) => e.dataTransfer.setData(MIME, tab.id)}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes(MIME)) return;
        e.preventDefault();
        onOver(tab.id);
      }}
      onDragLeave={() => onOver(null)}
      onDrop={(e) => {
        const from = e.dataTransfer.getData(MIME);
        onOver(null);
        if (from) termTabs.move(from, tab.id);
      }}
      className={`group flex h-7 max-w-52 shrink-0 cursor-default snap-start items-center gap-1.5 rounded-md pr-1 pl-2.5 text-[13px] select-none ${active ? "bg-accent text-foreground" : "text-muted-foreground hover:bg-accent/60"} ${over ? "ring-1 ring-ring" : ""}`}
    >
      <span aria-hidden className={`size-1.5 shrink-0 rounded-full ${dot}`} />
      {edit ? (
        <input
          autoFocus
          defaultValue={tab.title}
          aria-label="标签名"
          className="w-28 bg-transparent outline-none"
          onBlur={(e) => (termTabs.rename(tab.id, e.target.value), setEdit(false))}
          onKeyDown={(e) => {
            if (e.key === "Enter") e.currentTarget.blur();
            if (e.key === "Escape") setEdit(false);
          }}
        />
      ) : (
        <span className="truncate">{tab.title}</span>
      )}
      <button
        type="button"
        aria-label={`关闭 ${tab.title}`}
        onClick={(e) => (e.stopPropagation(), onClose())}
        className={`grid size-5 shrink-0 place-items-center rounded hover:bg-background/60 ${active ? "" : "opacity-0 group-hover:opacity-100"}`}
      >
        <X className="size-3.5" />
      </button>
    </div>
  );
}
