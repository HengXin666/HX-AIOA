import { Badge } from "@hx/ui/ui/badge";
import { Button } from "@hx/ui/ui/button";
import { RadioGroup, RadioGroupCard } from "@hx/ui/ui/radio-group";
import { useTheme, type ThemeMode } from "@hx/ui/theme";
import { Palette, Store } from "lucide-react";
import { NavLink } from "../../../app/nav-link";
import { appearance } from "../../../core/appearance";
import { pickedPreset, presetsOf, themeWithPreset, tweakWithColors, type ThemePreset } from "../../../core/theme-look";
import { KitBlock, KitNotice, KitRow, KitRowGroup, KitSegment } from "../../kit";
import { CARD, MiniWindow } from "./MiniWindow";
import { THEMES_HREF, previewLook } from "../plugins/theme-market";
import { useLook } from "./use-look";

const MODES: { value: ThemeMode; label: string }[] = [
  { value: "dark", label: "深色" },
  { value: "light", label: "浅色" },
  { value: "system", label: "跟随系统" },
];
const DARK_ONLY = "仅深色";
const BUILTIN_NOTE = "深浅都有";


function PresetCard({ p, preview }: { p: ThemePreset; preview: "dark" | "light" }) {
  const seeds = p.seeds[preview] ?? p.seeds.dark!;
  const look = previewLook(p.material);
  return (
    <RadioGroupCard
      value={p.id}
      className={CARD}
      title={<span className="block truncate">{p.name}</span>}
      description={
        <span className="flex min-w-0 flex-col gap-1.5" data-theme-preset={p.id}>
          <MiniWindow seeds={seeds} look={look} label={`${p.name} 预览`} />
          <span className="flex min-w-0 items-center gap-1.5 text-xs">
            <span className="truncate">{p.author ?? BUILTIN_NOTE}</span>
            {!p.modes.includes("light") && (
              <Badge variant="outline" className="ml-auto shrink-0 font-normal">
                {DARK_ONLY}
              </Badge>
            )}
            {p.fails > 0 && <span className="shrink-0 text-warning">{p.fails} 处对比度不达标</span>}
          </span>
        </span>
      }
    />
  );
}

/** 外观 → 主题: 明暗 + 预设 (内置 + 已启用主题插件, 迷你窗口预览)。选一套深浅两边同用, 主题没有浅色时浅色下回到内置。 */
export function Themes() {
  const { mode: themeMode, setMode } = useTheme();
  const { user, catalog, mode } = useLook();
  const presets = presetsOf(catalog);
  const picked = pickedPreset(user, "dark", catalog);
  const pickedP = presets.find((p) => p.id === picked);
  const pick = (id: string) => appearance.set({ theme: themeWithPreset(id), tweak: tweakWithColors(tweakWithColors(user.tweak, "dark", null), "light", null), accent: null });
  return (
    <KitBlock title="主题" icon={<Palette />} count={presets.length} hint="内置主题与已启用的主题插件, 各层颜色都由主题推导"
      action={
        // 插件市场的主题筛选 (W3): 启用即套用, 提示里可撤销
        <Button asChild size="sm" variant="ghost" data-themes-market="">
          <NavLink href={THEMES_HREF}>
            <Store />
            去市场找主题
          </NavLink>
        </Button>
      }
    >
      <KitRowGroup inset={false}>
        <KitRow title="明暗" sub="深色优先, 主题没浅色时用内置" actions={<KitSegment label="明暗" value={themeMode} onChange={(v) => setMode(v as ThemeMode)} options={MODES} />} />
      </KitRowGroup>
      <RadioGroup value={picked} onValueChange={pick} aria-label="主题预设" className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
        {presets.map((p) => (
          <PresetCard key={p.id} p={p} preview={mode} />
        ))}
      </RadioGroup>
      {mode === "light" && pickedP && !pickedP.modes.includes("light") && (
        <KitNotice tone="muted">
          {pickedP.name} 只有深色, 浅色下用内置主题。
        </KitNotice>
      )}
    </KitBlock>
  );
}
