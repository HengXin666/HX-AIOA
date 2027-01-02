import { Badge } from "@hx/ui/ui/badge";
import { Button } from "@hx/ui/ui/button";
import { Progress } from "@hx/ui/ui/progress";
import { ImageIcon } from "lucide-react";
import { isValidElement, useState, type ReactNode } from "react";
import { KitQuiet } from "./states";
import { KIT_BADGE, type KitTone } from "./tone";

// 媒体海报 (#909): 番剧, 书籍, 游戏, 搜索结果通用; 不认哪种媒体, 字段由调用方给
const PERCENT = 100;
// 列宽下限: 宽屏每张约 8rem; 窄屏按 (宽 - 两道间距) / 3 取, 保证至少 3 列
const GRID = { gridTemplateColumns: "repeat(auto-fill, minmax(min(8rem, calc((100% - 1rem) / 3)), 1fr))" } as const;
// 排法 (#2351): wall 海报墙; rail 一行横滑 (继续观看); rows 左封面右文字的横卡, 一张一行
export type KitPosterLayout = "wall" | "rail" | "rows";

export type KitPosterBadge = { text: string; tone?: KitTone; live?: boolean };
/** at "cover" (#2204): 只在封面底边画 2px 主色细条, 卡下不写进度字。 */
export type KitPosterProgress = { i: number; n?: number; label?: string; at?: "cover" };
/** 左上状态标签 (#2204, 对齐博客 PosterCard 第三版): 统一深灰底白字, on 时字用主色。 */
export type KitPosterTag = { text: string; on?: boolean };
/** 卡片底部常显的全宽快捷按钮 (#1069): 点它只跑 onQuick, 不触发 onOpen; busy 时转圈禁用。 */
export type KitPosterQuick = { label: string; tone?: KitTone; busy?: boolean; disabled?: boolean; onQuick: () => void };

/** 进度文字: "看到 9/13"; 不知道总数时 "读到 42"。 */
export const posterProgressText = (p: KitPosterProgress) => `${p.label ? `${p.label} ` : ""}${p.i}${p.n ? `/${p.n}` : ""}`;

const pct = (p: KitPosterProgress) => (p.n ? Math.min(PERCENT, (p.i / p.n) * PERCENT) : 0);

function Cover({ src, alt, badge, tag, corner, bar }: { src?: string; alt: string; badge?: KitPosterBadge; tag?: KitPosterTag; corner?: string; bar?: KitPosterProgress }) {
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
      {tag && (
        <span data-on={tag.on || undefined} className="absolute top-1.5 left-1.5 max-w-[calc(100%-4rem)] truncate rounded-sm bg-black/70 px-1.5 py-0.5 text-[11px] leading-4 font-medium text-white data-[on]:text-sem-accent">
          {tag.text}
        </span>
      )}
      {corner && <span className="absolute top-1.5 right-1.5 rounded-sm bg-black/70 px-1.5 py-0.5 font-mono text-[11px] leading-4 text-white tabular-nums">{corner}</span>}
      {bar && !!bar.n && (
        <span role="progressbar" aria-valuenow={Math.round(pct(bar))} aria-valuemin={0} aria-valuemax={PERCENT} aria-label={posterProgressText(bar)} className="absolute inset-x-0 bottom-0 h-[2px] bg-black/40">
          <span className="block h-full bg-sem-accent" style={{ width: `${pct(bar)}%` }} />
        </span>
      )}
      {badge && !tag && (
        <Badge variant="outline" dot={KIT_BADGE[badge.tone ?? "default"]} live={badge.live} className="absolute top-1.5 left-1.5 max-w-[calc(100%-0.75rem)] truncate bg-sem-background/85 backdrop-blur-sm">
          {badge.text}
        </Badge>
      )}
    </span>
  );
}

// aux: 次按钮 (描边); inRow: 横卡里并排, 不占满
function QuickButton({ q, aux, inRow }: { q: KitPosterQuick; aux?: boolean; inRow?: boolean }) {
  return (
    <Button
      type="button"
      size="sm"
      variant={aux ? "outline" : q.tone === "danger" ? "destructive" : "default"}
      className={inRow ? undefined : "w-full"}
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

/**
 * 一张海报: 2:3 封面 (取不到画占位, 高度不变), 左上角标, 标题两行截断, 次行, 底部进度 (有总数才画细条); onOpen 给了整张可点; quick 给了最下面常显一个全宽快捷按钮。
 * 第二版 (#2204): tag 左上状态标签 (有 tag 时不画 badge), corner 右上等宽角标, tags 卡下 #标签, hint 卡下带色点的一行提示, progress.at "cover" 画在封面底边。
 */
export function KitPoster({ title, cover, sub, badge, progress, dim, onOpen, quick, aux, row, tag, corner, tags, hint }: { title: string; cover?: string; sub?: ReactNode; badge?: KitPosterBadge; progress?: KitPosterProgress; dim?: boolean; onOpen?: () => void; quick?: KitPosterQuick; aux?: KitPosterQuick; row?: boolean; tag?: KitPosterTag; corner?: string; tags?: string[]; hint?: KitPosterBadge }) {
  const onCover = progress?.at === "cover";
  const pic = <Cover src={cover} alt={title} badge={badge} tag={tag} corner={corner} bar={onCover ? progress : undefined} />;
  if (row) return <PosterRow {...{ title, sub, progress, dim, onOpen, quick, aux, tags, hint, pic }} />;
  const body = (
    <>
      {pic}
      <span className="line-clamp-2 min-h-[2lh] text-sm leading-snug font-medium break-words text-sem-text" title={title}>
        {title}
      </span>
      {sub && <span className="truncate text-xs text-sem-text-muted tabular-nums">{sub}</span>}
      {!!tags?.length && <span className="truncate text-xs text-sem-text-muted">{tags.map((t) => `#${t}`).join(" ")}</span>}
      {hint && (
        <Badge variant="outline" dot={KIT_BADGE[hint.tone ?? "default"]} live={hint.live} className="max-w-full self-start truncate">
          {hint.text}
        </Badge>
      )}
      {progress && !onCover && (
        <span className="flex flex-col gap-1">
          <span className="text-xs text-sem-text-muted tabular-nums">{posterProgressText(progress)}</span>
          {!!progress.n && <Progress value={pct(progress)} size="sm" aria-label={posterProgressText(progress)} />}
        </span>
      )}
    </>
  );
  // w-full: 按钮默认按内容收缩宽度 (网格与横滑里不拉伸), 不写就每张随最长那行字变宽, 封面跟着大小不一
  const look = `flex w-full min-w-0 flex-col gap-1.5 text-left ${dim ? "opacity-60" : ""}`;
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
    <div data-kit="poster" className="flex w-full min-w-0 flex-col gap-2">
      {card}
      <QuickButton q={quick} />
    </div>
  );
}

type RowProps = { title: string; sub?: ReactNode; progress?: KitPosterProgress; dim?: boolean; onOpen?: () => void; quick?: KitPosterQuick; aux?: KitPosterQuick; tags?: string[]; hint?: KitPosterBadge; pic: ReactNode };
// 横卡 (#2351 rows): 左 2:3 封面, 右标题, 次行, #标签, 提示, 进度; 右下 aux (次按钮, 描边) 与 quick (主按钮) 并排, 点它们不触发整张
function PosterRow({ title, sub, progress, dim, onOpen, quick, aux, tags, hint, pic }: RowProps) {
  const onCover = progress?.at === "cover";
  const text = (
    <>
      <span className="w-20 shrink-0">{pic}</span>
      <span className="flex min-w-0 flex-1 flex-col gap-1 py-0.5">
        <span className="line-clamp-2 text-sm leading-snug font-medium break-words text-sem-text" title={title}>
          {title}
        </span>
        {sub && <span className="truncate text-xs text-sem-text-muted tabular-nums">{sub}</span>}
        {!!tags?.length && <span className="truncate text-xs text-sem-text-muted">{tags.map((t) => `#${t}`).join(" ")}</span>}
        {hint && (
          <Badge variant="outline" dot={KIT_BADGE[hint.tone ?? "default"]} live={hint.live} className="max-w-full self-start truncate">
            {hint.text}
          </Badge>
        )}
        {progress && !onCover && !!progress.n && <Progress value={pct(progress)} size="sm" aria-label={posterProgressText(progress)} className="mt-auto" />}
      </span>
    </>
  );
  const look = `flex min-w-0 flex-1 gap-3 text-left ${dim ? "opacity-60" : ""}`;
  return (
    <div data-kit="poster" data-row="" className="flex min-w-0 items-stretch gap-2 rounded-md">
      {onOpen ? (
        <button type="button" onClick={onOpen} aria-label={title} className={`${look} cursor-pointer rounded-md outline-none focus-visible:ring-2 focus-visible:ring-sem-accent [&:hover_img]:scale-[1.03] [&_img]:transition-transform`}>
          {text}
        </button>
      ) : (
        <div className={look}>{text}</div>
      )}
      {(aux || quick) && (
        <span className="flex shrink-0 items-end gap-2">
          {aux && <QuickButton q={aux} aux inRow />}
          {quick && <QuickButton q={quick} inRow />}
        </span>
      )}
    </div>
  );
}

const RAIL_ITEM = "w-32 shrink-0 snap-start";

/** 海报网格: 列数随宽度自适应, 窄屏至少 3 列; rail 一行横滑, rows 一张一行; 没有海报时画 empty 一句空态 (KitQuiet), 不给就不画。 */
export function KitPosterGrid({ children, empty, layout = "wall" }: { children: ReactNode[]; empty?: ReactNode; layout?: KitPosterLayout }) {
  if (!children.length) return empty ? <KitQuiet icon={<ImageIcon />}>{empty}</KitQuiet> : null;
  if (layout === "rail")
    return (
      <div data-kit="poster-rail" className="-mx-1 flex snap-x gap-2 overflow-x-auto px-1 pb-2">
        {children.map((c, i) => (
          <div key={isValidElement(c) && c.key !== null ? c.key : i} className={RAIL_ITEM}>
            {c}
          </div>
        ))}
      </div>
    );
  if (layout === "rows")
    return (
      <div data-kit="poster-rows" className="flex min-w-0 flex-col gap-3">
        {children}
      </div>
    );
  return (
    <div data-kit="poster-grid" className="grid gap-x-2 gap-y-4" style={GRID}>
      {children}
    </div>
  );
}
