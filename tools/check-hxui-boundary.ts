import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, join } from "node:path";

// HX-UI-KT 仓内划界 (#1107): 通用层 :hxui 不许依赖 AIOA 业务件 :ui。
// 1. :hxui 的构建文件不依赖 :ui (依赖方向由 Gradle 保证: 通用层引用业务件直接编译不过)。
// 2. :hxui 的文件名不用业务前缀 (Chat, Workspace, Plugin, Agent, Home, Bus, Space, Feed, Todo)。
// 3. :hxui 的包是 com.hengxin.hxui (子包也行), 不 import com.hengxin.aioa.* (业务件, 业务资源与 AIOA 主题都在那边, 主题经 HxTheme 的 overrides 注入)。
// pnpm run check:kit 跑它, --self-test 先自测规则。
const HXUI = "client/android/hxui/src/commonMain/kotlin";
const BIZ_FILE = /^(Chat|Workspace|PluginView|Agent|Home|Bus|Space|Feed|Todo|Aioa)/;

function walk(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (f.endsWith(".kt")) out.push(p);
  }
  return out;
}

/** 去掉注释与字符串, 只留代码。 */
export function code(text: string): string {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/\/\/.*$/gm, " ")
    .replace(/"""[\s\S]*?"""/g, '""')
    .replace(/"(?:\\.|[^"\\\n])*"/g, '""');
}

export function violations(files: { path: string; text: string }[]): string[] {
  const out: string[] = [];
  for (const { path, text } of files) {
    const name = basename(path);
    if (BIZ_FILE.test(name)) out.push(`${path}: 文件名是业务前缀, 通用层换个通用的名字`);
    const c = code(text);
    const pkg = /^package\s+([\w.]+)/m.exec(c)?.[1] ?? "";
    if (pkg !== "com.hengxin.hxui" && !pkg.startsWith("com.hengxin.hxui.")) out.push(`${path}: 包名 ${pkg || "(无)"}, 通用层是 com.hengxin.hxui`);
    for (const m of c.matchAll(/^import\s+com\.hengxin\.aioa\.([\w.*]+)/gm)) out.push(`${path}: import com.hengxin.aioa.${m[1]} (通用层只依赖自己)`);
  }
  return out;
}

if (process.argv.includes("--self-test")) {
  const bad = [
    { path: "x/ChatBits.kt", text: "package com.hengxin.hxui\nfun B() {}" },
    { path: "x/Thing.kt", text: "package com.hengxin.hxui\nimport com.hengxin.aioa.proto.Lane\nfun C() {}" },
    { path: "x/Res.kt", text: "package com.hengxin.hxui\nimport com.hengxin.aioa.kit.res.Res\nfun D() {}" },
    { path: "x/Skin.kt", text: "package com.hengxin.hxui\nimport com.hengxin.aioa.kit.AioaSkin\nfun F() {}" },
    { path: "x/Old.kt", text: "package com.hengxin.aioa.kit\nfun G() {}" },
  ];
  const ok = [
    { path: "x/Badge.kt", text: "package com.hengxin.hxui\n// ConvRow 在业务件里\nfun A() { Text(\"ChatMsg\") }" },
    { path: "x/Fold.kt", text: "package com.hengxin.hxui\nimport com.hengxin.hxui.res.Res\nfun E() {}" },
  ];
  const fail = [
    ...bad.filter((f) => violations([f]).length === 0).map((f) => `漏报: ${f.path}`),
    ...ok.filter((f) => violations([f]).length > 0).map((f) => `误报: ${f.path} ${violations([f]).join("; ")}`),
  ];
  if (fail.length) { console.error(fail.join("\n")); process.exit(1); }
  console.log(`HX-UI-KT 划界守卫自测通过: ${bad.length} 条反例都抓到, ${ok.length} 条正例不误报`);
}
const files = walk(HXUI).map((path) => ({ path, text: readFileSync(path, "utf8") }));
const errs = violations(files);
const gradle = "client/android/hxui/build.gradle.kts";
if (existsSync(gradle) && /project\(":(ui|app)"\)/.test(code(readFileSync(gradle, "utf8")))) errs.push(`${gradle}: 通用层不能依赖 :ui / :app`);
if (errs.length) {
  console.error(errs.join("\n"));
  console.error(`HX-UI-KT 划界: ${errs.length} 处 (#1107, client/android/AGENTS.md 模块一节)`);
  process.exit(1);
}
console.log(`HX-UI-KT 划界通过: :hxui ${files.length} 个文件不依赖 :ui`);
