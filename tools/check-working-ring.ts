import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

// 工作中环守卫 (#581, presence.md R.spin 头像环): Agent 工作中的旋转渐变环只经组件库 KitWorkingRing (Web kit/working-ring.tsx + index.css 的 .aioa-working-ring)。
// 页面里写 conic-gradient (含写死十六进制的环), 在组件里拼 rotate(360deg) 的 keyframes, 都报错; CSS 里的 conic-gradient 只许在 .aioa-working-ring 一块。
// 本片只扫 Web, 安卓 CaAvatar 的 sweepGradient 下一片迁完再加。pnpm run check:kit 跑它, 先 --self-test。
const ROOT = "client/web/src";
const SKIP = [/\/ui\/kit\/working-ring\.tsx$/, /\.check\.tsx?$/];

type Kind = "ts" | "css";
/** 一段源码里违规的地方 (空数组即干净)。 */
export function ringHits(text: string, kind: Kind): string[] {
  const out: string[] = [];
  if (kind === "ts") {
    if (/conic-gradient/.test(text)) out.push("页面或别的件里写了 conic-gradient (旋转渐变环只经 KitWorkingRing)");
    if (/@keyframes[^{]*\{[^`]*rotate\(\s*360deg\s*\)/.test(text)) out.push("组件里拼了 rotate(360deg) 的 keyframes (旋转环只经 KitWorkingRing)");
    return out;
  }
  const outside = text.replace(/\.aioa-working-ring\s*\{[^}]*\}/g, "");
  if (/conic-gradient/.test(outside)) out.push("CSS 里 .aioa-working-ring 之外写了 conic-gradient");
  return out;
}

// [源码, 类型, 该不该报]
const CASES: [string, Kind, boolean][] = [
  ['<span className="ca-ring absolute -inset-[3px] rounded-full bg-[conic-gradient(from_0deg,#38bdf8,#a78bfa,#f472b6,#fbbf24,#38bdf8)]" />', "ts", true],
  ["const CSS = `@keyframes ca-spin{to{transform:rotate(360deg)}} .ca-ring{animation:ca-spin 2.6s linear infinite}`;", "ts", true],
  ["style={{ background: 'conic-gradient(var(--sem-info), var(--sem-chart-4))' }}", "ts", true],
  [".my-ring { background: conic-gradient(#38bdf8, #a78bfa); animation: spin 2s linear infinite; }", "css", true],
  ['<KitWorkingRing active={mood === "working"} size={size}><img /></KitWorkingRing>', "ts", false],
  [".aioa-working-ring { background: conic-gradient(from 0deg, var(--sem-info), var(--sem-chart-4)); }", "css", false],
  ["@keyframes spin { to { transform: rotate(360deg); } } .spinner { animation: spin 800ms linear infinite; }", "css", false],
];

function walk(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(tsx?|css)$/.test(f) && !SKIP.some((re) => re.test(p))) out.push(p);
  }
  return out;
}

if (process.argv.includes("--self-test")) {
  for (const [text, kind, bad] of CASES) if (Boolean(ringHits(text, kind).length) !== bad) throw new Error(`自测: ${bad ? "该报的没报" : "不该报的报了"}: ${text}`);
  console.log(`工作中环守卫自测通过: ${CASES.filter((c) => c[2]).length} 条反例都抓到, ${CASES.filter((c) => !c[2]).length} 条正例不误报`);
}

const errs: string[] = [];
for (const f of walk(ROOT)) for (const h of ringHits(readFileSync(f, "utf8"), f.endsWith(".css") ? "css" : "ts")) errs.push(`${f}: ${h}`);
if (errs.length) {
  console.error(errs.join("\n"));
  process.exit(1);
}
console.log("工作中环守卫通过: Web 的旋转渐变环只在 KitWorkingRing");
