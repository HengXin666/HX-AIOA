import { Badge } from "@hx/ui/ui/badge";
import { Check, MoveRight } from "lucide-react";
import { useState, type DragEvent, type MouseEvent } from "react";
import { KitMenu, KitMenuItems, type KitMenuItem, type Point } from "./KitMenu";
import { KIT_BADGE, KIT_DOT, KIT_TEXT, TONE, type KitTone } from "./tone";

// 看板 (#1308, 与安卓 KitKanban 同名同义): 一列一种状态并排, 列头圆点 + 标题 + 计数; 卡片一行标题 + 次行, 可带勾选圈 (颜色是优先级) 与右上角小标签。
// 动作: 点圈勾选, 点卡打开, 拖到别的列或右键 / ⋯ 菜单 "移到 <列>" 移列; 窄屏横滑, 一列至少 COL_MIN 宽
const COL_MIN = 240;
const MIME = "application/x-aioa-kanban";

export type KitKanbanCard = { id: string; title: string; meta?: string; tone?: KitTone; ring?: KitTone; done?: boolean; badge?: { text: string; tone?: KitTone; live?: boolean } };
export type KitKanbanColumn = { id: string; title: string; count?: string; tone?: KitTone; cards: KitKanbanCard[]; empty?: string };

const ringOf = (t?: KitTone) => (!t || t === "default" ? TONE.muted : KIT_DOT[t]);

function Card({ c, cols, from, onCheck, onOpen, onMove }: { c: KitKanbanCard; cols: KitKanbanColumn[]; from: string; onCheck?: (id: string) => void; onOpen?: (id: string) => void; onMove?: (id: string, to: string) => void }) {
  const [at, setAt] = useState<Point | null>(null);
  const menu: KitMenuItem[] = onMove ? [{ title: "移到" }, ...cols.filter((x) => x.id !== from).map((x) => ({ label: x.title, icon: MoveRight, onSelect: () => onMove(c.id, x.id) }))] : [];
  const ctx = (e: MouseEvent) => {
    if (!onMove) return;
    e.preventDefault();
    setAt({ x: e.clientX, y: e.clientY });
  };
  return (
    <div
      data-kit="kanban-card"
      draggable={Boolean(onMove)}
      onDragStart={(e: DragEvent) => e.dataTransfer.setData(MIME, JSON.stringify({ id: c.id, from }))}
      onContextMenu={ctx}
      className="group flex items-start gap-2 rounded-lg border border-sem-border bg-sem-card px-3 py-2 shadow-xs"
    >
      {onCheck && (
        <button
          type="button"
          aria-label={`${c.done ? "已完成" : "完成"}: ${c.title}`}
          disabled={c.done}
          onClick={() => onCheck(c.id)}
          className="mt-0.5 flex size-4 shrink-0 cursor-pointer items-center justify-center rounded-full border-2 outline-none focus-visible:ring-2 focus-visible:ring-sem-accent disabled:cursor-default"
          style={{ borderColor: c.done ? TONE.success : ringOf(c.ring), background: c.done ? TONE.success : undefined }}
        >
          {c.done && <Check className="size-3 text-white" strokeWidth={3} />}
        </button>
      )}
      <button type="button" disabled={!onOpen} onClick={() => onOpen?.(c.id)} className="flex min-w-0 flex-1 cursor-pointer flex-col gap-0.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-sem-accent disabled:cursor-default">
        <span className={`text-sm ${c.done ? "text-sem-text-muted line-through" : "text-sem-text"}`}>{c.title}</span>
        {c.meta && <span className={`text-xs ${c.tone ? KIT_TEXT[c.tone] || "text-sem-text-muted" : "text-sem-text-muted"}`}>{c.meta}</span>}
      </button>
      {c.badge && (
        <Badge variant="outline" dot={KIT_BADGE[c.badge.tone ?? "muted"]} live={c.badge.live}>
          {c.badge.text}
        </Badge>
      )}
      {onMove && (
        <KitMenu at={at} onClose={() => setAt(null)} label="移动卡片">
          <KitMenuItems items={menu} />
        </KitMenu>
      )}
    </div>
  );
}

export function KitKanban({ columns, title, empty, onCheck, onOpen, onMove }: { columns: KitKanbanColumn[]; title?: string; empty?: string; onCheck?: (id: string) => void; onOpen?: (id: string) => void; onMove?: (id: string, to: string) => void }) {
  const [over, setOver] = useState<string | null>(null);
  if (!columns.length) return <p className="py-3 text-xs text-sem-text-muted">{empty ?? "还没有列"}</p>;
  const drop = (to: string) => (e: DragEvent) => {
    e.preventDefault();
    setOver(null);
    const raw = e.dataTransfer.getData(MIME);
    if (!raw || !onMove) return;
    const { id, from } = JSON.parse(raw) as { id: string; from: string };
    if (from !== to) onMove(id, to);
  };
  return (
    <div data-kit="kanban" className="flex flex-col gap-2">
      {title && <span className="text-sm font-medium text-sem-text">{title}</span>}
      <div className="-mx-1 flex gap-3 overflow-x-auto px-1 pb-1">
        {columns.map((col) => (
          <section
            key={col.id}
            aria-label={col.title}
            onDragOver={onMove ? (e) => (e.preventDefault(), setOver(col.id)) : undefined}
            onDragLeave={() => setOver((o) => (o === col.id ? null : o))}
            onDrop={drop(col.id)}
            className={`flex min-w-0 flex-1 flex-col gap-2 rounded-xl bg-sem-muted/50 p-2 transition-shadow ${over === col.id ? "ring-2 ring-sem-accent" : ""}`}
            style={{ minWidth: COL_MIN }}
          >
            <header className="flex items-center gap-2 px-1 py-0.5">
              <span aria-hidden className="size-2 rounded-full" style={{ background: KIT_DOT[col.tone ?? "muted"] }} />
              <span className="flex-1 truncate text-sm font-medium text-sem-text">{col.title}</span>
              <span className="text-xs tabular-nums text-sem-text-muted">{col.count ?? col.cards.length}</span>
            </header>
            {col.cards.length ? (
              col.cards.map((c) => <Card key={c.id} c={c} cols={columns} from={col.id} onCheck={onCheck} onOpen={onOpen} onMove={onMove} />)
            ) : (
              <p className="px-1 py-3 text-center text-xs text-sem-text-muted">{col.empty ?? "没有卡片"}</p>
            )}
          </section>
        ))}
      </div>
    </div>
  );
}
