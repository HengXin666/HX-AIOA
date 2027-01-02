import { Badge } from "@hx/ui/ui/badge";
import { Button } from "@hx/ui/ui/button";
import { ImageIcon, Star, StarHalf } from "lucide-react";
import { useState, type CSSProperties, type ReactNode } from "react";
import { KitAvatar } from "./avatar";
import { KitFacts, type KitCell } from "./data";
import { KIT_RATIO, KIT_W } from "./layout";
import { KitOverlay } from "./overlay";
import { KIT_BADGE, type KitTone } from "./tone";

// 条目页的媒体件 (#2351, Animeko 条目页): 条目头 KitHero, 评分 KitRating, 底部弹层 KitSheet (Web 只做电脑宽度, 居中弹窗), 星级与行首缩略图
const STARS = 5;
const HALF = 0.5;
const MUTED = "text-xs text-sem-text-muted";
const STAR_PX = { sm: "size-3", md: "size-4" } as const;
const THUMB = { thumb: "size-10 rounded-md", poster: "h-15 w-10 rounded-sm" } as const;

export type KitStarsSize = keyof typeof STAR_PX;
/** 只读星级: value 是 0 到 max 的数, 折成 5 颗 (半颗按 0.5 取整)。 */
export function KitStars({ value, max, size = "sm" }: { value: number; max: number; size?: KitStarsSize }) {
  const v = Math.round(((Math.max(0, Math.min(value, max)) / max) * STARS) / HALF) * HALF;
  return (
    <span role="img" aria-label={`${value} / ${max}`} className="inline-flex items-center gap-px text-sem-accent">
      {Array.from({ length: STARS }, (_, i) => {
        const c = STAR_PX[size];
        if (v >= i + 1) return <Star key={i} aria-hidden className={`${c} fill-current`} />;
        if (v >= i + HALF) return <StarHalf key={i} aria-hidden className={`${c} fill-current`} />;
        return <Star key={i} aria-hidden className={`${c} text-sem-text-muted/40`} />;
      })}
    </span>
  );
}

export type KitThumbShape = "thumb" | "round" | "poster";
/** 行首缩略图: round 是圆形头像 (外站图, KitAvatar), thumb 方角, poster 2:3 小封面; 取不到画占位, 不塌版。 */
export function KitThumb({ url, shape = "thumb", alt }: { url: string; shape?: KitThumbShape; alt: string }) {
  const [failed, setFailed] = useState(false);
  if (shape === "round") return <KitAvatar face={{ kind: "other", src: url }} name={alt} size="lg" />;
  return (
    <span className={`relative block shrink-0 overflow-hidden border border-sem-border bg-sem-muted ${THUMB[shape]}`}>
      {failed ? (
        <span aria-hidden className="absolute inset-0 grid place-items-center text-sem-text-muted">
          <ImageIcon className="size-4" />
        </span>
      ) : (
        <img src={url} alt={alt} loading="lazy" referrerPolicy="no-referrer" onError={() => setFailed(true)} className="size-full object-cover" />
      )}
    </span>
  );
}

export type KitRatingProps = { score: number; max: number; count?: number; rank?: number; mine?: number; label?: string; onOpen?: () => void; compact?: boolean };
const fmtScore = (n: number) => (Number.isInteger(n) ? n.toFixed(1) : String(n));

/** 只读评分: 大号分数 + 星级, 评分人数, 排名, 我的评分 (0 是没打, 不写); onOpen 给了整块可点 (如打开打分弹层)。 */
export function KitRating({ score, max, count, rank, mine, label, onOpen, compact }: KitRatingProps) {
  const meta = [count !== undefined ? `${count} 人评分` : "", rank ? `#${rank}` : ""].filter(Boolean).join(" · ");
  const body = (
    <>
      <span className={`font-semibold text-sem-text tabular-nums ${compact ? "text-2xl" : "text-3xl"}`}>{fmtScore(score)}</span>
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="flex items-center gap-1.5">
          <KitStars value={score} max={max} size="md" />
          {label && <span className={MUTED}>{label}</span>}
        </span>
        {meta && <span className={`${MUTED} tabular-nums`}>{meta}</span>}
        {!!mine && <span className={`${MUTED} tabular-nums`}>我的评分 <span className="font-medium text-sem-accent">{mine}</span></span>}
      </span>
    </>
  );
  const look = "flex items-center gap-3 text-left";
  if (!onOpen) return <div data-kit="rating" className={look}>{body}</div>;
  return (
    <button type="button" data-kit="rating" onClick={onOpen} className={`${look} -m-1 cursor-pointer rounded-md p-1 outline-none hover:bg-sem-muted focus-visible:ring-2 focus-visible:ring-sem-accent`}>
      {body}
    </button>
  );
}

export type KitHeroBadge = { text: string; tone?: KitTone; live?: boolean };
/** 条目头: 封面压在模糊背景上 (backdrop 不给用封面), 标题, 次行, 元信息小事实, 标签, 评分与按钮; 只放在界面最前。 */
export function KitHero({ title, cover, backdrop, sub, facts, badges, rating, actions }: { title: string; cover?: string; backdrop?: string; sub?: ReactNode; facts?: KitCell[]; badges?: KitHeroBadge[]; rating?: KitRatingProps; actions?: ReactNode }) {
  const [failed, setFailed] = useState(false);
  const [bgFailed, setBgFailed] = useState(false);
  const bg = bgFailed ? undefined : (backdrop ?? cover);
  return (
    <section data-kit="hero" className="relative isolate overflow-hidden rounded-xl border border-sem-border bg-sem-card">
      {bg && (
        <span aria-hidden className="absolute inset-0 -z-10">
          <img src={bg} alt="" referrerPolicy="no-referrer" onError={() => setBgFailed(true)} className="size-full scale-110 object-cover opacity-40 blur-2xl" />
          <span className="absolute inset-0 bg-gradient-to-t from-sem-card via-sem-card/80 to-sem-card/40" />
        </span>
      )}
      <div className="flex min-w-0 gap-4 p-4">
        <span className={`relative block ${KIT_RATIO.poster.cls} ${KIT_W.hero} shrink-0 overflow-hidden rounded-md border border-sem-border bg-sem-muted shadow-sm`}>
          {cover && !failed ? (
            <img src={cover} alt={title} referrerPolicy="no-referrer" onError={() => setFailed(true)} className="size-full object-cover" />
          ) : (
            <span aria-hidden className="absolute inset-0 grid place-items-center text-sem-text-muted">
              <ImageIcon className="size-6" />
            </span>
          )}
        </span>
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <div className="flex min-w-0 flex-col gap-0.5">
            <h2 className="line-clamp-2 text-xl leading-tight font-semibold break-words text-sem-text" title={title}>
              {title}
            </h2>
            {sub && <span className="text-sm text-sem-text-muted tabular-nums">{sub}</span>}
          </div>
          {!!facts?.length && (
            <span className="text-sm text-sem-text-muted">
              <KitFacts items={facts} inline />
            </span>
          )}
          {!!badges?.length && (
            <span className="flex flex-wrap gap-1">
              {badges.map((b, i) => (
                <Badge key={`${b.text}-${i}`} variant="outline" dot={KIT_BADGE[b.tone ?? "default"]} live={b.live}>
                  {b.text}
                </Badge>
              ))}
            </span>
          )}
          {rating && <KitRating {...rating} compact />}
          {actions && <div className="mt-auto flex flex-wrap items-center gap-2 pt-1">{actions}</div>}
        </div>
      </div>
    </section>
  );
}

/** 底部弹层: 页上一个按钮 (label, icon), 点开是居中弹窗 (KitOverlay; 安卓从底部弹出), 里面任意内容; 关掉回到原滚动位置。style 给门户里的内容 (插件主色)。 */
export function KitSheet({ label, icon, title, tone = "default", style, children }: { label: string; icon?: ReactNode; title?: string; tone?: "default" | "primary"; style?: CSSProperties; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button type="button" size="sm" variant={tone === "primary" ? "default" : "outline"} aria-haspopup="dialog" data-kit="sheet" onClick={() => setOpen(true)} className="self-start">
        {icon}
        {label}
      </Button>
      <KitOverlay open={open} onClose={() => setOpen(false)} title={title ?? label} size="lg">
        <div className="flex min-w-0 flex-col gap-4" style={style}>
          {children}
        </div>
      </KitOverlay>
    </>
  );
}
