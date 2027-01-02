import type { ThemeSeeds } from "@hx-aioa/protocol";
import type { CSSProperties } from "react";
import type { ShellLook } from "../../../core/theme-look";

// 迷你窗口: 用一组 seed 画侧栏 + 内容面, 主题预设与材质卡共用; 颜色全来自主题数据, 不写死色值
const SIDE_LINES = ["70%", "55%", "80%", "60%"];
const MAIN_LINES = ["45%", "85%", "70%"];
const WALL_ALPHA = "59";
const LINE_ALPHA = "66";
// 预设卡与材质卡 (HX-UI RadioGroupCard): 里面那层文字列没有 min-w-0, 长名字会把卡撑宽, 这里补上
export const CARD = "min-w-0 p-2.5 [&>span]:min-w-0 [&>span]:grid-cols-[minmax(0,1fr)] [&>span>span]:min-w-0";

export function MiniWindow({ seeds, look, label, className }: { seeds: ThemeSeeds; look: ShellLook; label: string; className?: string }) {
  const flat = look === "flat";
  const wall = look === "wallpaper";
  const frame: CSSProperties = {
    background: wall ? `radial-gradient(circle at 85% 15%, ${seeds.accent.slice(0, 7)}${WALL_ALPHA}, transparent 60%), ${seeds.canvas}` : seeds.canvas,
  };
  const sheet: CSSProperties = flat ? { background: seeds.canvas } : { background: wall ? `${seeds.sheet.slice(0, 7)}B3` : seeds.sheet, boxShadow: `0 0 0 1px ${seeds.border}` };
  const line = (c: string, w: string, i: number) => <span key={i} className="block h-1 rounded-full" style={{ width: w, background: `${c.slice(0, 7)}${LINE_ALPHA}` }} />;
  return (
    <span role="img" aria-label={label} data-mini-window={look} className={`flex aspect-[16/9] w-full overflow-hidden rounded-md ${className ?? ""}`} style={frame}>
      <span className="flex w-[30%] flex-col gap-1.5 p-2" style={{ background: flat || wall ? undefined : seeds.sidebar }}>
        {SIDE_LINES.map((w, i) => (i === 1 ? <span key={i} className="block h-1.5 rounded-sm" style={{ width: "90%", background: `${seeds.text.slice(0, 7)}26` }} /> : line(seeds.textMuted, w, i)))}
      </span>
      <span className={`flex min-w-0 flex-1 flex-col gap-1.5 p-2 ${flat ? "" : "my-1.5 mr-1.5 rounded-md"}`} style={sheet}>
        {MAIN_LINES.map((w, i) => line(i ? seeds.textMuted : seeds.text, w, i))}
        <span className="mt-auto block h-1.5 w-1/4 rounded-full" style={{ background: seeds.accent }} />
      </span>
    </span>
  );
}
