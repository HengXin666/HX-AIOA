import { Button } from "@hx/ui/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@hx/ui/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "@hx/ui/ui/dropdown-menu";
import { Input } from "@hx/ui/ui/input";
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemMedia, ItemMeta, ItemTitle, ItemTrigger } from "@hx/ui/ui/item";
import { ChevronDown, ChevronRight, Ellipsis, Plus } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { KitBlock, KitNotice } from "../kit";
import { cleanName, type Choice } from "./admin-model";

// 设置页的行与弹层 (#344 #348): 分组行只显示当前值, 点开弹层改, 选项用菜单, 删除是底部一行加确认框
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
      <ItemGroup className="-mx-2">{children}</ItemGroup>
    </KitBlock>
  );
}

type RowProps = { title: string; sub?: ReactNode; media?: ReactNode; value?: ReactNode; actions?: ReactNode; danger?: boolean; dim?: boolean };

/** 一行: 名称, 次行, 右侧当前值; onOpen 给了整行可点 (点开弹层), 右侧还能放 ⋯ 菜单。 */
export function SettingRow({ title, sub, media, value, actions, danger, dim, onOpen }: RowProps & { onOpen?: () => void }) {
  return (
    <Item size="sm" className={dim ? "opacity-60" : undefined}>
      {media && <ItemMedia>{media}</ItemMedia>}
      <ItemContent>
        <ItemTitle className={danger ? "text-destructive" : undefined}>{onOpen ? <ItemTrigger onClick={onOpen}>{title}</ItemTrigger> : title}</ItemTitle>
        {sub && <ItemDescription lines={1}>{sub}</ItemDescription>}
      </ItemContent>
      {(value !== undefined || onOpen) && (
        <ItemMeta className="flex-row items-center gap-1">
          {value}
          {onOpen && !danger && <ChevronRight className="size-3.5 text-muted-foreground" />}
        </ItemMeta>
      )}
      {actions && <ItemActions reveal="always">{actions}</ItemActions>}
    </Item>
  );
}

/** 值是菜单的行: 点整行弹出单选菜单, 选了就存。 */
export function MenuRow<V extends string>({ title, sub, value, choices, disabled, note, onPick }: { title: string; sub?: ReactNode; value: V | undefined; choices: readonly Choice<V>[]; disabled?: boolean; note?: string; onPick: (v: V) => void }) {
  const label = choices.find((c) => c.value === value)?.label ?? "";
  if (disabled) return <SettingRow title={title} sub={note ?? sub} value={<span className="text-sm text-muted-foreground">{label}</span>} />;
  return (
    <Item size="sm">
      <ItemContent>
        <ItemTitle>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <ItemTrigger data-menu-row={title}>{title}</ItemTrigger>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-64">
              <DropdownMenuRadioGroup value={value} onValueChange={(v) => v !== value && onPick(v as V)}>
                {choices.map((c) => (
                  <DropdownMenuRadioItem key={c.value} value={c.value} className="flex-col items-start gap-0.5">
                    <span>{c.label}</span>
                    {c.hint && <span className="text-xs text-muted-foreground">{c.hint}</span>}
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        </ItemTitle>
        {sub && <ItemDescription lines={1}>{sub}</ItemDescription>}
      </ItemContent>
      <ItemMeta className="flex-row items-center gap-1">
        <span className="text-sm text-muted-foreground">{label}</span>
        <ChevronDown className="size-3.5 text-muted-foreground" />
      </ItemMeta>
    </Item>
  );
}

export type MoreItem = { label: string; danger?: boolean; onSelect: () => void };

/** 行尾 ⋯ 菜单。 */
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
        {items.map((it) => (
          <DropdownMenuItem key={it.label} variant={it.danger ? "destructive" : "default"} onSelect={it.onSelect}>
            {it.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** 页内错误: 403 / 409 等服务端原话写在页里。 */
export const PageError = ({ text }: { text: string }) => (text ? <KitNotice tone="danger">{text}</KitNotice> : null);

/** 名字对话框: 一个输入框一个主键; 新建与改名共用, 失败留在框里显示原因。 */
export function NameDialog({ open, onOpenChange, title, description, initial = "", placeholder, confirm, onSubmit }: { open: boolean; onOpenChange: (open: boolean) => void; title: string; description?: string; initial?: string; placeholder?: string; confirm: string; onSubmit: (name: string) => Promise<unknown> }) {
  const [name, setName] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  useEffect(() => {
    if (!open) return;
    setName(initial);
    setErr("");
  }, [open, initial]);
  const value = cleanName(name);
  const submit = async () => {
    if (!value || busy) return;
    setBusy(true);
    setErr("");
    try {
      await onSubmit(value);
      onOpenChange(false);
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>
        <Input autoFocus value={name} placeholder={placeholder} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && void submit()} />
        {err && <p className="text-xs text-destructive">{err}</p>}
        <DialogFooter>
          <Button size="sm" disabled={!value || value === initial || busy} onClick={() => void submit()}>
            {confirm}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
