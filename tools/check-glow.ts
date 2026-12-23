import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { CASES } from "./check-glow-cases";
import { type Kind, cssHits } from "./check-glow-css";
import { ktHits } from "./check-glow-kt";
import { webHits } from "./check-glow-web";

// 流光着色守卫 (#577, docs/design/ui-spec/patterns/glow.md): 光效与混合着色只经 KitGlow (Web kit/glow.tsx + index.css 的 .aioa-glow, 安卓 kit/KitGlow.kt)。
// 页面与别的件里写混合模式, 自造扫光 (渐变 + 会让它走起来的动画), 用 HX-UI 自带的扫光都报错; 无限循环按整个文件 / 函数判, 一次性动画只看同一个元素。
// pnpm run check:kit 跑它, 先 --self-test 自测规则 (用例在 check-glow-cases.ts)。
const WEB = { roots: ["client/web/src"], skip: [/\/ui\/kit\/glow\.tsx$/, /\.check\.tsx?$/] };
const ANDROID = {
  roots: ["client/android/app/src/main/java", "client/android/hxui/src/commonMain", "client/android/ui/src/commonMain", "client/android/gallery/src"],
  skip: [/\/(?:kit|hxui)\/KitGlow\.kt$/, /\/build\//],
};

export function hits(text: string, kind: Kind, file = ""): string[] {
  if (kind === "css") return cssHits(text, file);
  return kind === "kt" ? ktHits(text) : webHits(text);
}

function walk(dir: string, ext: RegExp, skip: RegExp[], out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) walk(p, ext, skip, out);
    else if (ext.test(f) && !skip.some((re) => re.test(p))) out.push(p);
  }
  return out;
}

if (process.argv.includes("--self-test")) {
  for (const [text, kind, bad, file] of CASES) if (Boolean(hits(text, kind, file).length) !== bad) throw new Error(`自测: ${bad ? "该报的没报" : "不该报的报了"}: ${text}`);
  console.log(`流光着色守卫自测通过: ${CASES.filter((c) => c[2]).length} 条反例都抓到, ${CASES.filter((c) => !c[2]).length} 条正例不误报`);
}

const errs: string[] = [];
const scan = (scope: { roots: string[]; skip: RegExp[] }, ext: RegExp) => {
  for (const root of scope.roots)
    for (const f of walk(root, ext, scope.skip)) {
      const kind: Kind = f.endsWith(".css") ? "css" : f.endsWith(".kt") ? "kt" : "web";
      errs.push(...hits(readFileSync(f, "utf8"), kind, f).map((x) => `${f}:${x}`));
    }
};
scan(WEB, /\.(tsx?|css)$/);
scan(ANDROID, /\.kt$/);
if (errs.length) {
  console.error(`流光着色核对失败 (${errs.length} 处, 见 docs/design/ui-spec/patterns/glow.md):\n- ${errs.join("\n- ")}`);
  process.exit(1);
}
console.log("流光着色核对通过: 混合着色与扫光只在 KitGlow, 没有存量例外");
