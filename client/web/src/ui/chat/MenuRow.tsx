import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "@hx/ui/ui/dropdown-menu";
import { Item, ItemContent, ItemDescription, ItemMeta, ItemTitle, ItemTrigger } from "@hx/ui/ui/item";
import { ChevronDown } from "lucide-react";
import type { ReactNode } from "react";

/** 设置行: 左边名称与次行, 右边当前值; 点整行弹菜单改 (#344 "分组行显示当前值, 点开改")。 */
export function MenuRow({ title, sub, value, mark, inset = true, children }: { title: string; sub?: ReactNode; value: ReactNode; mark?: string; inset?: boolean; children: ReactNode }) {
  return (
    <DropdownMenu>
      <Item size="sm" className={inset ? "-mx-2" : undefined}>
        <ItemContent>
          <ItemTitle>
            <DropdownMenuTrigger asChild>
              <ItemTrigger {...(mark ? { [`data-${mark}`]: "" } : {})}>{title}</ItemTrigger>
            </DropdownMenuTrigger>
          </ItemTitle>
          {sub && <ItemDescription lines={2}>{sub}</ItemDescription>}
        </ItemContent>
        <ItemMeta className="flex-row items-center gap-1 text-sm text-foreground">
          {value}
          <ChevronDown className="size-4 text-muted-foreground" />
        </ItemMeta>
      </Item>
      <DropdownMenuContent align="end" className="w-64">
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
