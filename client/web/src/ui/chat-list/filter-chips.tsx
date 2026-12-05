import { Chip, ChipGroup } from "@hx/ui/ui/chip-group";
import type { ReactNode } from "react";

// 筛选标签一排 (全部 / 未读 / 标签, 全部 / 星标): 单选, 再点一次回到 "全部"。
export type FilterChip = { value: string; label: string; icon?: ReactNode; count?: number };

const MAX_COUNT = 99;

export function FilterChips({ label, chips, value, onChange, className }: { label: string; chips: readonly FilterChip[]; value: string | null; onChange: (v: string | null) => void; className?: string }) {
  return (
    <ChipGroup aria-label={label} size="sm" variant="soft" all deselectable countMax={MAX_COUNT} value={value} onValueChange={(v, d) => onChange(d.all ? null : v)} className={className}>
      {chips.map((c) => (
        <Chip key={c.value} value={c.value} icon={c.icon} count={c.count}>
          {c.label}
        </Chip>
      ))}
    </ChipGroup>
  );
}
