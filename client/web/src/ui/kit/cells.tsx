import { KIT_DOT, type KitTone } from "./tone";
import { KitQuiet } from "./states";
import type React from "react";

// 格子 (#942): 集数, 章节, 签到日通用; 不认哪种媒体, 字段由调用方给
// 每格至少 2.75rem 见方, 按宽度排满 (手机 390 宽一排约 7 格)
const GRID = {
  gridTemplateColumns: "repeat(auto-fill, minmax(2.75rem, 1fr))",
} as const;

export type KitGridCell = {
  id: string;
  label: string;
  on?: boolean;
  tone?: KitTone;
  dim?: boolean;
  note?: string;
  next?: boolean;
  count?: string;
  onOpen?: () => void;
  onMenu?: (at: { x: number; y: number }) => void;
};

// 四态 (#2204, 学 Animeko): on 浅主色底 + 左上 ✓ (看过), next 主色描边 (下一话), 普通格 (已播没看), dim 虚线变淡 (未播); count 右下角小字 (讨论数)
function look(c: KitGridCell) {
  const fill = c.on
    ? "border-sem-accent/50 bg-sem-accent/15 text-sem-text"
    : c.next
      ? "border-2 border-sem-accent bg-sem-background text-sem-text"
      : "border-sem-border bg-sem-background text-sem-text";
  return `relative grid h-10 min-w-0 place-items-center rounded-md border text-sm font-medium tabular-nums transition-colors ${fill} ${c.dim ? "border-dashed opacity-45" : ""}`;
}

/** 一格: 短标签居中; onOpen 给了可点, onMenu 给了右键出菜单。 */
function Cell({ c }: { c: KitGridCell }) {
  const body = (
    <>
      <span className="truncate px-1">{c.label}</span>
      {c.on && (
        <span
          aria-hidden
          className="absolute top-0.5 left-1 text-[9px] leading-none text-sem-accent"
        >
          ✓
        </span>
      )}
      {c.tone && c.tone !== "default" && (
        <span
          aria-hidden
          className="absolute top-1 right-1 size-1.5 rounded-full ring-1 ring-sem-background"
          style={{ background: KIT_DOT[c.tone] }}
        />
      )}
      {c.count && (
        <span
          aria-hidden
          className="absolute right-1 bottom-0.5 text-[9px] leading-none font-normal text-sem-text-muted"
        >
          {c.count}
        </span>
      )}
    </>
  );
  const menu = c.onMenu
    ? (e: React.MouseEvent) => (
        e.preventDefault(),
        c.onMenu!({ x: e.clientX, y: e.clientY })
      )
    : undefined;
  return c.onOpen ? (
    <button
      type="button"
      data-kit="cell"
      onClick={c.onOpen}
      onContextMenu={menu}
      title={c.note}
      aria-label={c.note ?? c.label}
      aria-pressed={c.on ?? false}
      className={`${look(c)} cursor-pointer outline-none hover:border-sem-accent focus-visible:ring-2 focus-visible:ring-sem-accent`}
    >
      {body}
    </button>
  ) : (
    <span
      data-kit="cell"
      title={c.note}
      aria-label={c.note ?? c.label}
      className={look(c)}
    >
      {body}
    </span>
  );
}

/** 格子网格: 可带一行标题与一行说明 (图例); 没有格子时说清为什么空。 */
export function KitCellGrid({
  items,
  title,
  note,
  empty,
}: {
  items: KitGridCell[];
  title?: string;
  note?: string;
  empty?: string;
}) {
  if (!items.length) return <KitQuiet>{empty ?? "暂时没有"}</KitQuiet>;
  return (
    <div className="flex flex-col gap-2">
      {(title || note) && (
        <div className="flex items-baseline justify-between gap-2">
          {title && (
            <span className="text-sm font-medium text-sem-text">{title}</span>
          )}
          {note && (
            <span className="truncate text-xs text-sem-text-muted">{note}</span>
          )}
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
