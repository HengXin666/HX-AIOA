import { Button } from "@hx/ui/ui/button";
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuLabel, DropdownMenuTrigger } from "@hx/ui/ui/dropdown-menu";
import { Plus } from "lucide-react";
import { useState } from "react";
import { useMounts } from "../../core/slots";
import { PluginSlot } from "../pview/Slot";

// 总览上的插件卡片 (#214 插槽 overview.card): 插件默认不进总览, 用户在这里勾选了才显示; 勾选记在本机
const PINNED_KEY = "aioa.overview.cards";
export const CARD_SLOT = "overview.card";

const readPinned = (): string[] => {
  try {
    const v = JSON.parse(localStorage.getItem(PINNED_KEY) ?? "[]") as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
};

export function PluginCards() {
  const mounts = useMounts(CARD_SLOT);
  const [pinned, setPinned] = useState(readPinned);
  if (!mounts.length) return null;
  const flip = (id: string, on: boolean) => {
    const next = on ? [...pinned, id] : pinned.filter((x) => x !== id);
    setPinned(next);
    localStorage.setItem(PINNED_KEY, JSON.stringify(next));
  };
  const shown = pinned.filter((id) => mounts.some((m) => m.id === id));
  return (
    <section className="flex flex-col gap-3 @container">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-medium text-muted-foreground">插件卡片</h3>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="xs" variant="ghost">
              <Plus />
              添加卡片
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuLabel>插件提供的总览卡片</DropdownMenuLabel>
            {mounts.map((m) => (
              <DropdownMenuCheckboxItem key={m.id} checked={shown.includes(m.id)} onCheckedChange={(v) => flip(m.id, v === true)}>
                {m.title}
              </DropdownMenuCheckboxItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {shown.length > 0 && <PluginSlot slot={CARD_SLOT} only={shown} className="grid grid-cols-1 gap-4 @4xl:grid-cols-3" />}
    </section>
  );
}
