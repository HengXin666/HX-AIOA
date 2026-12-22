import { Badge } from "@hx/ui/ui/badge";
import { Button } from "@hx/ui/ui/button";
import { Progress } from "@hx/ui/ui/progress";
import { ImageIcon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { KitQuiet } from "./states";
import { KIT_BADGE, type KitTone } from "./tone";

// 媒体海报 (#909): 番剧, 书籍, 游戏, 搜索结果通用; 不认哪种媒体, 字段由调用方给
const PERCENT = 100;
// 列宽下限: 宽屏每张约 8rem; 窄屏按 (宽 - 两道间距) / 3 取, 保证至少 3 列
const GRID = { gridTemplateColumns: "repeat(auto-fill, minmax(min(8rem, calc((100% - 1rem) / 3)), 1fr))" } as const;

export type KitPosterBadge = { text: string; tone?: KitTone; live?: boolean };
export type KitPosterProgress = { i: number; n?: number; label?: string };
/** 卡片底部常显的全宽快捷按钮 (#1069): 点它只跑 onQuick, 不触发 onOpen; busy 时转圈禁用。 */
export type KitPosterQuick = { label: string; tone?: KitTone; busy?: boolean; disabled?: boolean; onQuick: () => void };

/** 进度文字: "看到 9/13"; 不知道总数时 "读到 42"。 */
export const posterProgressText = (p: KitPosterProgress) => `${p.label ? `${p.label} ` : ""}${p.i}${p.n ? `/${p.n}` : ""}`;

function Cover({ src, alt, badge }: { src?: string; alt: string; badge?: KitPosterBadge }) {
  const [failed, setFailed] = useState(false);
  return (
    <span className="relative block aspect-[2/3] w-full overflow-hidden rounded-md border border-sem-border bg-sem-muted">
      {src && !failed ? (
        <img src={src} alt={alt} loading="lazy" referrerPolicy="no-referrer" onError={() => setFailed(true)} className="size-full object-cover" />
      ) : (
        <span aria-hidden className="absolute inset-0 grid place-items-center text-sem-text-muted">
          <ImageIcon className="size-6" />
        </span>
      )}
      {badge && (
        <Badge variant="outline" dot={KIT_BADGE[badge.tone ?? "default"]} live={badge.live} className="absolute top-1.5 left-1.5 max-w-[calc(100%-0.75rem)] truncate bg-sem-background/85 backdrop-blur-sm">
          {badge.text}
        </Badge>
      )}
    </span>
  );
}

function QuickButton({ q }: { q: KitPosterQuick }) {
  return (
    <Button
      type="button"
      size="sm"
      variant={q.tone === "danger" ? "destructive" : "default"}
      className="w-full"
      disabled={q.busy || q.disabled}
      aria-busy={q.busy || undefined}
      onClick={(e) => {
        e.stopPropagation();
        q.onQuick();
      }}
    >
      {q.label}
    </Button>
  );
}

/** 一张海报: 2:3 封面 (取不到画占位, 高度不变), 左上角标, 标题两行截断, 次行, 底部进度 (有总数才画细条); onOpen 给了整张可点; quick 给了最下面常显一个全宽快捷按钮。 */
export function KitPoster({ title, cover, sub, badge, progress, dim, onOpen, quick }: { title: string; cover?: string; sub?: ReactNode; badge?: KitPosterBadge; progress?: KitPosterProgress; dim?: boolean; onOpen?: () => void; quick?: KitPosterQuick }) {
  const body = (
    <>
      <Cover src={cover} alt={title} badge={badge} />
      <span className="line-clamp-2 min-h-[2lh] text-sm leading-snug font-medium break-words text-sem-text" title={title}>
        {title}
      </span>
      {sub && <span className="truncate text-xs text-sem-text-muted">{sub}</span>}
      {progress && (
        <span className="flex flex-col gap-1">
          <span className="text-xs text-sem-text-muted tabular-nums">{posterProgressText(progress)}</span>
          {!!progress.n && <Progress value={Math.min(PERCENT, (progress.i / progress.n) * PERCENT)} size="sm" aria-label={posterProgressText(progress)} />}
        </span>
      )}
    </>
  );
  const look = `flex min-w-0 flex-col gap-1.5 text-left ${dim ? "opacity-60" : ""}`;
  const card = onOpen ? (
    <button type="button" data-kit={quick ? undefined : "poster"} onClick={onOpen} aria-label={title} className={`${look} cursor-pointer rounded-md outline-none focus-visible:ring-2 focus-visible:ring-sem-accent [&:hover_img]:scale-[1.03] [&_img]:transition-transform`}>
      {body}
    </button>
  ) : (
    <div data-kit={quick ? undefined : "poster"} className={look}>
      {body}
    </div>
  );
  if (!quick) return card;
  // 按钮不能套在整张可点的 button 里, 所以外面再包一层; 变淡只作用在卡片, 快捷按钮照常可点
  return (
    <div data-kit="poster" className="flex min-w-0 flex-col gap-2">
      {card}
      <QuickButton q={quick} />
    </div>
  );
}

/** 海报网格: 列数随宽度自适应, 窄屏至少 3 列; 没有海报时画 empty 一句空态 (KitQuiet), 不给就不画。 */
export function KitPosterGrid({ children, empty }: { children: ReactNode[]; empty?: ReactNode }) {
  if (!children.length) return empty ? <KitQuiet icon={<ImageIcon />}>{empty}</KitQuiet> : null;
  return (
    <div data-kit="poster-grid" className="grid gap-x-2 gap-y-4" style={GRID}>
      {children}
    </div>
  );
}
