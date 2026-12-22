import { tenancyLabel, type GalleryShot } from "@hx-aioa/protocol";
import { Badge } from "@hx/ui/ui/badge";
import { Button } from "@hx/ui/ui/button";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useState } from "react";
import { useAsset, type Detail, type PluginItem } from "../../../core/plugins";
import { FitBadge, PluginIcon, platformLabel } from "./parts";
import { KitBlock, KitOverlay, KitRow, KitRowGroup } from "../../kit";

// 详情页的展示部分 (#203, 对照安卓 PluginShowcase.kt): 头部, 分类与标签, 截图, 分面与适用范围

export function ShowHead({ d, ver }: { d: Detail; ver: string }) {
  const e = d.manifest;
  return (
    <div className="flex flex-col gap-3 px-1">
      <div className="flex items-center gap-4">
        <PluginIcon name={e.icon || "puzzle"} url={d.iconUrl} size="lg" />
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-xl font-semibold tracking-tight">{e.name}</h1>
          <p className="truncate font-mono text-xs text-muted-foreground">{[e.id, ver, e.author].filter(Boolean).join(" · ")}</p>
        </div>
        <FitBadge fit={(d as { client?: PluginItem["client"] }).client} />
      </div>
      {e.summary && <p className="text-sm leading-relaxed text-muted-foreground">{e.summary}</p>}
      {Boolean(e.category?.length || e.tags?.length) && (
        <div className="flex flex-wrap gap-1.5">
          {(e.category ?? []).map((c) => (
            <Badge key={c} variant="secondary">
              {c}
            </Badge>
          ))}
          {(e.tags ?? []).map((t) => (
            <Badge key={t} variant="outline">
              #{t}
            </Badge>
          ))}
        </div>
      )}
    </div>
  );
}

/** 截图: 横向滑动, 点开全屏看, 左右切换。 */
export function Gallery({ shots }: { shots: GalleryShot[] }) {
  const [open, setOpen] = useState<number | null>(null);
  if (!shots.length) return null;
  const cur = open === null ? null : shots[open];
  const step = (n: number) => setOpen((i) => (i === null ? null : (i + n + shots.length) % shots.length));
  return (
    <>
      <div className="-mx-1 flex snap-x gap-3 overflow-x-auto px-1 pb-1">
        {shots.map((s, i) => (
          <button key={s.url} type="button" onClick={() => setOpen(i)} className="shrink-0 snap-start overflow-hidden rounded-xl border border-border bg-muted text-left">
            <Shot url={s.url} className="h-56 w-auto max-w-[80vw] object-cover sm:h-64" />
            {s.caption && <span className="block truncate px-2 py-1 text-xs text-muted-foreground">{s.caption}</span>}
          </button>
        ))}
      </div>
      <KitOverlay open={cur !== null} onClose={() => setOpen(null)} size="lg" title={cur?.caption || `截图 ${(open ?? 0) + 1} / ${shots.length}`} bodyClass="items-center">
        {cur && <Shot url={cur.url} className="max-h-[75vh] w-auto max-w-full rounded-lg object-contain" />}
        {shots.length > 1 && (
          <div className="flex gap-2">
            <Button size="sm" variant="outline" onClick={() => step(-1)}>
              <ChevronLeft />
              上一张
            </Button>
            <Button size="sm" variant="outline" onClick={() => step(1)}>
              下一张
              <ChevronRight />
            </Button>
          </div>
        )}
      </KitOverlay>
    </>
  );
}

function Shot({ url, className }: { url: string; className: string }) {
  const src = useAsset(url);
  return src ? <img src={src} alt="" className={className} /> : <span className={`block aspect-[9/16] bg-muted ${className}`} />;
}

/** 分面与适用范围: 作者不用写, 服务端从清单推出来。 */
export function Facets({ d }: { d: Detail }) {
  const f = d.facets;
  const t = d.manifest.tenancy;
  if (!f && !t) return null;
  return (
    <KitBlock title="适用范围与特性" hint={t ? `适用范围: ${tenancyLabel(t)}` : undefined}>
      {f && (
        <KitRowGroup inset={false}>
          <KitRow size="sm" title="平台" value={f.platforms.map(platformLabel).join(", ")} />
          <KitRow size="sm" title="需要 Agent" value={f.agent ? "是" : "否"} />
          <KitRow size="sm" title="带服务端代码" value={f.server ? "是" : "否"} />
          <KitRow size="sm" title="连接外部服务" value={f.external.length ? f.external.join(", ") : "不连"} />
        </KitRowGroup>
      )}
    </KitBlock>
  );
}
