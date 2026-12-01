import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@hx/ui/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@hx/ui/ui/popover";
import { Skeleton } from "@hx/ui/ui/skeleton";
import { Check } from "lucide-react";
import { m } from "motion/react";
import { useEffect, useState, type ReactNode } from "react";

export type PickItem = { value: string; label: string; hint?: string; icon?: ReactNode };
const SKELETON_ROWS = 4;

/**
 * 多选弹层 (标签, 指派人, 标签筛选共用): 打开时才读选项, 可搜索, 勾选即时生效 (onToggle), 读失败就地显示原因。
 * 选中项前面的对勾带弹出动画, 一眼看出哪些已选。
 */
export function NamePicker({ trigger, title, load, picked, onToggle, empty = "没有可选的", align = "start" }: { trigger: ReactNode; title: string; load: () => Promise<PickItem[]>; picked: string[]; onToggle: (value: string, on: boolean) => void; empty?: string; align?: "start" | "end" }) {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<PickItem[] | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    if (!open || items) return;
    setErr("");
    load().then(setItems, (e: Error) => setErr(e.message));
  }, [open, items, load]);
  const on = new Set(picked);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      <PopoverContent align={align} className="w-64 p-0">
        <Command>
          <CommandInput placeholder={`搜索${title}`} aria-label={`搜索${title}`} />
          <CommandList>
            {err ? (
              <p role="alert" className="p-3 text-xs text-destructive">
                {err}
              </p>
            ) : !items ? (
              <div className="flex flex-col gap-2 p-3" aria-label="正在读取">
                {Array.from({ length: SKELETON_ROWS }, (_, i) => (
                  <Skeleton key={i} className="h-5" />
                ))}
              </div>
            ) : (
              <>
                <CommandEmpty>{items.length ? "没有匹配的" : empty}</CommandEmpty>
                <CommandGroup heading={title}>
                  {items.map((it) => {
                    const sel = on.has(it.value);
                    return (
                      <CommandItem key={it.value} value={`${it.label} ${it.hint ?? ""}`} onSelect={() => onToggle(it.value, !sel)} data-checked={sel || undefined}>
                        <span className="flex size-4 items-center justify-center">{sel && <m.span initial={{ scale: 0 }} animate={{ scale: 1 }}><Check className="size-3.5" /></m.span>}</span>
                        {it.icon}
                        <span className="min-w-0 flex-1 truncate">{it.label}</span>
                        {it.hint && <span className="max-w-24 truncate text-xs text-muted-foreground">{it.hint}</span>}
                      </CommandItem>
                    );
                  })}
                </CommandGroup>
              </>
            )}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
