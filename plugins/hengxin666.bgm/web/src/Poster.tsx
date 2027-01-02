// 海报: 全局只有这一种尺寸 (POSTER_W × 2:3), 今日更新, 各栏, 详情封面都用它; 原图什么比例都裁成一样大。
import { memo, useState, type CSSProperties, type ReactNode } from "react";
import { Skeleton } from "@hx/ui/ui/skeleton";

export const POSTER_W = 128;
export const POSTER_H = (POSTER_W * 3) / 2;

/** 尺寸只从这里进 CSS (--poster-w / --poster-h), 样式表里不再写数。 */
export function installPosterSize(root = document.documentElement) {
  root.style.setProperty("--poster-w", `${POSTER_W}px`);
  root.style.setProperty("--poster-h", `${POSTER_H}px`);
}

export const posterVt = (id: number) => `poster-${id}`;

type Props = { src?: string; alt: string; vt?: string; children?: ReactNode };

export const Poster = memo(function Poster({ src, alt, vt, children }: Props) {
  const [state, setState] = useState<"loading" | "ok" | "broken">(src ? "loading" : "broken");
  const style: CSSProperties | undefined = vt ? { viewTransitionName: vt } : undefined;
  return (
    <span className="poster" data-kit="poster" data-state={state} style={style}>
      {src && state !== "broken" ? (
        <img src={src} alt={alt} loading="lazy" decoding="async" draggable={false} onLoad={() => setState("ok")} onError={() => setState("broken")} />
      ) : (
        <span className="poster-fallback" aria-hidden>
          {alt.slice(0, 1)}
        </span>
      )}
      {children}
    </span>
  );
});

export function PosterSkeleton() {
  return <Skeleton className="poster poster-skeleton" data-kit="poster-skeleton" />;
}
