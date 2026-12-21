import { KIT_DOT, type KitTone } from "./tone";
import { KitQuiet } from "./states";

// 格子 (#942): 集数, 章节, 签到日通用; 不认哪种媒体, 字段由调用方给
// 每格至少 2.75rem 见方, 按宽度排满 (手机 390 宽一排约 7 格)
const GRID = { gridTemplateColumns: "repeat(auto-fill, minmax(2.75rem, 1fr))" } as const;

export type KitGridCell = { id: string; label: string; on?: boolean; tone?: KitTone; dim?: boolean; note?: string; onOpen?: () => void };

/** 一格: 短标签居中; on 主色填满, tone 右上角色点, dim 变淡; onOpen 给了可点。 */
function Cell({ c }: { c: KitGridCell }) {
  const look = `relative grid h-10 min-w-0 place-items-center rounded-md border text-sm font-medium tabular-nums transition-colors ${
    c.on ? "border-sem-accent bg-sem-accent text-sem-on-accent" : "border-sem-border bg-sem-background text-sem-text"
  } ${c.dim ? "opacity-45" : ""}`;
  const body = (
    <>
      <span className="truncate px-1">{c.label}</span>
      {c.tone && c.tone !== "default" && <span aria-hidden className="absolute top-1 right-1 size-1.5 rounded-full ring-1 ring-sem-background" style={{ background: KIT_DOT[c.tone] }} />}
    </>
  );
  return c.onOpen ? (
    <button type="button" data-kit="cell" onClick={c.onOpen} title={c.note} aria-label={c.note ?? c.label} aria-pressed={c.on ?? false} className={`${look} cursor-pointer outline-none hover:border-sem-accent focus-visible:ring-2 focus-visible:ring-sem-accent`}>
      {body}
    </button>
  ) : (
    <span data-kit="cell" title={c.note} aria-label={c.note ?? c.label} className={look}>
      {body}
    </span>
  );
}

/** 格子网格: 可带一行标题与一行说明 (图例); 没有格子时说清为什么空。 */
export function KitCellGrid({ items, title, note, empty }: { items: KitGridCell[]; title?: string; note?: string; empty?: string }) {
  if (!items.length) return <KitQuiet>{empty ?? "暂时没有"}</KitQuiet>;
  return (
    <div className="flex flex-col gap-2">
      {(title || note) && (
        <div className="flex items-baseline justify-between gap-2">
          {title && <span className="text-sm font-medium text-sem-text">{title}</span>}
          {note && <span className="truncate text-xs text-sem-text-muted">{note}</span>}
        </div>
      )}
      <div className="grid gap-1.5" style={GRID}>
        {items.map((c) => (
          <Cell key={c.id} c={c} />
        ))}
      </div>
    </div>
  );
}
