import { Button } from "@hx/ui/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@hx/ui/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "@hx/ui/ui/dropdown-menu";
import { Input } from "@hx/ui/ui/input";
import { Ellipsis, Plus } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { KitBlock, KitNotice, KitRow, KitRowGroup } from "../kit";
import { cleanName, type Choice } from "./admin-model";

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
