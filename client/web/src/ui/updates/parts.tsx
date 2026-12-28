import { releaseClassOf, releaseGrouped, releaseTally, RELEASE_TOPICS, type ReleaseClass, type ReleaseTally } from "@hx-aioa/protocol";
import { Badge } from "@hx/ui/ui/badge";
import { Button } from "@hx/ui/ui/button";
import { Card } from "@hx/ui/ui/card";
import { HoverCard, HoverCardContent, HoverCardTrigger } from "@hx/ui/ui/hover-card";
import { branchIds, Tree, type TreeItemState, type TreeNode, type TreeRowProps } from "@hx/ui/ui/tree";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { ArrowUpRight, ChevronRight, Cloud, ImageIcon, FolderKanban, HardDrive, LayoutDashboard, Mail, MessageSquare, Palette, Puzzle, Rss, Smartphone, Sparkles, SquareTerminal, UserRound, type LucideIcon } from "lucide-react";
import { EXTERNAL, LOCALE } from "../../core/constants";
import { isHighlight, RELEASE_CLASS_LABEL, RELEASE_KIND_LABEL, releasePrUrl, type ReleaseItem, type ReleaseNote } from "../../core/release-notes-model";
import { AgentIcon, KitImageViewer, TONE, tint } from "../kit";

// 更新页与弹窗共用的一棵树 (#787, #1498, #2076): 版本 ▾ → 功能区 ▾ → 子类 ▾ → 一条; 每层写 更新 N · 修改 N, 细引导线连父子, 每层可收起。
// 一条 = 种类小标签 + 一句 "哪个功能 改了什么" + PR 号; 文字色分大类 (更新绿, 修改橙), 小标签分种类 (新增 / 优化 / 修复 / 改进), 子类内先更新后修改, 同类 PR 号升序 (协议 releaseGrouped)。
// 亮点 (有图或跳转) 加 ✦, 图悬停约 300 毫秒出预览 (这时才取图, 直连 GitHub 图床), 点了看大图; 跳转点 ↗
export const UPDATES_TITLE = "更新动态";
export const UPDATES_NEW = "新";
export const UPDATES_CURRENT = "当前版本";
export const UPDATES_STAR = "亮点";
const PEEK_MS = 300;
const PEEK_CLOSE_MS = 80;
const TREE_LABEL = "各版本更新";
const INDENT = 22;
// 大类的文字色: 浅色主题经 index.css 的 --aioa-*-text 向前景色混深, 不发灰
export const CLASS_TEXT: Record<ReleaseClass, string> = { update: "text-sem-success", change: "text-sem-warning" };
const CLASS_TONE: Record<ReleaseClass, string> = { update: TONE.success, change: TONE.warning };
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

/** 种类小标签: 底色与字色跟大类走, 字写种类。 */
export function KindTag({ cls, children }: { cls: ReleaseClass; children: ReactNode }) {
  return (
    <Badge variant="outline" className={`h-5 shrink-0 border-transparent px-1.5 text-[11px] font-medium ${CLASS_TEXT[cls]}`} style={{ background: tint(CLASS_TONE[cls], 16) }}>
      {children}
    </Badge>
  );
}

/** 一层的小计: 更新 N · 修改 N (没有的那类不写)。 */
export function Tally({ t, className = "" }: { t: ReleaseTally; className?: string }) {
  const parts = (["update", "change"] as const).filter((c) => t[c]);
  return (
    <span className={`inline-flex items-center gap-1.5 text-xs tabular-nums ${className}`} data-tally="">
      {parts.map((c, i) => (
        <span key={c} className="inline-flex items-center gap-1.5">
          {i > 0 && <span className="text-sem-text-muted">·</span>}
          <span className={CLASS_TEXT[c]}>
            {RELEASE_CLASS_LABEL[c]} {t[c]}
          </span>
        </span>
      ))}
    </span>
  );
}

const linkCls = "rounded-sm text-xs text-sem-text-muted tabular-nums underline-offset-2 hover:text-sem-text hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";
const toolCls =
  "inline-flex h-5 items-center gap-1 rounded-full border border-sem-border px-1.5 align-[1px] text-[11px] leading-none text-sem-text-muted hover:border-sem-text-muted hover:text-sem-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring [&>svg]:size-3";
const stop = { onClick: (e: { stopPropagation: () => void }) => e.stopPropagation(), onKeyDown: (e: { stopPropagation: () => void }) => e.stopPropagation() };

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

/** 树上的一条: 种类小标签, 大类色的一句话, 亮点的 ✦ 图 去看, PR 号; 长句换行不截断。 */
function ItemLabel({ x }: { x: ReleaseItem }) {
  const cls = releaseClassOf(x.kind);
  const star = isHighlight(x);
  const inner = x.href?.startsWith("#/");
  return (
    <span className="flex min-w-0 items-start gap-2 py-1 whitespace-normal select-text">
      <span className="pt-0.5">
        <KindTag cls={cls}>{RELEASE_KIND_LABEL[x.kind]}</KindTag>
      </span>
      <span className="min-w-0 text-sm leading-6">
        <span className={CLASS_TEXT[cls]}>{x.text}</span>
        {star && (
          <span className="ml-1.5 inline-flex items-center gap-1 align-[1px]" {...stop}>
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
        <a href={releasePrUrl(x.pr)} {...EXTERNAL} {...stop} aria-label={`在 GitHub 打开 PR #${x.pr}`} title={`在 GitHub 打开 PR #${x.pr}`} className={`ml-2 ${linkCls}`}>
          #{x.pr}
        </a>
      </span>
    </span>
  );
}

type NodeData =
  | { t: "version"; note: ReleaseNote; current: boolean; fresh: boolean }
  | { t: "area"; area: string }
  | { t: "topic"; topic: string }
  | { t: "item"; x: ReleaseItem };
type Node = TreeNode<NodeData>;

const itemNodes = (base: string, xs: readonly ReleaseItem[]): Node[] => xs.map((x, i) => ({ id: `${base}/i${i}`, label: x.text, textValue: x.text, data: { t: "item", x } }));

/** 一版 → 功能区 → (有子类表的功能区才有) 子类 → 条目; 小计放行尾。 */
function versionNode(note: ReleaseNote, current: boolean, fresh: boolean): Node {
  const v = `v:${note.day}`;
  const areas = releaseGrouped(note.items).map((g): Node => {
    const a = `${v}/a:${g.area}`;
    const sub = (RELEASE_TOPICS[g.area]?.length ?? 0) > 0;
    const children = sub
      ? g.topics.map((t): Node => ({ id: `${a}/t:${t.topic}`, label: t.topic, data: { t: "topic", topic: t.topic }, trailing: <Tally t={t.tally} />, children: itemNodes(`${a}/t:${t.topic}`, t.items) }))
      : itemNodes(a, g.topics.flatMap((t) => t.items));
    return { id: a, label: g.area, icon: <AreaIcon area={g.area} />, data: { t: "area", area: g.area }, trailing: <Tally t={g.tally} />, children };
  });
  return { id: v, label: versionLabel(note), data: { t: "version", note, current, fresh }, trailing: <Tally t={releaseTally(note.items)} />, children: areas };
}

function renderLabel(n: Node): ReactNode {
  const d = n.data!;
  if (d.t === "item") return <ItemLabel x={d.x} />;
  if (d.t === "area") return <span className="text-sm font-semibold text-sem-text">{d.area}</span>;
  if (d.t === "topic") return <span className="text-sm font-medium text-sem-text-muted">{d.topic}</span>;
  return (
    <span className="flex min-w-0 items-baseline gap-2.5">
      <span className="text-base font-bold tracking-tight text-sem-text tabular-nums">{versionLabel(d.note)}</span>
      <span className="truncate text-xs text-sem-text-muted">{d.current ? `${releaseDate(d.note)} · ${buildText()}` : releaseDate(d.note)}</span>
      {d.fresh && <Badge className="self-center">{UPDATES_NEW}</Badge>}
      {d.current && (
        <Badge variant="outline" dot="info" className="self-center">
          {UPDATES_CURRENT}
        </Badge>
      )}
    </span>
  );
}

function rowProps(n: Node, _s: TreeItemState): TreeRowProps {
  const d = n.data!;
  if (d.t === "item") return { className: "h-auto min-h-8 items-start pointer-coarse:h-auto transition-[background-color,transform] duration-150 hover:translate-x-0.5 motion-reduce:hover:translate-x-0", "data-release": d.x.pr, "data-class": releaseClassOf(d.x.kind), "data-star": isHighlight(d.x) || undefined };
  if (d.t === "area") return { "data-area": d.area };
  return d.t === "topic" ? { "data-topic": d.topic } : {};
}

/** 一版一张卡 (塑形卡片流, #2076): 卡头 版本号 + 日期 + 标 + 小计, 点了收起 / 展开; 卡内是这一版的树 (功能区起)。悬停轻微上浮。 */
function VersionCard({ node, open, onToggle, expanded, onExpanded }: { node: Node; open: boolean; onToggle: () => void; expanded: string[]; onExpanded: (ids: string[]) => void }) {
  const d = node.data as Extract<NodeData, { t: "version" }>;
  return (
    <Card
      id={versionAnchor(d.note)}
      data-version={d.note.version}
      className="min-w-0 scroll-mt-56 gap-0 py-0 transition-[transform,box-shadow,border-color] duration-200 ease-out hover:-translate-y-0.5 hover:border-sem-text-muted/40 hover:shadow-lg motion-reduce:transition-none motion-reduce:hover:translate-y-0"
    >
      <Button variant="ghost" aria-expanded={open} onClick={onToggle} className="h-auto min-w-0 justify-start gap-2 rounded-xl px-4 py-3 text-left font-normal whitespace-normal hover:bg-transparent">
        <ChevronRight aria-hidden className={`size-4 shrink-0 text-sem-text-muted transition-transform duration-150 ${open ? "rotate-90" : ""}`} />
        <span className="min-w-0 flex-1">{renderLabel(node)}</span>
        {node.trailing}
      </Button>
      {open && (
        <div className="border-t border-sem-border px-2 pt-1 pb-2">
          <Tree<NodeData> aria-label={`${versionLabel(d.note)} ${TREE_LABEL}`} nodes={node.children ?? []} expanded={expanded} onExpandedChange={onExpanded} selectionMode="none" lines indent={INDENT} renderLabel={renderLabel} rowProps={rowProps} className="min-w-0" />
        </div>
      )}
    </Card>
  );
}

/**
 * 各版本的卡片流 (切点 web.update.notes 的更新页与弹窗): open=latest 时最新一版整棵展开, 旧版收起只露小计; open=all 全部展开 (弹窗)。
 * reveal: 左侧目录点了某版 (day), 把它展开; 筛选变了由调用方换 key 重置展开。
 */
export function ReleaseTree({ notes, current, fresh, open = "latest", reveal }: { notes: readonly ReleaseNote[]; current?: string; fresh?: (n: ReleaseNote) => boolean; open?: "latest" | "all"; reveal?: { day: string } }) {
  const nodes = useMemo(() => notes.map((n) => versionNode(n, n.day === current, !!fresh?.(n))), [notes, current, fresh]);
  const [expanded, setExpanded] = useState<string[]>(() => (open === "all" ? branchIds(nodes) : nodes[0] ? branchIds([nodes[0]]) : []));
  const toggle = (id: string) => setExpanded((xs) => (xs.includes(id) ? xs.filter((x) => x !== id) : [...xs, id]));
  useEffect(() => {
    if (!reveal) return;
    const id = `v:${reveal.day}`;
    setExpanded((xs) => (xs.includes(id) ? xs : [...xs, id]));
  }, [reveal]);
  return (
    <div className="flex min-w-0 flex-col gap-3" role="list" aria-label={TREE_LABEL}>
      {nodes.map((n) => (
        <VersionCard key={n.id} node={n} open={expanded.includes(n.id)} onToggle={() => toggle(n.id)} expanded={expanded} onExpanded={setExpanded} />
      ))}
    </div>
  );
}
