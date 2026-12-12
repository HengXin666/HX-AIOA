import { Button } from "@hx/ui/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@hx/ui/ui/dropdown-menu";
import { Ellipsis, Plus } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { KitBlock, KitNotice, KitRow, KitRowGroup } from "../kit";
import type { Choice } from "./admin-model";

// 设置页的组与弹层 (#344 #348 #535): 行一律 KitRow (只显示当前值, 点开弹层改, 选项用菜单), 删除是底部一行加确认框
export const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** 一组: 标题, 右上角一个加号。 */
export function SettingsGroup({ title, icon, count, hint, add, children }: { title: string; icon?: ReactNode; count?: number; hint?: ReactNode; add?: { label: string; onClick: () => void }; children: ReactNode }) {
  const action = add && (
    <Button size="icon-sm" variant="ghost" aria-label={add.label} title={add.label} onClick={add.onClick}>
      <Plus />
    </Button>
  );
  return (
    <KitBlock title={title} icon={icon} count={count} hint={hint} action={action}>
      <KitRowGroup empty={false}>{children}</KitRowGroup>
    </KitBlock>
  );
}

/** 值是菜单的行: 点整行弹出单选菜单, 选了就存; 行本身是 KitRow。 */
export function MenuRow<V extends string>({ title, sub, value, choices, disabled, note, onPick }: { title: string; sub?: ReactNode; value: V | undefined; choices: readonly Choice<V>[]; disabled?: boolean; note?: string; onPick: (v: V) => void }) {
  const label = choices.find((c) => c.value === value)?.label ?? "";
  if (disabled) return <KitRow size="sm" lines={1} title={title} sub={note ?? sub} value={label} />;
  const menu = (
    <DropdownMenuRadioGroup value={value} onValueChange={(v) => v !== value && onPick(v as V)}>
      {choices.map((c) => (
        <DropdownMenuRadioItem key={c.value} value={c.value} className="flex-col items-start gap-0.5">
          <span>{c.label}</span>
          {c.hint && <span className="text-xs text-muted-foreground">{c.hint}</span>}
        </DropdownMenuRadioItem>
      ))}
    </DropdownMenuRadioGroup>
  );
  return <KitRow size="sm" lines={1} title={title} sub={sub} value={label} mark="menu-row" menu={menu} />;
}

export type MoreItem = { label: string; danger?: boolean; onSelect: () => void } | "sep";

/** 行尾 ⋯ 菜单; "sep" 是分组线 (context-menu.md 第 2 节: 危险项单独一组放最后)。 */
export function MoreMenu({ items, label = "更多" }: { items: readonly MoreItem[]; label?: string }) {
  if (!items.length) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size="icon-xs" variant="ghost" aria-label={label} data-more={label}>
          <Ellipsis />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {items.map((it, i) =>
          it === "sep" ? (
            <DropdownMenuSeparator key={`sep-${i}`} />
          ) : (
            <DropdownMenuItem key={it.label} variant={it.danger ? "destructive" : "default"} onSelect={it.onSelect}>
              {it.label}
            </DropdownMenuItem>
          ),
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** 页内错误: 403 / 409 等服务端原话写在页里。 */
export const PageError = ({ text }: { text: string }) => (text ? <KitNotice tone="danger">{text}</KitNotice> : null);

