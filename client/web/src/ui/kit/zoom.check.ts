// KitImageViewer 缩放自测: node --import tsx client/web/src/ui/kit/zoom.check.ts (不进应用包)
import { doubleTap, FIT, ZOOM_MAX, zoomTo } from "./zoom";

let n = 0;
function eq(got: unknown, want: unknown, what: string): void {
  n++;
  if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(`失败: ${what}: ${JSON.stringify(got)}`);
}
// 在 (100, -200) 处从 1 倍放到 2 倍: 该点不动, 图往反方向挪
eq(zoomTo(FIT, 2, 100, -200), { s: 2, x: -100, y: 200 }, "以指针为中心放大");
eq(zoomTo(FIT, 99).s, ZOOM_MAX, "上限");
eq(zoomTo({ s: 2, x: 30, y: 40 }, 0.5), FIT, "缩回 1 倍归位");
eq(doubleTap(FIT, 0, 0).s, 2.5, "双击放大");
eq(doubleTap({ s: 2.5, x: 9, y: 9 }, 0, 0), FIT, "再双击复原");
console.log(`KitImageViewer 缩放自测通过 (${n} 项)`);
