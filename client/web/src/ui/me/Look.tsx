import { Button } from "@hx/ui/ui/button";
import { THEME_ACCENTS, useTheme, type ThemeAccent, type ThemeMode, type ThemeSkin } from "@hx/ui/theme";
import type { ReactNode } from "react";
import { appearance, useAppearance } from "../../core/appearance";
import { APPEARANCE } from "../../core/theme.gen";
import { Group } from "./parts";
import { KitSegment } from "../kit";

const MODES: { value: ThemeMode; label: string }[] = [
  { value: "light", label: "浅色" },
  { value: "dark", label: "深色" },
  { value: "system", label: "跟随系统" },
];
// 皮肤按这里的顺序列, multica 是默认放第一个; Record 保证 HX-UI 每个皮肤都有名字
const SKIN_TEXT: Record<ThemeSkin, string> = { multica: "Multica", quiet: "安静", default: "原样" };
const SKINS = Object.keys(SKIN_TEXT) as ThemeSkin[];
const ACCENT_TEXT: Record<ThemeAccent, string> = { ink: "墨", indigo: "靛蓝", emerald: "翠绿", rose: "玫红", amber: "琥珀", zinc: "石墨" };
const DEFAULT = "default";

function Choice({ value, set, items }: { value: string; set: (v: string) => void; items: { value: string; label: ReactNode }[] }) {
  return (
    <KitSegment label="外观" value={value} onChange={set} options={items} className="flex-wrap" />
  );
}

const Swatch = ({ color, preset }: { color?: string; preset?: ThemeAccent }) => <span aria-hidden data-theme={preset} className="size-3 rounded-full bg-brand" style={color ? { background: color } : undefined} />;

// 外观 (对照安卓 AppearancePage): 合成顺序 HX-UI 皮肤 (默认 multica) 与配色 -> 主题插件 -> 这里的强调色 / 圆角 / 紧凑 (#230)
export default function Look() {
  const { mode, setMode, skin, setSkin, accent, setAccent } = useTheme();
  const user = useAppearance();
  return (
    <>
      <Group title="明暗">
        <Choice value={mode} set={(v) => setMode(v as ThemeMode)} items={MODES} />
      </Group>
      <Group title="皮肤">
        <Choice value={skin} set={(v) => setSkin(v as ThemeSkin)} items={SKINS.map((k) => ({ value: k, label: SKIN_TEXT[k] }))} />
      </Group>
      <Group title="配色">
        <Choice value={accent} set={(v) => setAccent(v as ThemeAccent)} items={THEME_ACCENTS.map((a) => ({ value: a, label: <><Swatch preset={a} />{ACCENT_TEXT[a] ?? a}</> }))} />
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
