import { Button } from "@hx/ui/ui/button";
import { THEME_ACCENTS, useTheme, type ThemeAccent, type ThemeMode } from "@hx/ui/theme";
import { ToggleGroup, ToggleGroupItem } from "@hx/ui/ui/toggle-group";
import type { ReactNode } from "react";
import { appearance, useAppearance } from "../../core/appearance";
import { APPEARANCE } from "../../core/theme.gen";
import { Group } from "./parts";

const MODES: { value: ThemeMode; label: string }[] = [
  { value: "light", label: "浅色" },
  { value: "dark", label: "深色" },
  { value: "system", label: "跟随系统" },
];
const SKIN_TEXT: Record<ThemeAccent, string> = { ink: "墨", indigo: "靛蓝", emerald: "翠绿", rose: "玫红", amber: "琥珀", zinc: "石墨" };
const DEFAULT = "default";

function Choice({ value, set, items }: { value: string; set: (v: string) => void; items: { value: string; label: ReactNode }[] }) {
  return (
    <ToggleGroup type="single" variant="outline" value={value} onValueChange={(v) => v && set(v)} className="flex-wrap">
      {items.map((i) => (
        <ToggleGroupItem key={i.value} value={i.value} className="gap-2">
          {i.label}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}

const Swatch = ({ color, skin }: { color?: string; skin?: ThemeAccent }) => <span aria-hidden data-theme={skin} className="size-3 rounded-full bg-primary" style={color ? { background: color } : undefined} />;

// 外观 (对照安卓 AppearancePage): 合成顺序 HX-UI 皮肤 -> AIOA 覆盖 -> 主题插件 -> 这里的强调色 / 圆角 / 紧凑 (#230)
export default function Look() {
  const { mode, setMode, accent: skin, setAccent: setSkin } = useTheme();
  const user = useAppearance();
  return (
    <>
      <Group title="明暗">
        <Choice value={mode} set={(v) => setMode(v as ThemeMode)} items={MODES} />
      </Group>
      <Group title="皮肤">
        <Choice value={skin} set={(v) => setSkin(v as ThemeAccent)} items={THEME_ACCENTS.map((a) => ({ value: a, label: <><Swatch skin={a} />{SKIN_TEXT[a] ?? a}</> }))} />
      </Group>
      <Group title="强调色">
        <Choice
          value={user.accent ?? DEFAULT}
          set={(v) => appearance.set({ accent: v === DEFAULT ? null : v })}
          items={[{ value: DEFAULT, label: "跟随皮肤" }, ...APPEARANCE.accents.map((c) => ({ value: c, label: <Swatch color={c} /> }))]}
        />
      </Group>
      <Group title="圆角">
        <Choice
          value={user.radius === null ? DEFAULT : String(user.radius)}
          set={(v) => appearance.set({ radius: v === DEFAULT ? null : Number(v) })}
          items={[{ value: DEFAULT, label: "默认" }, ...APPEARANCE.radius.map((r) => ({ value: String(r), label: String(r) }))]}
        />
      </Group>
      <Group title="密度">
        <Choice value={user.compact ? "compact" : DEFAULT} set={(v) => appearance.set({ compact: v === "compact" })} items={[{ value: DEFAULT, label: "标准" }, { value: "compact", label: "紧凑" }]} />
      </Group>
      <div>
        <Button variant="outline" size="sm" onClick={() => appearance.reset()}>
          恢复默认
        </Button>
      </div>
    </>
  );
}
