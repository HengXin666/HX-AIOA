import { releaseGrouped, RELEASE_AREA_OTHER, RELEASE_TOPICS, type ReleaseKind } from "@hx-aioa/protocol";
import { Badge } from "@hx/ui/ui/badge";
import { Button } from "@hx/ui/ui/button";
import { HoverCard, HoverCardContent, HoverCardTrigger } from "@hx/ui/ui/hover-card";
import { useState } from "react";
import { ArrowUpRight, Cloud, ImageIcon, FolderKanban, HardDrive, LayoutDashboard, Mail, MessageSquare, Palette, Puzzle, Rss, Smartphone, Sparkles, SquareTerminal, UserRound, type LucideIcon } from "lucide-react";
import { EXTERNAL, LOCALE } from "../../core/constants";
import { isHighlight, RELEASE_KIND_LABEL, releasePrUrl, type ReleaseItem, type ReleaseNote } from "../../core/release-notes-model";
import { AgentIcon, KIT_BADGE, KitBlock, KitImageViewer, type KitTone } from "../kit";

// 更新页与弹窗共用的一版 (#787, #1498): 版本号 + 日期作块标题, 块内 功能区 → 子类 → 种类 → PR 号从小到大 (协议 releaseGrouped), 每条一句 "哪个功能 改了什么" 加 PR 号;
// 亮点 (有图或跳转) 淡底加 ✦, 图悬停约 300 毫秒出预览 (这时才取图, 直连 GitHub 图床), 点了看大图; 跳转点 ↗
export const UPDATES_TITLE = "更新动态";
export const UPDATES_NEW = "新";
export const UPDATES_CURRENT = "当前版本";
export const UPDATES_STAR = "亮点";
const PEEK_MS = 300;
const PEEK_CLOSE_MS = 80;
const KIND_TONE: Record<ReleaseKind, KitTone> = { feat: "success", fix: "warning", perf: "primary", other: "muted" };
const AREA_ICON: Record<string, LucideIcon> = {
  群聊: MessageSquare,
  "云 Agent": Cloud,
  "本地 Agent": AgentIcon,
  信息流: Rss,
  总览: LayoutDashboard,
  项目与待办: FolderKanban,
  插件: Puzzle,
  主机与终端: SquareTerminal,
  文件与网盘: HardDrive,
  邮件: Mail,
  外观: Palette,
  账号与设置: UserRound,
  安卓: Smartphone,
};
// 版本按合入日 (UTC+8) 分 (tools/release_notes.py), 日期也按它写
const NOTES_TZ = "Asia/Shanghai";

export const versionLabel = (n: ReleaseNote): string => `v${n.version}`;
export const releaseDate = (n: ReleaseNote): string => new Date(n.at).toLocaleDateString(LOCALE, { timeZone: NOTES_TZ, year: "numeric", month: "long", day: "numeric", weekday: "short" });
/** 当前构建, 同 我 → 关于 的 Web 版本。 */
export const buildText = (): string => `Web ${__WEB_BUILD__.web} (${__WEB_BUILD__.sha})`;
export const versionAnchor = (n: ReleaseNote): string => `v-${n.day}`;

export function AreaIcon({ area, className }: { area: string; className?: string }) {
  const Icon = AREA_ICON[area] ?? Sparkles;
  return <Icon aria-hidden className={className} />;
}

function AreaHead({ area, n }: { area: string; n: number }) {
  return (
    <h4 className="flex items-center gap-2.5 text-base font-bold text-sem-text">
      <span aria-hidden className="grid size-8 shrink-0 place-items-center rounded-md bg-sem-muted text-sem-text-muted [&>svg]:size-4">
        <AreaIcon area={area} />
      </span>
      {area}
      <span className="text-sm font-normal text-sem-text-muted tabular-nums">{n}</span>
    </h4>
  );
}

const linkCls = "rounded-sm text-xs text-sem-text-muted tabular-nums underline-offset-2 hover:text-sem-text hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";
const toolCls =
  "inline-flex h-5 items-center gap-1 rounded-full border border-sem-border px-1.5 align-[1px] text-[11px] leading-none text-sem-text-muted hover:border-sem-text-muted hover:text-sem-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring [&>svg]:size-3";

/** 亮点的图: 悬停出预览 (打开时才挂 img, 懒加载), 点了看大图; 键盘聚焦同样能开。 */
function Peek({ src, alt }: { src: string; alt: string }) {
  const [big, setBig] = useState(false);
  return (
    <>
      <HoverCard openDelay={PEEK_MS} closeDelay={PEEK_CLOSE_MS}>
        <HoverCardTrigger asChild>
          <Button variant="outline" size="xs" className="h-5 gap-1 rounded-full px-1.5 align-[1px] text-[11px] font-normal text-sem-text-muted [&>svg]:size-3" aria-label={`看图: ${alt}`} data-release-img="" onClick={() => setBig(true)}>
            <ImageIcon />图
          </Button>
        </HoverCardTrigger>
        <HoverCardContent side="top" align="start" className="w-80 p-1.5">
          <img src={src} alt={alt} loading="lazy" decoding="async" referrerPolicy="no-referrer" className="max-h-60 w-full rounded-md bg-sem-muted object-contain" />
          <p className="px-1 pt-1.5 text-[11px] text-sem-text-muted">点一下看大图</p>
        </HoverCardContent>
      </HoverCard>
      <KitImageViewer images={[{ src, alt }]} open={big} onClose={() => setBig(false)} />
    </>
  );
}

function Item({ x }: { x: ReleaseItem }) {
  const star = isHighlight(x);
  const inner = x.href?.startsWith("#/");
  return (
    <li className={`min-w-0 ${star ? "-mx-2 rounded-md bg-sem-muted/70 px-2 py-1" : ""}`} data-release={x.pr} data-star={star ? "" : undefined}>
      <p className="text-sm leading-7 text-sem-text">
        {x.text}
        {star && (
          <span className="ml-1.5 inline-flex items-center gap-1 align-[1px]">
            <span aria-label={UPDATES_STAR} title={UPDATES_STAR} className="text-xs text-brand">
              ✦
            </span>
            {x.img && <Peek src={x.img} alt={x.text} />}
            {x.href && (
              <a href={x.href} {...(inner ? {} : EXTERNAL)} className={toolCls} aria-label={`打开: ${x.text}`} data-release-go="">
                <ArrowUpRight />去看
              </a>
            )}
          </span>
        )}
        <a href={releasePrUrl(x.pr)} {...EXTERNAL} aria-label={`在 GitHub 打开 PR #${x.pr}`} title={`在 GitHub 打开 PR #${x.pr}`} className={`ml-2 ${linkCls}`}>
          #{x.pr}
        </a>
      </p>
    </li>
  );
}

/** 一种 (新功能 / 优化 / 修复 / 改进): 左边一列种类标签只写一次, 右边每条独立成段, 按 PR 号从小到大。 */
function KindRun({ kind, items }: { kind: ReleaseKind; items: ReleaseItem[] }) {
  return (
    <div className="grid min-w-0 grid-cols-[4.5rem_minmax(0,1fr)] gap-x-3" data-kind={kind}>
      <span className="pt-1">
        <Badge variant="outline" dot={KIT_BADGE[KIND_TONE[kind]]}>
          {RELEASE_KIND_LABEL[kind]}
        </Badge>
      </span>
      <ul className="flex min-w-0 flex-col gap-2">
        {items.map((x) => (
          <Item key={`${x.pr}:${x.text}`} x={x} />
        ))}
      </ul>
    </div>
  );
}

/** 一版: 块标题是版本号与日期 (当前版本 / 新 标在右上); 块内一段一个功能区, 段内子类小标题, 子类内按种类标签成组, 其他 在最后; 四级字号逐级拉开。 */
export function VersionBlock({ note, current, fresh }: { note: ReleaseNote; current?: boolean; fresh?: boolean }) {
  const groups = releaseGrouped(note.items);
  return (
    <section id={versionAnchor(note)} className="scroll-mt-4" data-version={note.version}>
      <KitBlock
        title={<span className="text-xl font-bold tracking-tight tabular-nums">{versionLabel(note)}</span>}
        hint={current ? `${releaseDate(note)} · ${buildText()}` : releaseDate(note)}
        count={note.items.length}
        action={
          (current || fresh) && (
            <span className="flex items-center gap-1.5">
              {fresh && <Badge>{UPDATES_NEW}</Badge>}
              {current && (
                <Badge variant="outline" dot="info">
                  {UPDATES_CURRENT}
                </Badge>
              )}
            </span>
          )
        }
      >
        <div className="flex min-w-0 flex-col divide-y divide-sem-border">
          {groups.map((g) => {
            const sub = (RELEASE_TOPICS[g.area]?.length ?? 0) > 0;
            return (
              <section key={g.area} className="flex min-w-0 flex-col gap-4 py-6 first:pt-1 last:pb-0" data-area={g.area === RELEASE_AREA_OTHER ? "other" : g.area}>
                <AreaHead area={g.area} n={g.count} />
                <div className="flex min-w-0 flex-col gap-5 pl-10.5">
                  {g.topics.map((t) => (
                    <div key={t.topic} className="flex min-w-0 flex-col gap-3" data-topic={t.topic}>
                      {sub && (
                        <h5 className="flex items-center gap-1.5 text-sm font-semibold text-sem-text-muted">
                          <span className="text-sem-text">{t.topic}</span>
                          <span className="tabular-nums">{t.count}</span>
                        </h5>
                      )}
                      {t.kinds.map((k) => (
                        <KindRun key={k.kind} kind={k.kind} items={k.items} />
                      ))}
                    </div>
                  ))}
                </div>
              </section>
            );
          })}
        </div>
      </KitBlock>
    </section>
  );
}
