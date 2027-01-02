import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, join } from "node:path";

// Kit 视觉令牌守卫 (#2625, docs/design/ui-kit.md "视觉令牌"): 主人 2027-01-02 "图的大小也不统一吗? 有些图有大有小的" "那几个框连对齐都没对齐"。
// 比例, 列宽, 间距只从 client/web/src/ui/kit/layout.ts 取, 同一页的图与栅格才是一个尺寸体系; 这里拦三种回潮:
// (1) 画 <img> 只许在登记过的件里, 且每张都写明 object-cover / object-contain (放在固定比例框里, 不按原图尺寸撑);
// (2) gridTemplateColumns 与 minmax( 只许在 layout.ts (heat.tsx 的 gridTemplateRows 是按周排的热力格, 例外);
// (3) 卡片栅格不许 items-start (同行卡片不等高)。
// pnpm run check:kit 跑它; --self-test 用埋好的反例自测守卫本身。
export const SCOPES = ["client/web/src/ui/kit", "client/web/src/ui/pview"];
const SKIP = /\.(check|harness)\.|(^|\/)(dev-harness|kit-shots)\.tsx$/;
// 画图的件: 头像, 改头像, 看大图, 选图, 海报, KitMedia, 宫格, 条目头与行首缩略图 (media.tsx, #2351)
export const IMG_ALLOW = ["avatar.tsx", "avatar-edit.tsx", "image-viewer.tsx", "image-picker.tsx", "poster.tsx", "data.tsx", "album.tsx", "media.tsx"];
const LAYOUT = "layout.ts";
const HEAT = "heat.tsx";
const CARD_GRID_FILE = "agent.tsx";

export type Hit = { file: string; line: number; why: string };

const WHY_IMG_FILE = "新的 <img>: 图一律经 Kit 件画 (海报 KitPoster, 单张 KitMedia, 多张 KitAlbum, 缩略图 KitThumb), 它们的框比例取 layout.ts 的 KIT_RATIO; 真要新件就登记进本脚本 IMG_ALLOW 并写理由";
const WHY_IMG_FIT = "<img> 没写 object-cover / object-contain: 放进固定比例框 (KIT_RATIO) 里按框裁或按框缩, 不按原图尺寸撑, 否则同一页的图有大有小";
const WHY_TRACK = "栅格列宽写在了 layout.ts 以外: 用 layout.ts 的 KIT_POSTER_GRID / KIT_CARD_GRID / KIT_STAT_GRID / KIT_CELL_GRID / kitCols / KIT_COLS, 缺哪种就在 layout.ts 加一个令牌";
const WHY_CARD = "卡片栅格用了 items-start, 同一行卡片不等高: 改 items-stretch, 卡片根元素 h-full 撑满格子";

// 去掉注释, 保留换行以便报行号; "://" 与字符串里的 "//" 不算注释
const stripComments = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " ")).replace(/(^|[^:"'`])\/\/.*$/gm, "$1");
const lineAt = (text: string, i: number) => text.slice(0, i).split("\n").length;

/** 从 "<img" 起数到这个 JSX 元素的结尾 (跳过 {..} 里的 =>), 返回开标签全文。 */
function tagAt(text: string, i: number): string {
  let depth = 0;
  for (let j = i; j < text.length; j++) {
    const c = text[j];
    if (c === "{") depth++;
    else if (c === "}") depth--;
    else if (c === ">" && depth === 0) return text.slice(i, j + 1);
  }
  return text.slice(i);
}

/** 扫一个文件; file 用仓库相对路径, 只看文件名归类。 */
export function scanSource(file: string, raw: string): Hit[] {
  const name = basename(file);
  const text = stripComments(raw);
  const out: Hit[] = [];
  for (const m of text.matchAll(/<img\b/g)) {
    const line = lineAt(text, m.index);
    if (!IMG_ALLOW.includes(name)) out.push({ file, line, why: WHY_IMG_FILE });
    else if (!/\bobject-(cover|contain)\b/.test(tagAt(text, m.index))) out.push({ file, line, why: WHY_IMG_FIT });
  }
  if (name !== LAYOUT) {
    const lines = text.split("\n");
    lines.forEach((l, i) => {
      if (!/gridTemplateColumns|minmax\(/.test(l)) return;
      if (name === HEAT && /gridTemplateRows/.test(l) && !/gridTemplateColumns/.test(l)) return;
      out.push({ file, line: i + 1, why: WHY_TRACK });
    });
  }
  if (name === CARD_GRID_FILE)
    for (const m of text.matchAll(/["`][^"`\n]*\bgrid-cols-[^"`\n]*["`]/g)) if (/\bitems-start\b/.test(m[0])) out.push({ file, line: lineAt(text, m.index), why: WHY_CARD });
  return out;
}

function walk(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.tsx?$/.test(f) && !SKIP.test(p)) out.push(p);
  }
  return out;
}

export const scanRepo = (): Hit[] => SCOPES.flatMap((d) => walk(d)).flatMap((f) => scanSource(f, readFileSync(f, "utf8")));

// 守卫自测: 反例 (当年真出过的写法) 都要抓到, 正例不能误报
const K = "client/web/src/ui/kit/";
const BAD: [string, string][] = [
  [`${K}data.tsx`, `<img src={url} alt={alt ?? ""} loading="lazy" onError={() => setFailed(true)} className="max-h-[40rem] w-full" />`],
  [`${K}rows.tsx`, `<img src={src} className="size-full object-cover" />`],
  ["client/web/src/ui/pview/ViewX.tsx", `return <img src={n.url} alt="" />;`],
  [`${K}poster.tsx`, `const GRID = { gridTemplateColumns: "repeat(auto-fill, minmax(min(8rem, calc((100% - 1rem) / 3)), 1fr))" } as const;`],
  [`${K}cells.tsx`, `const GRID = {\n  gridTemplateColumns: "repeat(auto-fill, minmax(2.75rem, 1fr))",\n} as const;`],
  [`${K}album.tsx`, "<div style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }} />"],
  [`${K}heat.tsx`, `style={{ gridTemplateColumns: "repeat(7, 1fr)" }}`],
  [`${K}ext-link.tsx`, `<dl className="grid grid-cols-[2.5rem_minmax(0,1fr)] gap-x-2" />`],
  [`${K}agent.tsx`, `return <div className="grid grid-cols-1 items-start gap-3 xl:grid-cols-2">{children}</div>;`],
];
const GOOD: [string, string][] = [
  [`${K}poster.tsx`, `<img src={src} alt={alt} loading="lazy" referrerPolicy="no-referrer" onError={() => setFailed(true)} className="size-full object-cover" />`],
  [`${K}data.tsx`, "<img ref={measure} src={url} onLoad={onLoad} onError={() => setFailed(true)} className={`relative size-full ${fit === 1 ? \"object-contain\" : \"object-cover\"}`} />"],
  [`${K}layout.ts`, "export const kitCols = (n: number) => ({ gridTemplateColumns: `repeat(${n}, minmax(0, 1fr))` });"],
  [`${K}heat.tsx`, "gridTemplateRows: `repeat(${HEAT_ROWS}, minmax(0, 1fr))`,"],
  [`${K}agent.tsx`, "return <div className={`grid grid-cols-1 items-stretch ${KIT_GAP.card} xl:grid-cols-2`}>{children}</div>;"],
  [`${K}agent.tsx`, `<div className="flex items-start gap-2">`],
  [`${K}rows.tsx`, `// 旧写法 <img src={x} /> 与 minmax(0, 1fr) 只出现在注释里`],
];

if (process.argv[1]?.endsWith("check-kit-layout.ts")) {
  if (process.argv.includes("--self-test")) {
    const missed = BAD.filter(([f, t]) => scanSource(f, t).length === 0).map(([f, t]) => `${f}: ${t.slice(0, 40)}`);
    const wrong = GOOD.filter(([f, t]) => scanSource(f, t).length > 0).map(([f, t]) => `${f}: ${t.slice(0, 40)}`);
    if (missed.length || wrong.length) {
      console.error(`Kit 视觉令牌守卫自测失败: 漏报 ${missed.join("; ") || "无"}; 误报 ${wrong.join("; ") || "无"}`);
      process.exit(1);
    }
    console.log(`Kit 视觉令牌守卫自测通过: ${BAD.length} 条反例都抓到, ${GOOD.length} 条正例不误报`);
  } else {
    const hits = scanRepo();
    if (hits.length) {
      console.error(`Kit 视觉令牌 (#2625) 有 ${hits.length} 处问题:\n${hits.map((h) => `- ${h.file}:${h.line}: ${h.why}`).join("\n")}`);
      process.exit(1);
    }
    console.log(`Kit 视觉令牌核对通过: ${SCOPES.join(", ")} 的图都在固定比例框里, 列宽只从 layout.ts 取, 卡片栅格等高`);
  }
}
