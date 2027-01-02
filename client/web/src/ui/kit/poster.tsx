import { Badge } from "@hx/ui/ui/badge";
import { Button } from "@hx/ui/ui/button";
import { Progress } from "@hx/ui/ui/progress";
import { ImageIcon } from "lucide-react";
import { isValidElement, useState, type ReactNode } from "react";
import { KIT_GAP, KIT_POSTER_GRID, KIT_POSTER_SPAN, KIT_RATIO, KIT_TYPE, KIT_W } from "./layout";
import { KitQuiet } from "./states";
import { KIT_BADGE, type KitTone } from "./tone";

// 媒体海报 (#909): 番剧, 书籍, 游戏, 搜索结果通用; 不认哪种媒体, 字段由调用方给
const PERCENT = 100;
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

function Cover({ src, alt, badge, tag, corner, bar, className = "" }: { src?: string; alt: string; badge?: KitPosterBadge; tag?: KitPosterTag; corner?: string; bar?: KitPosterProgress; className?: string }) {
  const [failed, setFailed] = useState(false);
  return (
    <span className={`relative block ${KIT_RATIO.poster.cls} w-full overflow-hidden rounded-md border border-sem-border bg-sem-muted ${className}`}>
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

// 子网格五行, 每部分写死在自己那一行; 缺的部分不出元素, 同一行别人有时轨道照样撑开, 所以同行的标题, 进度, 按钮上下对齐
const ROW = { cover: "row-start-1", title: "row-start-2", sub: "row-start-3", progress: "row-start-4", quick: "row-start-5" } as const;
// 盖在前四行上的透明按钮: 按钮里不能再套快捷按钮, 所以整张可点靠它, 内容在它上面但不接指针
const OPEN_AREA = "peer/open col-start-1 row-start-1 row-end-5 cursor-pointer rounded-md outline-none focus-visible:ring-2 focus-visible:ring-sem-accent";

/**
 * 一张海报: 2:3 封面 (取不到画占位, 高度不变), 左上角标, 标题两行截断, 次行, 底部进度 (有总数才画细条); onOpen 给了整张可点; quick 给了最下面常显一个全宽快捷按钮。
 * 第二版 (#2204): tag 左上状态标签 (有 tag 时不画 badge), corner 右上等宽角标, tags 卡下 #标签, hint 卡下带色点的一行提示, progress.at "cover" 画在封面底边。
 * #2625: 墙里是五行子网格 (封面, 标题, 次行, 进度, 快捷按钮), 同一行的各部分对齐。
 */
export function KitPoster({ title, cover, sub, badge, progress, dim, onOpen, quick, aux, row, tag, corner, tags, hint }: { title: string; cover?: string; sub?: ReactNode; badge?: KitPosterBadge; progress?: KitPosterProgress; dim?: boolean; onOpen?: () => void; quick?: KitPosterQuick; aux?: KitPosterQuick; row?: boolean; tag?: KitPosterTag; corner?: string; tags?: string[]; hint?: KitPosterBadge }) {
  const onCover = progress?.at === "cover";
  if (row) {
    const pic = <Cover src={cover} alt={title} badge={badge} tag={tag} corner={corner} bar={onCover ? progress : undefined} />;
    return <PosterRow {...{ title, sub, progress, dim, onOpen, quick, aux, tags, hint, pic }} />;
  }
  // 变淡只作用在卡片, 快捷按钮照常; 可点时内容不接指针, 点击落到下面的透明按钮
  const part = `col-start-1 min-w-0 ${dim ? "opacity-60" : ""} ${onOpen ? "pointer-events-none" : ""}`;
  const hasSub = sub || !!tags?.length || hint;
  return (
    <div data-kit="poster" className={`${KIT_POSTER_SPAN} text-left`}>
      {onOpen && <button type="button" onClick={onOpen} aria-label={title} title={title} className={OPEN_AREA} />}
      <Cover src={cover} alt={title} badge={badge} tag={tag} corner={corner} bar={onCover ? progress : undefined} className={`${part} ${ROW.cover} [&_img]:transition-transform peer-hover/open:[&_img]:scale-[1.03]`} />
      <span className={`${part} ${ROW.title} mt-1.5 line-clamp-2 min-h-[2lh] ${KIT_TYPE.title} leading-snug break-words text-sem-text`} title={title}>
        {title}
      </span>
      {hasSub && (
        <span className={`${part} ${ROW.sub} mt-1 flex flex-col gap-1.5`}>
          {sub && <span className={`truncate ${KIT_TYPE.sub} ${KIT_TYPE.num}`}>{sub}</span>}
          {!!tags?.length && <span className={`truncate ${KIT_TYPE.sub}`}>{tags.map((t) => `#${t}`).join(" ")}</span>}
          {hint && (
            <Badge variant="outline" dot={KIT_BADGE[hint.tone ?? "default"]} live={hint.live} className="max-w-full self-start truncate">
              {hint.text}
            </Badge>
          )}
        </span>
      )}
      {progress && !onCover && (
        <span className={`${part} ${ROW.progress} mt-1.5 flex flex-col gap-1 self-end`}>
          <span className={`${KIT_TYPE.sub} ${KIT_TYPE.num}`}>{posterProgressText(progress)}</span>
          {!!progress.n && <Progress value={pct(progress)} size="sm" aria-label={posterProgressText(progress)} />}
        </span>
      )}
      {quick && (
        <span className={`col-start-1 ${ROW.quick} mt-2 min-w-0 self-end`}>
          <QuickButton q={quick} />
        </span>
      )}
    </div>
  );
}

type RowProps = { title: string; sub?: ReactNode; progress?: KitPosterProgress; dim?: boolean; onOpen?: () => void; quick?: KitPosterQuick; aux?: KitPosterQuick; tags?: string[]; hint?: KitPosterBadge; pic: ReactNode };
// 横卡 (#2351 rows): 左 2:3 封面, 右标题, 次行, #标签, 提示, 进度; 右下 aux (次按钮, 描边) 与 quick (主按钮) 并排, 点它们不触发整张
function PosterRow({ title, sub, progress, dim, onOpen, quick, aux, tags, hint, pic }: RowProps) {
  const onCover = progress?.at === "cover";
  const text = (
    <>
      <span className={`${KIT_W.posterRow} shrink-0`}>{pic}</span>
      <span className="flex min-w-0 flex-1 flex-col gap-1 py-0.5">
        <span className={`line-clamp-2 ${KIT_TYPE.title} leading-snug break-words text-sem-text`} title={title}>
          {title}
        </span>
        {sub && <span className={`truncate ${KIT_TYPE.sub} ${KIT_TYPE.num}`}>{sub}</span>}
        {!!tags?.length && <span className={`truncate ${KIT_TYPE.sub}`}>{tags.map((t) => `#${t}`).join(" ")}</span>}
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

const RAIL_ITEM = `${KIT_W.poster} shrink-0 snap-start`;

/** 海报网格: 固定列宽 (KIT_TRACK.poster) 从左排, 任何容器里同尺寸, 窄屏至少 3 列; 每格包一层子网格, 同行对齐; rail 一行横滑, rows 一张一行; 没有海报时画 empty 一句空态 (KitQuiet), 不给就不画。 */
export function KitPosterGrid({ children, empty, layout = "wall" }: { children: ReactNode[]; empty?: ReactNode; layout?: KitPosterLayout }) {
  if (!children.length) return empty ? <KitQuiet icon={<ImageIcon />}>{empty}</KitQuiet> : null;
  if (layout === "rail")
    return (
      <div data-kit="poster-rail" className={`-mx-1 flex snap-x ${KIT_GAP.rail} overflow-x-auto px-1 pb-2`}>
        {children.map((c, i) => (
          <div key={isValidElement(c) && c.key !== null ? c.key : i} className={RAIL_ITEM}>
            {c}
          </div>
        ))}
      </div>
    );
  if (layout === "rows")
    return (
      <div data-kit="poster-rows" className={`flex min-w-0 flex-col ${KIT_GAP.rows}`}>
        {children}
      </div>
    );
  return (
    <div data-kit="poster-grid" className={`grid ${KIT_GAP.posterX}`} style={KIT_POSTER_GRID}>
      {children.map((c, i) => (
        <div key={isValidElement(c) && c.key !== null ? c.key : i} className={`${KIT_POSTER_SPAN} ${KIT_GAP.posterCardEnd}`}>
          {c}
        </div>
      ))}
    </div>
  );
}
