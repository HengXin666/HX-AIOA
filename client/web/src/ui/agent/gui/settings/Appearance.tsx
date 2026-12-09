import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@hx/ui/ui/select";
import { Slider } from "@hx/ui/ui/slider";
import { useEffect, useState } from "react";
import { agPrefs, useAgPrefs } from "../../../../agentgui/prefs";
import { readWidthPref, WIDTH_MODES, widthModeOf, writeWidthPref, type WidthPref } from "../ContentWidth";
import { KitRow, KitRowGroup } from "../../../kit";
import { ResetCtl, Section } from "./Row";

// 外观 (同 t3code AppearanceSettingsPanel 的 对话宽度 与 TypographySettings 的 界面字号); 都存本机
const FONT_MIN = 12;
const FONT_MAX = 20;
const FONT_DEFAULT = 16;
const CUSTOM = "custom";

export function AppearancePanel() {
  const p = useAgPrefs();
  const size = p.fontSize ?? FONT_DEFAULT;
  const [width, setWidth] = useState<WidthPref>(readWidthPref);
  useEffect(() => {
    const sync = () => setWidth(readWidthPref());
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, []);
  const mode = widthModeOf(width);
  const pickWidth = (v: string) => {
    const next: WidthPref = v === "wide" || v === "full" ? v : null;
    writeWidthPref(next);
    setWidth(next);
  };
  return (
    <Section title="界面" sub="只存在这台设备上">
      <KitRowGroup inset={false}>
        <KitRow
          title="界面字号"
          sub={`整个工作台的文字与间距一起缩放; 当前 ${size}px`}
          actions={<ResetCtl title="界面字号" onReset={p.fontSize ? () => agPrefs.setFontSize(undefined) : undefined}><div className="flex w-56 items-center gap-3">
              <Slider aria-label="界面字号" min={FONT_MIN} max={FONT_MAX} step={1} value={[size]} formatValue={(v) => `${v}px`} onValueChange={([v]) => agPrefs.setFontSize(v === FONT_DEFAULT ? undefined : v)} />
              <span className="w-10 text-right text-sm tabular-nums text-muted-foreground">{size}px</span>
            </div></ResetCtl>}
        />
        <KitRow
          title="正文宽度"
          sub={mode === CUSTOM ? `大屏上消息与输入框多宽; 现在是会话页两侧手柄拖出来的 ${width}px` : "大屏上消息与输入框多宽; 也可以在会话页两侧的手柄上拖, 双击恢复默认"}
          actions={<ResetCtl title="正文宽度" onReset={mode !== "comfortable" ? () => pickWidth("comfortable") : undefined}><Select value={mode} onValueChange={pickWidth}>
              <SelectTrigger size="sm" className="w-36" aria-label="正文宽度">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {WIDTH_MODES.map((m) => (
                  <SelectItem key={m.value} value={m.value}>
                    {m.label}
                  </SelectItem>
                ))}
                {mode === CUSTOM && <SelectItem value={CUSTOM}>自定义 ({width}px)</SelectItem>}
              </SelectContent>
            </Select></ResetCtl>}
        />
      </KitRowGroup>
    </Section>
  );
}
