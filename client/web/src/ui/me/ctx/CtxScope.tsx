import { CTX_SCOPE_KINDS, type CtxScope, type CtxScopeKind } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@hx/ui/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@hx/ui/ui/popover";
import { Check, ChevronDown } from "lucide-react";
import { useMemo, useState, useSyncExternalStore } from "react";
import { chats } from "../../../core/chats";
import { useProjects } from "../../../core/projects";
import { SCOPE_KIND_LABEL, scopeKey, scopeLabel, scopeOptions, type ScopeOption } from "./ctx-model";

/** 范围四档的选项: 只从下发的项目视图与我的会话里取。 */
export function useScopeOptions(): Record<CtxScopeKind, ScopeOption[]> {
  const { view } = useProjects();
  const snap = useSyncExternalStore((fn) => chats.changed.on(fn), chats.snapshot);
  return useMemo(() => scopeOptions(view, snap.chats), [view, snap]);
}

/** 范围菜单行: 一个按钮, 点开是可搜索的四档分组 (工作区 / 项目 / 域 / 群)。 */
export function ScopePicker({ value, onChange, invalid }: { value: CtxScope | null; onChange: (s: CtxScope) => void; invalid?: boolean }) {
  const options = useScopeOptions();
  const [open, setOpen] = useState(false);
  const current = value ? scopeKey(value) : "";
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="outline" className="w-full justify-between font-normal" aria-invalid={invalid || undefined} data-ctx-scope="">
          <span className={value ? "truncate" : "truncate text-muted-foreground"}>{value ? scopeLabel(value, options) : "选择工作区, 项目, 域或群"}</span>
          <ChevronDown className="text-muted-foreground" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-(--radix-popover-trigger-width) p-0">
        <Command>
          <CommandInput placeholder="搜索名称" />
          <CommandList className="max-h-80">
            <CommandEmpty>没有匹配的范围</CommandEmpty>
            {CTX_SCOPE_KINDS.map((kind) =>
              options[kind].length ? (
                <CommandGroup key={kind} heading={SCOPE_KIND_LABEL[kind]}>
                  {options[kind].map((o) => (
                    <CommandItem
                      key={o.key}
                      value={`${o.key} ${o.label} ${o.hint ?? ""}`}
                      onSelect={() => {
                        onChange(o.scope);
                        setOpen(false);
                      }}
                    >
                      <span className="truncate">{o.label}</span>
                      {o.hint && <span className="truncate text-xs text-muted-foreground">{o.hint}</span>}
                      {o.key === current && <Check className="ml-auto" />}
                    </CommandItem>
                  ))}
                </CommandGroup>
              ) : null,
            )}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
