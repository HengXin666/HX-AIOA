import { THEME_SEEDS, tenancyLabel, type GalleryShot, type ThemeMode, type ThemeSeeds, type ThemeShown } from "@hx-aioa/protocol";
import { Badge } from "@hx/ui/ui/badge";
import { Button } from "@hx/ui/ui/button";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useState, type ReactNode } from "react";
import { useAsset, type Detail, type PluginItem } from "../../../core/plugins";
import { mountCount, permRows } from "./detail-model";
import { FitBadge, PluginMedia, platformLabel } from "./parts";
import { KitBlock, KitMetric, KitOverlay } from "../../kit";

// 详情页的展示部分 (#203, 对照安卓 PluginShowcase.kt): 页头, 分类与标签, 主题色板, 截图, 分面与适用范围

const MODE_TEXT: Record<ThemeMode, string> = { dark: "深色", light: "浅色" };
const MATERIAL_TEXT: Record<string, string> = { flat: "平面", paper: "纸面", glass: "玻璃", relief: "浮雕", solid: "实底" };
// 色板里列出的 seed: 底, 面, 卡, 线, 正文, 次要, 强调, 链接, 语义三色
const SWATCH_SEEDS = THEME_SEEDS.filter((k) => k !== "accentText" && k !== "codeBg");

/** 页头: 图标, 名字, 一行元信息, 右边是主操作 (开关 / 安装 / 放行) 与 ⋯; 下面一句简介 */
export function ShowHead({ d, ver, action }: { d: Detail; ver: string; action?: ReactNode }) {
  const e = d.manifest;
  const f = d.facets;
  const meta = [ver, e.author, f?.platforms.map(platformLabel).join(" / "), f?.server ? "带服务端" : "", f?.agent ? "需要 Agent" : ""].filter(Boolean);
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-start gap-3">
        <PluginMedia id={e.id} icon={e.icon} url={d.iconUrl} themes={d.themes} size="md" />
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-xl font-semibold tracking-tight">{e.name}</h1>
          <p className="truncate text-xs text-muted-foreground">{meta.join(" · ")}</p>
          <p className="truncate font-mono text-xs text-muted-foreground">{e.id}</p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <FitBadge fit={(d as { client?: PluginItem["client"] }).client} />
          {action}
        </div>
      </div>
      {e.summary && <p className="text-sm leading-relaxed text-muted-foreground">{e.summary}</p>}
    </div>
  );
}

/** 分类与标签 */
export function Tags({ d }: { d: Detail }) {
  const e = d.manifest;
  if (!e.category?.length && !e.tags?.length) return null;
  return (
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
  );
}

/** 迷你窗口: 用主题自己的 seed 画侧栏, 内容面, 一张卡, 正文条与强调色按钮 (颜色全来自主题数据) */
function MiniWindow({ s }: { s: ThemeSeeds }) {
  return (
    <div className="flex h-24 overflow-hidden rounded-lg border border-border" style={{ background: s.canvas }} aria-hidden>
      <div className="flex w-1/4 flex-col gap-1.5 p-2" style={{ background: s.sidebar }}>
        <span className="h-1.5 w-3/4 rounded-full" style={{ background: s.textMuted }} />
        <span className="h-1.5 w-full rounded-full" style={{ background: s.accent }} />
        <span className="h-1.5 w-2/3 rounded-full" style={{ background: s.textMuted }} />
      </div>
      <div className="m-1.5 flex flex-1 flex-col gap-1.5 rounded-md p-2" style={{ background: s.sheet, boxShadow: `inset 0 0 0 1px ${s.border}` }}>
        <span className="h-1.5 w-1/2 rounded-full" style={{ background: s.text }} />
        <div className="flex flex-col gap-1 rounded p-1.5" style={{ background: s.card }}>
          <span className="h-1 w-5/6 rounded-full" style={{ background: s.textMuted }} />
          <span className="h-1 w-2/3 rounded-full" style={{ background: s.link }} />
        </div>
        <span className="mt-auto h-2.5 w-8 self-end rounded" style={{ background: s.accent }} />
      </div>
    </div>
  );
}

function Swatches({ s }: { s: ThemeSeeds }) {
  return (
    <div className="flex flex-wrap gap-1" aria-label="色板">
      {SWATCH_SEEDS.map((k) => (
        <span key={k} title={k} className="size-3.5 rounded-full border border-border" style={{ background: s[k] }} />
      ))}
    </div>
  );
}

/** 主题插件的预览 (S1 市场数据 themes): 每个主题每种明暗一块迷你窗口 + 色板 */
export function ThemePreviews({ themes }: { themes?: ThemeShown[] }) {
  if (!themes?.length) return null;
  const cells = themes.flatMap((t) => t.modes.flatMap((m) => (t.seeds[m] ? [{ t, m, s: t.seeds[m]! }] : [])));
  return (
    <KitBlock title="主题预览" count={themes.length} hint="启用即换成这套主题, 之后也能在 外观 → 主题 里换">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {cells.map(({ t, m, s }) => (
          <figure key={`${t.id}:${m}`} data-theme-preview={`${t.id}:${m}`} className="flex min-w-0 flex-col gap-2">
            <MiniWindow s={s} />
            <figcaption className="flex min-w-0 flex-col gap-1.5">
              <span className="flex min-w-0 items-center gap-1.5 text-xs">
                <span className="truncate font-medium">{t.name}</span>
                <span className="shrink-0 text-muted-foreground">
                  {MODE_TEXT[m]} · {MATERIAL_TEXT[t.material] ?? t.material}
                </span>
                {t.contrastFails > 0 && (
                  <Badge variant="outline" dot="warning" className="ml-auto shrink-0">
                    对比度 {t.contrastFails} 处偏低
                  </Badge>
                )}
              </span>
              <Swatches s={s} />
            </figcaption>
          </figure>
        ))}
      </div>
    </KitBlock>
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

/** 分面与适用范围: 作者不用写, 服务端从清单推出来; 一排指标卡 (平台, 挂载点, 权限, 外部服务), 需不需要 Agent 与带不带服务端在页头元信息里 */
export function Facets({ d }: { d: Detail }) {
  const f = d.facets;
  const t = d.manifest.tenancy;
  const perms = permRows(d.manifest);
  const risky = perms.filter((p) => p.risky).length;
  return (
    <KitBlock title="适用范围与特性" hint={t ? `适用范围: ${tenancyLabel(t)}` : undefined}>
      <div className="grid grid-cols-2 gap-2 xl:grid-cols-4">
        <KitMetric plain size="sm" label="平台" value={f ? f.platforms.map(platformLabel).join(" / ") : "-"} />
        <KitMetric plain size="sm" label="挂载点" value={mountCount(d.manifest)} unit="处" />
        <KitMetric plain size="sm" label="权限" value={perms.length} unit="项" delta={risky ? { text: `高危 ${risky}`, tone: "warning" } : undefined} />
        <KitMetric plain size="sm" label="外部服务" value={f?.external.length ?? 0} unit="个" hint={f?.external.length ? f.external.join(", ") : "不出网"} />
      </div>
    </KitBlock>
  );
}
