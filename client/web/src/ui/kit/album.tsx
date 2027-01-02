import { Button } from "@hx/ui/ui/button";
import { Spin } from "@hx/ui/ui/spin";
import { FileImage } from "lucide-react";
import { KIT_GAP, KIT_RATIO, kitCols } from "./layout";

// 多张图的宫格 (与安卓 kit KitAlbum 同名, docs/design/ui-spec/patterns/image.md): cols 列方形格; 给了 max 只画前 max 格, 多的在最后一格盖 "+N";
// 格下可带一行说明; src 是 undefined 时还没取到 (wait 时转圈), null 是取不到; 点一格交给调用方 (KitImageViewer 左右翻)
export type KitAlbumTile = { key: string; src: string | null | undefined; alt: string; caption?: string; wait?: boolean; note?: string };

/** 消息里连着的图: 2 张并排, 3 到 4 张 2x2, 更多时第 4 格 +N (同安卓 KIT_ALBUM_MAX / kitAlbumCols)。 */
export const KIT_ALBUM_MAX = 4;
export const kitAlbumCols = (n: number): number => (n <= 1 ? 1 : 2);

function Tile({ t, more, onOpen }: { t: KitAlbumTile; more: number; onOpen: () => void }) {
  return (
    <figure className="flex min-w-0 flex-col gap-1">
      <Button variant="ghost" className={`relative ${KIT_RATIO.square.cls} h-auto w-full overflow-hidden rounded-md! border border-sem-border p-0`} aria-label={`查看 ${t.caption ?? t.alt}`} title={t.caption ?? t.alt} onClick={onOpen}>
        {t.src ? (
          <img src={t.src} alt={t.alt} loading="lazy" className="size-full object-cover" />
        ) : (
          <span className="flex min-w-0 flex-col items-center gap-1 px-2 text-xs text-sem-text-muted">
            {t.wait ? <Spin /> : <FileImage />}
            {t.note && <span>{t.note}</span>}
          </span>
        )}
        {more > 0 && <span className="absolute inset-0 grid place-items-center bg-sem-background/70 text-xl font-medium text-sem-text backdrop-blur-sm">+{more}</span>}
      </Button>
      {t.caption && <figcaption className="truncate px-0.5 text-xs text-sem-text-muted">{t.caption}</figcaption>}
    </figure>
  );
}

export function KitAlbum({ tiles, cols = kitAlbumCols(tiles.length), max, onOpen, className = "" }: { tiles: KitAlbumTile[]; cols?: number; max?: number; onOpen: (index: number) => void; className?: string }) {
  const shown = max ? tiles.slice(0, max) : tiles;
  const more = tiles.length - shown.length;
  return (
    <div data-kit="album" className={`grid ${KIT_GAP.tile} ${className}`} style={kitCols(cols)}>
      {shown.map((t, i) => (
        <Tile key={t.key} t={t} more={i === shown.length - 1 ? more : 0} onOpen={() => onOpen(i)} />
      ))}
    </div>
  );
}
