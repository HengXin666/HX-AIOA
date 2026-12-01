import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CLIENT_CAPS, CLIENT_KINDS, KIT_NAMES, NATIVE_FROZEN, UI_ICONS } from "@hx-aioa/protocol";

// AIOA Kit 两端核对 (#214): 目录里每个件两端都有, 插件图标两端都内置, 手写插件界面不新增, 页面里的原生控件只减不增 (棘轮)。
// npm run check:kit; --update-debt 在原生控件减少后刷新 design/ui-debt.json (只能变少)。
const WEB_KIT = "client/web/src/ui/kit/index.ts";
const ANDROID_KIT = "client/android/ui/src/commonMain/kotlin/com/hengxin/aioa/kit";
const ANDROID_ICONS = `${ANDROID_KIT}/LucideIcons.kt`;
const WEB_SRC = "client/web/src/ui";
const DEBT = "design/ui-debt.json";
// 原生控件与写死颜色: kit 目录本身与终端 (xterm 自绘) 不算
const RAW = /<(button|input|select|textarea)\b|#[0-9a-fA-F]{6}\b|\brgb\(|\b(bg|text|border)-(zinc|slate|neutral|gray|stone)-\d/g;
const SKIP = [/\/kit\//, /\/term\//, /dev-harness/, /\.check\.tsx?$/];

const errs: string[] = [];
const read = (p: string) => readFileSync(p, "utf8");

const web = read(WEB_KIT);
for (const n of KIT_NAMES) if (!new RegExp(`\\b${n}\\b`).test(web)) errs.push(`Web ${WEB_KIT} 没有导出 ${n}`);

if (existsSync(ANDROID_KIT)) {
  const kt = readdirSync(ANDROID_KIT).filter((f) => f.endsWith(".kt")).map((f) => read(join(ANDROID_KIT, f))).join("\n");
  for (const n of KIT_NAMES) if (!new RegExp(`fun ${n}\\(`).test(kt)) errs.push(`安卓 kit 包里没有 @Composable fun ${n}(...)`);
  const icons = read(ANDROID_ICONS);
  for (const i of UI_ICONS) if (!icons.includes(`"${i}" to`)) errs.push(`安卓 LucideIcons.kt 缺图标 ${i} (tools/gen_icons.py 加上再生成)`);
}

for (const k of CLIENT_KINDS) for (const id of Object.keys(CLIENT_CAPS[k].native)) if (!NATIVE_FROZEN[k].includes(id)) errs.push(`能力表 ${k}.native 新增了手写插件界面 ${id}: 插件界面走 views + 插槽 (#214)`);

function walk(dir: string, out: string[] = []): string[] {
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.tsx?$/.test(f) && !SKIP.some((re) => re.test(p))) out.push(p);
  }
  return out;
}
const now: Record<string, number> = {};
for (const f of walk(WEB_SRC)) {
  const n = (read(f).match(RAW) ?? []).length;
  if (n) now[f] = n;
}
const debt = existsSync(DEBT) ? (JSON.parse(read(DEBT)) as Record<string, number>) : {};
for (const [f, n] of Object.entries(now)) if (n > (debt[f] ?? 0)) errs.push(`${f}: 原生控件或写死颜色 ${n} 处, 超过存量 ${debt[f] ?? 0}; 用 HX-UI 与 AIOA Kit`);
if (process.argv.includes("--update-debt")) {
  const next = Object.fromEntries(Object.entries(now).filter(([f, n]) => n <= (debt[f] ?? n)).sort(([a], [b]) => a.localeCompare(b)));
  writeFileSync(DEBT, `${JSON.stringify(next, null, 2)}\n`);
}

if (errs.length) {
  console.error(`AIOA Kit 核对失败 (${errs.length} 处):\n- ${errs.join("\n- ")}`);
  process.exit(1);
}
const total = Object.values(now).reduce((a, b) => a + b, 0);
console.log(`AIOA Kit 核对通过: ${KIT_NAMES.length} 个件两端齐全, ${UI_ICONS.length} 个图标, Web 存量原生控件 ${total} 处 (只减不增)`);
