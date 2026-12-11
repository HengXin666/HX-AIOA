// 组件库截图的数据 (#219): 把组件库插件的整页 (server/src/kit/gallery.ts) 用固定时刻画一遍, 存成 JSON, 两端截图都读它
// 用法: pnpm run gen:kit-gallery (改了组件库样例后跑一次再提交); --check 只核对是否同步 (CI 用)
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { renderGallery } from "../server/src/kit/gallery";

export const KIT_GALLERY_FILE = "docs/api/plugin-ui/gallery.json";
// 截图里的 "现在": 固定下来, 时刻格子 (多久前 / 多久后) 每次截出来一样
export const KIT_SHOT_NOW = 1_764_633_600_000;

const body = `${JSON.stringify({ now: KIT_SHOT_NOW, view: renderGallery(KIT_SHOT_NOW) }, null, 2)}\n`;
if (process.argv.includes("--check")) {
  let old = "";
  try {
    old = readFileSync(KIT_GALLERY_FILE, "utf8");
  } catch {
    old = "";
  }
  if (old !== body) {
    console.error(`${KIT_GALLERY_FILE} 与组件库样例不同步, 跑 pnpm run gen:kit-gallery 再重截图 (pnpm run kit:shots)`);
    process.exit(1);
  }
  console.log("组件库截图数据已同步");
} else {
  mkdirSync(dirname(KIT_GALLERY_FILE), { recursive: true });
  writeFileSync(KIT_GALLERY_FILE, body);
  console.log(`已写 ${KIT_GALLERY_FILE}`);
}
