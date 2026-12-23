import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, join } from "node:path";

// HX-UI-KT 仓内划界 (#1107): 通用层 :hxui 不许依赖 AIOA 业务件 :ui。
// 1. :hxui 的构建文件不依赖 :ui (依赖方向由 Gradle 保证: 通用层引用业务件直接编译不过)。
// 2. :hxui 的文件名不用业务前缀 (Chat, Workspace, Plugin, Agent, Home, Bus, Space, Feed, Todo)。
// 3. :hxui 不 import com.hengxin.aioa.* 里 kit 以外的包, 也不 import 业务件的资源类。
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
    for (const m of c.matchAll(/^import\s+com\.hengxin\.aioa\.([\w.]+)/gm)) {
      if (!m[1].startsWith("kit.") || m[1].startsWith("kit.res.")) out.push(`${path}: import com.hengxin.aioa.${m[1]} (通用层只依赖自己)`);
    }
  }
  return out;
}

if (process.argv.includes("--self-test")) {
  const bad = [
    { path: "x/ChatBits.kt", text: "fun B() {}" },
    { path: "x/Thing.kt", text: "import com.hengxin.aioa.proto.Lane\nfun C() {}" },
    { path: "x/Res.kt", text: "import com.hengxin.aioa.kit.res.Res\nfun D() {}" },
  ];
  const ok = [
    { path: "x/Badge.kt", text: "// ConvRow 在业务件里\nfun A() { Text(\"ChatMsg\") }" },
    { path: "x/Fold.kt", text: "import com.hengxin.aioa.kit.HxMotion\nfun E() {}" },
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
