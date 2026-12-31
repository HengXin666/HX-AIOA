import { Chip, ChipGroup } from "@hx/ui/ui/chip-group";
import { ToggleGroup, ToggleGroupItem } from "@hx/ui/ui/toggle-group";
import type { ReactNode } from "react";

// 选择器 (#535, docs/design/ui-spec/patterns/picker.md): 与安卓 kit 同名。
// KitSegment = 2 到 5 个互斥选项, 总有一个选中 (切换视图或一个值), 选中项主色实底 (同安卓 KitSegment 的 primaryContainer), 其余观感取 HX-UI 皮肤; KitChips = 筛选标签 (单选可回到 "全部", 或多选, 带计数), 观感同样取皮肤。
export type KitChoice<V extends string = string> = { value: V; label: ReactNode; icon?: ReactNode; count?: number; disabled?: boolean };

// 标签上的计数显示真数 (#1736): 226 次就写 226, 不封顶成 "99+" (数要能和标题, 结论行对得上)
const COUNT_MAX = Number.POSITIVE_INFINITY;
// HX-UI ToggleGroup 选中只换 accent 底, 暗色皮肤下与没选的几乎一样 (#799); 选中项改主色实底, 悬停不褪
const SEG_ON = "data-[state=on]:bg-sem-accent data-[state=on]:text-sem-on-accent data-[state=on]:hover:bg-sem-accent data-[state=on]:hover:text-sem-on-accent";

export function KitSegment<V extends string>({ label, options, value, onChange, fill, className }: { label: string; options: readonly KitChoice<V>[]; value: V | null; onChange: (v: V) => void; fill?: boolean; className?: string }) {
  return (
    <ToggleGroup type="single" variant="outline" size="sm" aria-label={label} value={value ?? ""} onValueChange={(v) => v && v !== value && onChange(v as V)} className={[fill ? "w-full" : "", className ?? ""].join(" ").trim() || undefined}>
      {options.map((o) => (
        <ToggleGroupItem key={o.value} value={o.value} disabled={o.disabled} className={fill ? `flex-1 gap-1.5 ${SEG_ON}` : `gap-1.5 ${SEG_ON}`}>
          {o.icon}
          {o.label}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}

// wrap: 放不下时换行 (表单里的单选, 选项要一眼看全, 同安卓 KitChips wrap); HX-UI ChipGroup 只会横滚, 这里按它的 data-slot 改成换行, 选中改用原地淡入
// look: soft 软底胶囊 (默认) / outline 描边小方块 (主机墙的排序与筛选, #34257 dstatus 式)
type ChipsBase<V extends string> = { label: string; options: readonly KitChoice<V>[]; all?: string | true; allCount?: number; wrap?: boolean; look?: "soft" | "outline"; className?: string };
const WRAP = "[&_[data-slot=chip-group-viewport]]:overflow-visible [&_[data-slot=chip-group-viewport]]:[mask-image:none] [&_[data-slot=chip-group-viewport]>div]:w-auto [&_[data-slot=chip-group-viewport]>div]:flex-wrap";
type ChipsOne<V extends string> = ChipsBase<V> & { multiple?: false; value: V | null; onChange: (v: V | null) => void };
type ChipsMany<V extends string> = ChipsBase<V> & { multiple: true; value: readonly V[]; onChange: (v: V[]) => void };

/** 筛选标签一排: 单选时有 all 就能再点一次回到 "全部" (value = null); multiple 时可多选。 */
export function KitChips<V extends string>(p: ChipsOne<V> | ChipsMany<V>) {
  const items = p.options.map((o) => (
    <Chip key={o.value} value={o.value} icon={o.icon} count={o.count} disabled={o.disabled}>
      {o.label}
    </Chip>
  ));
  const cls = [p.wrap ? WRAP : "", p.className ?? ""].join(" ").trim() || undefined;
  const animation = p.wrap ? "fade" : undefined;
  if (p.multiple)
    return (
      <ChipGroup aria-label={p.label} type="multiple" size="sm" variant={p.look ?? "soft"} animation={animation} countMax={COUNT_MAX} all={p.all} allCount={p.allCount} value={[...p.value]} onValueChange={(v) => p.onChange(v as V[])} className={cls}>
        {items}
      </ChipGroup>
    );
  return (
    <ChipGroup aria-label={p.label} type="single" size="sm" variant={p.look ?? "soft"} animation={animation} countMax={COUNT_MAX} all={p.all} allCount={p.allCount} deselectable={Boolean(p.all)} value={p.value} onValueChange={(v, d) => (d.all || v === "" ? p.all && p.onChange(null) : p.onChange(v as V))} className={cls}>
      {items}
    </ChipGroup>
  );
}

export type KitSegItem = { value: string; label: string; icon?: ReactNode; count?: string };

/** 插件界面里的分段 (1.13 segmented, 与安卓 KitSegmentView 同名): KitSegment 的节点入口, 选项可带图标与计数, 选了就交给 onChange (提交由插件界面做)。 */
export function KitSegmentView({ label, items, value, onChange }: { label: string; items: KitSegItem[]; value: string | null; onChange: (v: string) => void }) {
  const options = items.map((o) => ({ value: o.value, icon: o.icon, label: o.count ? <>{o.label}<span className="text-xs tabular-nums opacity-70">{o.count}</span></> : o.label }));
  return (
    <div data-kit="segmented" className="min-w-0">
      <KitSegment label={label} options={options} value={value} onChange={onChange} />
    </div>
  );
}
