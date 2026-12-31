import { RadioGroup, RadioGroupCard } from "@hx/ui/ui/radio-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@hx/ui/ui/select";
import { Layers } from "lucide-react";
import { appearance } from "../../../core/appearance";
import { APPEARANCE } from "../../../core/theme.gen";
import { SHELL_LOOK_IDS, SHELL_LOOK_TEXT, shellLookOf, tweakWithLook, type ShellLook } from "../../../core/theme-look";
import { KitBlock, KitRow, KitRowGroup, KitSegment } from "../../kit";
import { CARD, MiniWindow } from "./MiniWindow";
import { useLook } from "./use-look";

const DEFAULT = "default";

/** 外观 → 材质: 平面 / 嵌板 (默认) / 壁纸 三档 (HX-UI SHELL_LOOKS), 用当前颜色画迷你窗口; 圆角与密度沿用原来的外观字段。 */
export function Material() {
  const { user, r } = useLook();
  const look = shellLookOf(r);
  return (
    <KitBlock title="材质" icon={<Layers />} hint="窗口的质感: 内容面怎么从外壳里分出来">
      <RadioGroup value={look} onValueChange={(v) => appearance.set({ tweak: tweakWithLook(user.tweak, v as ShellLook) })} aria-label="材质" className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
        {SHELL_LOOK_IDS.map((id) => (
          <RadioGroupCard
            key={id}
            value={id}
            className={CARD}
            title={SHELL_LOOK_TEXT[id].name}
            description={
              <span className="flex flex-col gap-1.5" data-shell-look={id}>
                <MiniWindow seeds={r.seeds} look={id} label={`${SHELL_LOOK_TEXT[id].name} 预览`} className="max-w-60 sm:max-w-none" />
                <span className="text-xs">{SHELL_LOOK_TEXT[id].desc}</span>
              </span>
            }
          />
        ))}
      </RadioGroup>
      <KitRowGroup inset={false}>
        <KitRow
          title="圆角"
          sub="卡片与控件的圆角 (px)"
          actions={
            <Select value={user.radius === null ? DEFAULT : String(user.radius)} onValueChange={(v) => appearance.set({ radius: v === DEFAULT ? null : Number(v) })}>
              <SelectTrigger size="sm" className="w-28" aria-label="圆角">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={DEFAULT}>跟材质</SelectItem>
                {APPEARANCE.radius.map((n) => (
                  <SelectItem key={n} value={String(n)}>
                    {n}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          }
        />
        <KitRow title="密度" sub="紧凑时间距收小一档" actions={<KitSegment label="密度" value={user.compact ? "compact" : DEFAULT} onChange={(v) => appearance.set({ compact: v === "compact" })} options={[{ value: DEFAULT, label: "标准" }, { value: "compact", label: "紧凑" }]} />} />
      </KitRowGroup>
    </KitBlock>
  );
}
