import { Badge } from "@hx/ui/ui/badge";
import { Kbd, KbdGroup } from "@hx/ui/ui/kbd";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@hx/ui/ui/collapsible";
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "@hx/ui/ui/dropdown-menu";
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemMedia, ItemMeta, ItemTitle, ItemTrigger } from "@hx/ui/ui/item";
import { ChevronDown, ChevronRight, ExternalLink } from "lucide-react";
import { Children, useState, type MouseEvent, type ReactNode } from "react";
import { NavLink } from "../../app/nav-link";
import { KitChevron } from "./block";
import { EXTERNAL, KitFacts, type KitCell } from "./data";
import { KIT_BADGE, KIT_TEXT, type KitTone } from "./tone";

// 列表件 (#214 #535): 一组行, 一行, 分组树; 总览 "需要我", 设置, 群信息, 插件界面同一种排法 (收起只给关键信息, 其余点开)
const MUTED = "text-xs text-sem-text-muted";
const ARROW = "size-3.5 shrink-0 text-sem-text-muted";
// 次行是拿来比较的一行 (史低 / 目标), 两行内不截断
const SUB_LINES = 2;

export type KitBadge = { text: string; tone?: KitTone; live?: boolean };

function Badges({ items }: { items?: KitBadge[] }) {
  return items?.map((b, i) => (
    <Badge key={`${b.text}-${i}`} variant="outline" dot={KIT_BADGE[b.tone ?? "muted"]} live={b.live}>
      {b.text}
    </Badge>
  ));
}

/** 一组行: 贴着卡片内边; 没有行时给一句空态 (empty 为 false 时什么都不画, 空态由调用方管)。 */
export function KitRowGroup({ empty, inset = true, children }: { empty?: ReactNode; inset?: boolean; children?: ReactNode }) {
  if (!Children.toArray(children).length) return empty === false ? null : <p className={`py-3 ${MUTED}`}>{empty ?? "暂无"}</p>;
  return <ItemGroup className={inset ? "-mx-2" : undefined}>{children}</ItemGroup>;
}

export type KitRowSize = "default" | "sm";

/**
 * 列表行 / 设置项 (唯一一种行, #535, 规范 docs/design/ui-spec/patterns/list-row.md): 行首 media (图标或头像), 名称, 次行 (或一排小事实),
 * 右侧当前值与标签, 再接 actions (开关, ⋯)。一行只有一种点法: open 就地展开, onOpen 进下一层 (箭头 ›), menu 弹菜单改值 (箭头 ⌄),
 * href 是链接行 (导航与外链; external 新窗口打开, 尾部画外链图标): 站内跳转一律给 href 不给只有 onOpen 的回调, 中键与 Ctrl / Cmd 点开新标签页 (#856);
 * href 行再给 onOpen 是左键在本页打开前的副作用 (关弹层)。
 */
const WRAP = "whitespace-normal break-words";

export function KitRow({
  title,
  sub,
  facts,
  value,
  tone,
  badges,
  dim,
  danger,
  active,
  media,
  icon,
  actions,
  reveal = "always",
  size = "default",
  lines = SUB_LINES,
  mark,
  attrs,
  open,
  onOpen,
  menu,
  href,
  external,
  arrow = true,
  edit,
  onMenu,
  below,
  wrap,
  meta,
  kbd,
}: {
  title: string;
  sub?: ReactNode;
  facts?: KitCell[];
  value?: ReactNode;
  tone?: KitTone;
  badges?: KitBadge[];
  dim?: boolean;
  danger?: boolean;
  active?: boolean;
  media?: ReactNode;
  // media 是一个线条图标 (画成图标块), 不是头像
  icon?: boolean;
  actions?: ReactNode;
  // swap: 悬停时盖在右侧标签的位置 (HX-UI ItemActions), 平时不占位, 标签与别的行同一列
  reveal?: "always" | "hover" | "swap";
  size?: KitRowSize;
  lines?: 1 | 2 | 3;
  // 截图与自测用的 data-* 标记: mark 打在主操作上 (值是标题), attrs 打在整行上
  mark?: string;
  attrs?: Record<`data-${string}`, string>;
  open?: ReactNode;
  onOpen?: () => void;
  menu?: ReactNode;
  href?: string;
  external?: boolean;
  // 选中即切换的行 (切换器, 当前项打 ✓) 不画 ›: 不是进下一层
  arrow?: boolean;
  // 就地改名时代替标题 (KitInlineEdit, #535 inline-edit.md)
  edit?: ReactNode;
  // 右键菜单 (useKitMenu 的 open(items), #535 context-menu.md)
  onMenu?: (e: MouseEvent) => void;
  // 常驻次行下方 (同安卓 KitRow below, #779): 进度条与小链接; 里面要点的件自己加 relative z-10 盖过整行点击
  below?: ReactNode;
  // 标题整句换行不截断 (#25810 S6: 右栏已结议题行)
  wrap?: boolean;
  // 尾部次要文字 (如 "3 天") 与快捷键 (插件界面 1.13 row.meta / kbd), 排在值与标签后
  meta?: ReactNode;
  kbd?: string[];
}) {
  const [on, setOn] = useState(false);
  const can = open !== undefined && open !== null && open !== false;
  const marks = { ...(mark ? { [`data-${mark}`]: title } : {}), ...(wrap ? { className: WRAP } : {}) };
  const head = can ? (
    <CollapsibleTrigger asChild>
      <ItemTrigger {...marks}>{title}</ItemTrigger>
    </CollapsibleTrigger>
  ) : menu ? (
    <DropdownMenuTrigger asChild>
      <ItemTrigger {...marks}>{title}</ItemTrigger>
    </DropdownMenuTrigger>
  ) : href ? (
    <ItemTrigger asChild {...marks}>
      {external ? (
        <a href={href} {...EXTERNAL}>
          {title}
        </a>
      ) : (
        <NavLink href={href} onNav={onOpen}>
          {title}
        </NavLink>
      )}
    </ItemTrigger>
  ) : onOpen ? (
    <ItemTrigger onClick={onOpen} {...marks}>
      {title}
    </ItemTrigger>
  ) : (
    title
  );
  const valued = value !== undefined && value !== null && value !== "";
  const mark2 = can ? <KitChevron open={on} /> : menu ? <ChevronDown aria-hidden className={ARROW} /> : href && external ? <ExternalLink aria-hidden className={ARROW} /> : (href || onOpen) && !danger && arrow ? <ChevronRight aria-hidden className={ARROW} /> : null;
  const row = (
    <Item {...attrs} onContextMenu={onMenu} size={size} active={active} className={`${can || facts?.length || below ? "items-start" : ""} ${dim ? "opacity-60" : ""}`}>
      {media && <ItemMedia variant={icon ? "icon" : "default"}>{media}</ItemMedia>}
      <ItemContent>
        <ItemTitle title={title} className={`${danger ? "text-sem-danger" : ""} ${wrap ? WRAP : ""}`.trim() || undefined}>
          {edit ?? head}
        </ItemTitle>
        {sub && <ItemDescription lines={lines}>{sub}</ItemDescription>}
        {!!facts?.length && (
          <ItemDescription lines={lines}>
            <KitFacts items={facts} inline />
          </ItemDescription>
        )}
        {below}
      </ItemContent>
      {(valued || mark2 || !!badges?.length || !!meta || !!kbd?.length) && (
        <ItemMeta>
          <span className="flex items-center gap-1">
            {valued && <span className={`text-sm tabular-nums ${tone ? `font-medium ${KIT_TEXT[tone] || "text-sem-text"}` : "text-sem-text-muted"}`}>{value}</span>}
            {meta && <span className="ml-1 text-xs text-sem-text-muted tabular-nums">{meta}</span>}
            {!!kbd?.length && (
              <KbdGroup className="ml-1">
                {kbd.map((k, i) => (
                  <Kbd key={`${k}-${i}`}>{k}</Kbd>
                ))}
              </KbdGroup>
            )}
            {mark2 && <Badges items={badges} />}
            {mark2}
          </span>
          {!mark2 && <Badges items={badges} />}
        </ItemMeta>
      )}
      {actions && <ItemActions reveal={reveal}>{actions}</ItemActions>}
    </Item>
  );
  if (menu)
    return (
      <DropdownMenu>
        {row}
        <DropdownMenuContent align="end" className="w-64">
          {menu}
        </DropdownMenuContent>
      </DropdownMenu>
    );
  if (!can) return row;
  return (
    <Collapsible open={on} onOpenChange={setOn} className="min-w-0">
      {row}
      <CollapsibleContent>{open}</CollapsibleContent>
    </Collapsible>
  );
}

export type KitTreeGroup = { id: string; title: string; summary?: KitCell[]; badges?: KitBadge[]; children?: KitTreeGroup[]; rows?: ReactNode; open?: boolean };

function initial(gs: KitTreeGroup[], level = 1, out = new Set<string>()): Set<string> {
  for (const g of gs) {
    if (g.open ?? level === 1) out.add(g.id);
    if (g.children) initial(g.children, level + 1, out);
  }
  return out;
}

function Group({ g, open, flip }: { g: KitTreeGroup; open: Set<string>; flip: (id: string) => void }) {
  const on = open.has(g.id);
  return (
    <Collapsible open={on} onOpenChange={() => flip(g.id)} className="min-w-0">
      <Item>
        <ItemContent>
          <ItemTitle>
            <CollapsibleTrigger asChild>
              <ItemTrigger>{g.title}</ItemTrigger>
            </CollapsibleTrigger>
          </ItemTitle>
          {!!g.summary?.length && (
            <ItemDescription>
              <KitFacts items={g.summary} inline />
            </ItemDescription>
          )}
        </ItemContent>
        <ItemMeta className="flex-row items-center">
          <Badges items={g.badges} />
          <KitChevron open={on} />
        </ItemMeta>
      </Item>
      <CollapsibleContent>
        <div className="flex min-w-0 flex-col pl-4">
          {!!g.children?.length && (
            <ItemGroup>
              {g.children.map((ch) => (
                <Group key={ch.id} g={ch} open={open} flip={flip} />
              ))}
            </ItemGroup>
          )}
          {g.rows}
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}

/** 分组树: 组头也是一行 (汇总在次行), 点开是缩进的子组与行; 展开状态只记在本页, 数据刷新不丢。 */
export function KitTree({ groups, empty }: { groups: KitTreeGroup[]; empty?: ReactNode }) {
  const [open, setOpen] = useState<Set<string>>(() => initial(groups));
  const flip = (id: string) =>
    setOpen((s) => {
      const n = new Set(s);
      if (!n.delete(id)) n.add(id);
      return n;
    });
  if (!groups.length) return <p className={`py-3 ${MUTED}`}>{empty ?? "暂无"}</p>;
  return (
    <ItemGroup className="-mx-2">
      {groups.map((g) => (
        <Group key={g.id} g={g} open={open} flip={flip} />
      ))}
    </ItemGroup>
  );
}
