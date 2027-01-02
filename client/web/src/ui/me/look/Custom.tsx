import type { ThemeColors3 } from "@hx-aioa/protocol";
import { seedsFrom3 } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { Input } from "@hx/ui/ui/input";
import { Slider } from "@hx/ui/ui/slider";
import { Pipette } from "lucide-react";
import { useEffect, useState } from "react";
import { appearance } from "../../../core/appearance";
import { colorsOf, colorsOk, CONTRAST_NAME, CONTRAST_STEPS, contrastOf, readability, tweakWithColors } from "../../../core/theme-look";
import { KitBlock, KitNotice, KitRow, KitRowGroup } from "../../kit";
import { useLook } from "./use-look";

type Key = keyof ThemeColors3;
const ROWS: { k: Key; title: string; sub: string }[] = [
  { k: "bg", title: "背景", sub: "窗口底色, 面板与悬停层由它推导" },
  { k: "fg", title: "前景", sub: "正文颜色, 次级文字与分隔线由它推导" },
  { k: "accent", title: "强调色", sub: "只用于选中, 主按钮与焦点" },
];
const HEX = /^#?([0-9a-fA-F]{6})$/;
const MODE_ZH = { dark: "深色", light: "浅色" } as const;

/** 一个颜色: 系统取色 + 十六进制输入, 输入合法才提交, 失焦回到当前值。 */
function HexField({ title, value, onCommit }: { title: string; value: string; onCommit: (v: string) => void }) {
  const [text, setText] = useState(value.slice(1));
  useEffect(() => setText(value.slice(1)), [value]);
  const edit = (raw: string) => {
    const v = raw.replace(/[^0-9a-fA-F]/g, "").slice(0, 6);
    setText(v);
    const m = HEX.exec(v);
    if (m) onCommit(`#${m[1]!.toUpperCase()}`);
  };
  return (
    <span className="flex items-center gap-1.5">
      <Input type="color" aria-label={`${title} 取色`} value={value.toLowerCase()} onChange={(e) => onCommit(e.target.value.toUpperCase())} className="size-8 shrink-0 cursor-pointer p-0.5" />
      <Input aria-label={`${title} 十六进制`} value={text} onChange={(e) => edit(e.target.value)} onBlur={() => setText(value.slice(1))} maxLength={7} spellCheck={false} className="h-8 w-[5.5rem] font-mono text-xs uppercase" />
    </span>
  );
}

/** 外观 → 自定义: 基于当前主题改 背景 / 前景 / 强调色 (经 seedsFrom3 扩成整套) 与对比度, 下面实时检查可读性 (themeContrast)。 */
export function Custom() {
  const { user, mode, r } = useLook();
  const cur = colorsOf(r, user.tweak);
  const own = Boolean(user.tweak?.colors?.[mode]);
  // 没改过时量主题自己的 seed; 改过时量三色扩出来的那套 (被拒时下面另说)
  const seeds = !own ? r.seeds : colorsOk(cur) ? seedsFrom3(cur.bg, cur.fg, cur.accent) : null;
  const report = seeds ? readability(seeds, mode) : null;
  const rejected = r.ignored.some((s) => s.startsWith(`tweak.colors.${mode}`));
  const [contrast, setContrast] = useState(contrastOf(user.tweak));
  useEffect(() => setContrast(contrastOf(user.tweak)), [user.tweak]);
  const set = (k: Key, v: string) => appearance.set({ tweak: tweakWithColors(user.tweak, mode, { ...cur, [k]: v }), accent: null });
  const fails = report?.pairs.filter((p) => !p.ok) ?? [];
  return (
    <KitBlock
      title="自定义颜色"
      icon={<Pipette />}
      hint={`改的是${MODE_ZH[mode]}下的三色, 换主题时清掉`}
      action={
        own ? (
          <Button variant="ghost" size="sm" onClick={() => appearance.set({ tweak: tweakWithColors(user.tweak, mode, null) })}>
            用回主题颜色
          </Button>
        ) : undefined
      }
    >
      <KitRowGroup inset={false}>
        {ROWS.map(({ k, title, sub }) => (
          <KitRow key={k} title={title} sub={sub} actions={<HexField title={title} value={cur[k]} onCommit={(v) => set(k, v)} />} />
        ))}
        <KitRow
          title="对比度"
          sub="拉开表面与文字的层级差"
          actions={
            <span className="flex w-44 items-center gap-3">
              <Slider aria-label="对比度" min={0} max={CONTRAST_STEPS} step={1} value={[contrast]} onValueChange={([v]) => v !== undefined && setContrast(v)} onValueCommit={([v]) => v !== undefined && appearance.tweak({ contrast: v / CONTRAST_STEPS })} />
              <span className="w-8 text-right text-sm tabular-nums text-muted-foreground">{contrast}</span>
            </span>
          }
        />
      </KitRowGroup>
      <div data-readability={fails.length}>
        {rejected ? (
          <KitNotice tone="warning" title="这组颜色暂不生效">
            可读性比主题原色差, 先用主题原色; 把前景与背景拉开些再试。
          </KitNotice>
        ) : fails.length ? (
          <KitNotice tone="warning" title={`${fails.length} 处可读性不达标`}>
            {fails.map((p) => `${CONTRAST_NAME[p.fg] ?? p.fg}在${CONTRAST_NAME[p.bg] ?? p.bg}上 ${p.ratio} (要 ${p.min})`).join(", ")}
          </KitNotice>
        ) : (
          <KitNotice tone="success" title="可读性达标">
            正文, 次要文字与强调色在各层背景上都够清楚 (正文 ≥ 4.5, 强调色 ≥ 3)。
          </KitNotice>
        )}
      </div>
    </KitBlock>
  );
}
