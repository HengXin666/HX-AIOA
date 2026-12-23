import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

// 三态守卫 (#537, docs/design/ui-spec/patterns/states.md): 空 / 加载 / 出错只经 Kit 的 KitQuiet / KitLoading / KitError,
// 页面里不再写一行 "加载中" 文字, 不直接拼 HX-UI Empty / Skeleton, 安卓不再用已删的 Skeleton / BusEmpty。pnpm run check:kit 里跑。
const WEB = "client/web/src/ui";
const WEB_SKIP = [/\/kit\//, /\/ui\/dev\//, /dev-harness/, /dev-mock/, /\.harness\.tsx$/, /\.check\.tsx?$/];
const ANDROID = ["client/android/app/src/main/java", "client/android/hxui/src/commonMain", "client/android/ui/src/commonMain", "client/android/gallery/src"];
const LOADING_TEXT = /加载中|读取中|TXT_LOADING/;
type Rule = { re: RegExp; why: string; web: boolean };
const RULES: Rule[] = [
  { re: LOADING_TEXT, why: "一行 加载中 文字, 改用 KitLoading (骨架, 不留白)", web: true },
  { re: /from "@hx\/ui\/ui\/(empty|skeleton)"/, why: "直接拼 HX-UI Empty / Skeleton, 改用 KitQuiet / KitLoading / KitError", web: true },
  { re: /"[^"\n]*(加载中|读取中)[^"\n]*"/, why: "一行 加载中 文字, 改用 KitLoading (骨架, 不留白)", web: false },
  { re: /\b(Skeleton|BusEmpty)\(/, why: "已删的 Skeleton / BusEmpty, 改用 KitLoading / KitQuiet", web: false },
];

// 迁移中 #535: 还没迁的旧写法, 迁一个删一行, 只减不增 (已清空, 新文件不收)
const ALLOW = new Set<string>([]);

const comment = (line: string) => /^\s*(\/\/|\*|\/\*\*|\{\/\*)/.test(line);

export function hits(text: string, web: boolean): string[] {
  const out: string[] = [];
  text.split("\n").forEach((line, i) => {
    if (comment(line)) return;
    for (const r of RULES) if (r.web === web && r.re.test(line)) out.push(`${i + 1}: ${r.why}`);
  });
  return out;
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

// 自测: 反例都要抓到, 正例 (Kit 件, 注释) 不误报
const BAD: [string, boolean][] = [
  ['<p className="text-xs">加载中</p>', true],
  ["<p>{TXT_LOADING}</p>", true],
  ['import { Skeleton } from "@hx/ui/ui/skeleton";', true],
  ['Text("加载中...", c.textSecondary, 13)', false],
  ["Skeleton()", false],
  ['BusEmpty("0", "都处理了")', false],
];
const GOOD: [string, boolean][] = [
  ["<KitLoading />", true],
  ["// 不闪 加载中", true],
  ["KitLoading(rows = 1)", false],
  ['/** 决定显示 "加载中" 还是空 */', false],
];
const self = [...BAD.filter(([t, w]) => !hits(t, w).length).map(([t]) => `漏报: ${t}`), ...GOOD.filter(([t, w]) => hits(t, w).length).map(([t]) => `误报: ${t}`)];

const errs: string[] = [...self];
const files = [...walk(WEB, /\.tsx?$/, WEB_SKIP).map((f) => [f, true] as const), ...ANDROID.flatMap((d) => walk(d, /\.kt$/, [/\/build\//]).map((f) => [f, false] as const))];
const stale: string[] = [];
for (const [f, web] of files) {
  const h = hits(readFileSync(f, "utf8"), web);
  if (ALLOW.has(f)) {
    if (!h.length) stale.push(f);
    continue;
  }
  for (const x of h) errs.push(`${f}:${x}`);
}
for (const f of stale) errs.push(`${f} 已迁完, 从 tools/check-states.ts 的 ALLOW 删掉这一行`);
if (errs.length) {
  console.error(`三态核对失败 (${errs.length} 处, 见 docs/design/ui-spec/patterns/states.md):\n- ${errs.join("\n- ")}`);
  process.exit(1);
}
console.log(`三态核对通过: 自测 ${BAD.length + GOOD.length} 条, 迁移中 ${ALLOW.size} 个文件 (只减不增)`);
