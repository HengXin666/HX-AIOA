import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@hx/ui/ui/card";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@hx/ui/ui/collapsible";
import { Item, ItemContent, ItemDescription, ItemGroup, ItemMeta, ItemTitle, ItemTrigger } from "@hx/ui/ui/item";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@hx/ui/ui/tabs";
import { ChevronDown } from "lucide-react";
import { useState, type MouseEvent, type ReactNode } from "react";
import { KIT_GAP, KIT_TYPE } from "./layout";

// 区块件 (#214): 区块卡片, 折叠段, 标签页; 总览, 资源页, 插件界面与插槽外框共用

/** 展开箭头: 行, 分组头, 折叠段共用。 */
export const KitChevron = ({ open }: { open: boolean }) => <ChevronDown aria-hidden className={`size-3.5 shrink-0 text-sem-text-muted transition-transform ${open ? "rotate-180" : ""}`} />;

// 计数: 数字只在大于 0 时出, 插件给的文字计数 (1.13 section.count) 非空就出
const shown = (c?: number | string) => (typeof c === "number" ? c > 0 : !!c);

/** 一块区域: 标题行 (线条图标跟随文字灰, 标题, 计数, 一个标签) + 一行说明, 右上角动作; danger 只给需要表态的计数。 */
export function KitBlock({
  title,
  icon,
  count,
  badge,
  danger,
  hint,
  action,
  className,
  children,
}: {
  title: ReactNode;
  icon?: ReactNode;
  count?: number | string;
  badge?: ReactNode;
  danger?: boolean;
  hint?: ReactNode;
  action?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <Card className={`h-full min-w-0 ${KIT_GAP.block} py-5 ${className ?? ""}`}>
      <CardHeader className="px-5">
        <CardTitle className={`flex items-center gap-2 ${KIT_TYPE.block}`}>
          {icon && (
            <span aria-hidden className="grid size-4 place-items-center text-sem-text-muted [&>svg]:size-4">
              {icon}
            </span>
          )}
          {title}
          {shown(count) && <span className={`text-xs font-normal tabular-nums ${danger ? "text-sem-danger" : "text-sem-text-muted"}`}>{count}</span>}
          {badge}
        </CardTitle>
        {hint && <CardDescription className="truncate text-xs">{hint}</CardDescription>}
        {action && <CardAction>{action}</CardAction>}
      </CardHeader>
      <CardContent className={`flex min-h-0 flex-1 flex-col ${KIT_GAP.tight} px-5`}>{children}</CardContent>
    </Card>
  );
}

/** 次要信息折叠段: 组头是一行 Item (标题, 摘要在次行), 点开看全部; 默认收起。boxed: 页面顶层与 KitBlock 并排时自己是一张卡片。 */
export function KitFold({ title, summary, defaultOpen = false, boxed, children }: { title: ReactNode; summary?: ReactNode; defaultOpen?: boolean; boxed?: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(defaultOpen);
  const fold = (
    <Collapsible open={open} onOpenChange={setOpen} asChild>
      <section className="min-w-0">
        <ItemGroup className="-mx-2">
          <Item>
            <ItemContent>
              <ItemTitle>
                <CollapsibleTrigger asChild>
                  <ItemTrigger>{title}</ItemTrigger>
                </CollapsibleTrigger>
              </ItemTitle>
              {summary && !open && <ItemDescription className="tabular-nums">{summary}</ItemDescription>}
            </ItemContent>
            <ItemMeta>
              <KitChevron open={open} />
            </ItemMeta>
          </Item>
        </ItemGroup>
        <CollapsibleContent className="pt-2">{children}</CollapsibleContent>
      </section>
    </Collapsible>
  );
  return boxed ? <Card className="min-w-0 gap-0 px-5 py-2">{fold}</Card> : fold;
}

/** 不折叠的小节: 小标题 (可带图标, 计数, 标签与右侧动作) + 一行说明 + 内容 (区块里再分段用, 不再套卡片)。 */
export function KitSection({ title, summary, icon, count, badge, action, children }: { title?: ReactNode; summary?: ReactNode; icon?: ReactNode; count?: number | string; badge?: ReactNode; action?: ReactNode; children: ReactNode }) {
  const head = icon || shown(count) || badge || action;
  return (
    <section className={`flex min-w-0 flex-col ${KIT_GAP.section}`}>
      {title && !head && <h4 className={KIT_TYPE.section}>{title}</h4>}
      {title && head && (
        <div className="flex min-h-8 items-center gap-2">
          {icon && (
            <span aria-hidden className="grid size-4 place-items-center text-sem-text-muted [&>svg]:size-4">
              {icon}
            </span>
          )}
          <h4 className={KIT_TYPE.section}>{title}</h4>
          {shown(count) && <span className="text-xs text-sem-text-muted tabular-nums">{count}</span>}
          {badge}
          {action && <span className="ml-auto flex items-center gap-1">{action}</span>}
        </div>
      )}
      {summary && <p className={KIT_TYPE.sub}>{summary}</p>}
      {children}
    </section>
  );
}

export type KitTab = { id: string; title: ReactNode; badge?: ReactNode; content: ReactNode };

// Radix 在按下鼠标时用脚本 focus() 标签, 浏览器会当成键盘焦点画框; 先按不显示焦点框聚焦, 它再 focus() 时已在焦点上不变; 焦点框只在键盘切换时出现
const pointerFocus = (e: MouseEvent<HTMLButtonElement>) => e.button === 0 && !e.ctrlKey && e.currentTarget.focus({ focusVisible: false, preventScroll: true } as FocusOptions);

/** 页内标签页 (页内导航只用它); 选中哪页默认记在本组件, 给了 value 由调用方管 (如记进 URL); 面板不进 Tab 序, 从标签按 Tab 直接到面板里第一个控件。 */
export function KitTabs({ items, value, onChange }: { items: KitTab[]; value?: string; onChange?: (id: string) => void }) {
  const [own, setOwn] = useState(items[0]?.id ?? "");
  const cur = value ?? own;
  const on = items.some((t) => t.id === cur) ? cur : (items[0]?.id ?? "");
  return (
    <Tabs value={on} onValueChange={onChange ?? setOwn} className="min-w-0">
      {/* 只横向滚动 (#584): overflow-x 非 visible 时竖向也成 auto; 标签按钮高 100%-1px 居中会下沉 0.5px, 选中下划线 (after, bottom -5px) 就超出标签条 1px (scrollHeight 37 / clientHeight 36),
          经典滚动条下出竖滚动条, 藏掉竖向又会把下划线裁掉半像素; 按钮贴顶 (items-start) 让下划线正好落在标签条底边内 */}
      <TabsList variant="line" className="max-w-full items-start justify-start overflow-x-auto overflow-y-hidden">
        {items.map((t) => (
          <TabsTrigger key={t.id} value={t.id} className="gap-1.5" onMouseDown={pointerFocus}>
            {t.title}
            {t.badge !== undefined && <span className="text-xs text-sem-text-muted tabular-nums">{t.badge}</span>}
          </TabsTrigger>
        ))}
      </TabsList>
      {items.map((t) => (
        <TabsContent key={t.id} value={t.id} tabIndex={-1} className="pt-3">
          {t.content}
        </TabsContent>
      ))}
    </Tabs>
  );
}
