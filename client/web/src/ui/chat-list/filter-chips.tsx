import { Button } from "@hx/ui/ui/button";
import type { ReactNode } from "react";

// 筛选标签一排 (全部 / 未读 / 标签, 全部 / 星标): 单选, 再点一次回到 "全部"。
// HX-UI ChipGroup 在 React 19.3 下无依赖的 useLayoutEffect 每次都 setState, 一挂载就无限重渲染, 修好前用按钮排
export type FilterChip = { value: string; label: string; icon?: ReactNode; count?: number };

const MAX_COUNT = 99;
const countText = (n: number) => (n > MAX_COUNT ? `${MAX_COUNT}+` : String(n));

export function FilterChips({ label, chips, value, onChange, className }: { label: string; chips: readonly FilterChip[]; value: string | null; onChange: (v: string | null) => void; className?: string }) {
  const chip = (key: string, text: string, on: boolean, pick: () => void, icon?: ReactNode, count?: number) => (
    <Button key={key} size="xs" variant={on ? "secondary" : "ghost"} aria-pressed={on} className={`rounded-full ${on ? "text-foreground" : "text-muted-foreground"}`} onClick={pick}>
      {icon}
      {text}
      {count !== undefined && <span className="tabular-nums opacity-70">{countText(count)}</span>}
    </Button>
  );
  return (
    <div role="group" aria-label={label} className={`flex min-w-0 flex-wrap items-center gap-1 ${className ?? ""}`}>
      {chip("", "全部", value === null, () => onChange(null))}
      {chips.map((c) => chip(c.value, c.label, value === c.value, () => onChange(value === c.value ? null : c.value), c.icon, c.count))}
    </div>
  );
}
