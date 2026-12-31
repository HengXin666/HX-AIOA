import { THEME_FONTS_CODE, THEME_FONTS_UI, THEME_SIZE_DEFAULT, type ThemeFonts } from "@hx-aioa/protocol";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@hx/ui/ui/select";
import { Type as TypeIcon } from "lucide-react";
import { appearance } from "../../../core/appearance";
import { FONT_CODE_DEFAULT, FONT_CODE_TEXT, FONT_UI_DEFAULT, FONT_UI_TEXT, LOOK_SIZES, type LookSize } from "../../../core/theme-look";
import { KitBlock, KitRow, KitRowGroup, KitSegment } from "../../kit";
import { useLook } from "./use-look";

function FontSelect<V extends string>({ label, value, items, text, onChange }: { label: string; value: V; items: readonly V[]; text: Record<V, string>; onChange: (v: V) => void }) {
  return (
    <Select value={value} onValueChange={(v) => onChange(v as V)}>
      <SelectTrigger size="sm" className="w-28" aria-label={label}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {items.map((f) => (
          <SelectItem key={f} value={f}>
            {text[f]}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** 外观 → 文字: 界面字体, 代码字体 (只选内置字族, 中文回落到思源黑体) 与字号 12 / 13 / 14 (HX-UI --hx-font-size, 其余字级跟着缩放)。 */
export function Type() {
  const { user, r } = useLook();
  const fonts = r.fonts;
  const setFonts = (patch: ThemeFonts) => {
    const next = { ...user.tweak?.fonts, ...patch };
    if (next.ui === FONT_UI_DEFAULT && !r.fonts.ui) delete next.ui;
    if (next.code === FONT_CODE_DEFAULT && !r.fonts.code) delete next.code;
    appearance.tweak({ fonts: Object.keys(next).length ? next : undefined });
  };
  const size = (LOOK_SIZES as readonly number[]).includes(r.size) ? String(r.size) : null;
  return (
    <KitBlock title="文字" icon={<TypeIcon />} hint="主题可以给默认字体, 这里的选择盖过它">
      <KitRowGroup inset={false}>
        <KitRow title="界面字体" sub="中文回落到思源黑体" actions={<FontSelect label="界面字体" value={fonts.ui ?? FONT_UI_DEFAULT} items={THEME_FONTS_UI} text={FONT_UI_TEXT} onChange={(ui) => setFonts({ ui })} />} />
        <KitRow title="代码字体" sub="代码块, 命令与差异" actions={<FontSelect label="代码字体" value={fonts.code ?? FONT_CODE_DEFAULT} items={THEME_FONTS_CODE} text={FONT_CODE_TEXT} onChange={(code) => setFonts({ code })} />} />
        <KitRow
          title="字号"
          sub="正文大小, 其他字级同步缩放"
          actions={<KitSegment label="字号" value={size} onChange={(v) => appearance.tweak({ size: Number(v) === THEME_SIZE_DEFAULT ? undefined : (Number(v) as LookSize) })} options={LOOK_SIZES.map((n) => ({ value: String(n), label: String(n) }))} />}
        />
      </KitRowGroup>
    </KitBlock>
  );
}
