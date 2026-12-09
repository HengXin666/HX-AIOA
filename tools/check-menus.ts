import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

// 长按与右键菜单唯一件 (#535, 规范 docs/design/ui-spec/patterns/context-menu.md): 菜单只经 KitMenu 画, 页面不自己挂 ContextMenu / 指针锚点 / GlassMenu。
// 由 pnpm run check:kit 调用; --self-test 用埋好的正反例自测守卫本身。
const WEB_SCOPE = "client/web/src";
const ANDROID_SCOPE = "client/android/app/src";
// 唯一允许直接画菜单的文件
export const MENU_FILES = ["client/web/src/ui/kit/KitMenu.tsx"];
// 迁移中 #535: 迁到 KitMenu 后删掉对应行; 只许删行或调小, 处数变少要同步调小, 新文件不收
export const LEGACY: Record<string, number> = {
  // 消息头像右键: 头像手势归图片模式 (image.md, KitAvatarEdit), 那边落地时一起迁
  "client/web/src/ui/chat/SenderCard.tsx": 1,
  "client/android/app/src/main/java/com/hengxin/aioa/browser/BrowserScreen.kt": 1,
  "client/android/app/src/main/java/com/hengxin/aioa/browser/BrowserSitesScreen.kt": 1,
  "client/android/app/src/main/java/com/hengxin/aioa/ui/ChatGroupList.kt": 1,
  "client/android/app/src/main/java/com/hengxin/aioa/ui/bus/TrayViews.kt": 1,
  "client/android/app/src/main/java/com/hengxin/aioa/ui/groupinfo/GiParts.kt": 1,
  "client/android/app/src/main/java/com/hengxin/aioa/ui/settings/MarketSourcesPage.kt": 1,
};

type Rule = [RegExp, string];
const WEB_RULES: Rule[] = [
  [/from\s+"@hx\/ui\/ui\/context-menu"/g, "直接挂 HX-UI ContextMenu"],
  [/pointer-events-none (absolute|fixed) size-(px|0)"\s+style=\{\{\s*left:/g, "DropdownMenu 挂在指针处的空锚点"],
];
// 右键打开的 DropdownMenu: 同一文件里既接 onContextMenu 又受控打开 DropdownMenu
const WEB_PAIR = [/onContextMenu=/, /<DropdownMenu\s+open=/] as const;
const KT_RULES: Rule[] = [[/\b(GlassMenu|DropMenu)\(/g, "页面里直接用 GlassMenu / DropMenu"]];
const FIX = "改用 KitMenu (Web useKitMenu / 安卓 KitMenu, KitMenuBox), 菜单项写成数据, 见 docs/design/ui-spec/patterns/context-menu.md";

const stripComments = (t: string) => t.replace(/^\s*(\/\/|\*).*$/gm, "");
export function countHits(text: string, kt: boolean): { n: number; why: string[] } {
  const body = stripComments(text);
  const why: string[] = [];
  let n = 0;
  for (const [re, w] of kt ? KT_RULES : WEB_RULES) {
    const m = body.match(re)?.length ?? 0;
    if (m) (n += m), why.push(w);
  }
  if (!kt && WEB_PAIR.every((re) => re.test(body))) (n += 1), why.push("右键打开 DropdownMenu");
  return { n, why };
}

function walk(dir: string, ext: RegExp, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) {
      if (f !== "build" && f !== "node_modules") walk(p, ext, out);
    } else if (ext.test(f) && !/\.(check|test)\.tsx?$|\.harness\.tsx$/.test(f)) out.push(p);
  }
  return out;
}

export function check(files: [string, string][], legacy = LEGACY): string[] {
  const errs: string[] = [];
  const seen = new Set<string>();
  for (const [f, text] of files) {
    if (MENU_FILES.includes(f)) continue;
    const { n, why } = countHits(text, f.endsWith(".kt"));
    if (!n) continue;
    seen.add(f);
    const cap = legacy[f] ?? 0;
    if (n > cap) errs.push(`${f}: 自己画菜单 ${n} 处 (${why.join(", ")}), 存量 ${cap}; ${FIX}`);
    else if (n < cap) errs.push(`${f}: 自己画菜单只剩 ${n} 处, 把 tools/check-menus.ts LEGACY 里这行调成 ${n}`);
  }
  for (const f of Object.keys(legacy)) if (!seen.has(f)) errs.push(`${f}: 已经不再自己画菜单, 删掉 tools/check-menus.ts LEGACY 里这一行`);
  return errs;
}

function selfTest(): void {
  const old: [string, string] = ["client/web/src/ui/old.tsx", 'import { ContextMenu } from "@hx/ui/ui/context-menu";'];
  const legacy = { [old[0]]: 1 };
  const cases: [string, [string, string][], number][] = [
    ["新文件挂 ContextMenu 被拦", [["client/web/src/ui/a.tsx", 'import { ContextMenuItem } from "@hx/ui/ui/context-menu";'], old], 1],
    ["指针锚点被拦", [["client/web/src/ui/b.tsx", '<span aria-hidden className="pointer-events-none absolute size-px" style={{ left: at?.x ?? 0 }} />'], old], 1],
    ["右键打开 DropdownMenu 被拦", [["client/web/src/ui/c.tsx", "<div onContextMenu={on}>\n<DropdownMenu open={menu}>"], old], 1],
    ["安卓 GlassMenu 被拦", [["client/android/app/src/x/A.kt", "GlassMenu(open, { open = false }) {}"], old], 1],
    ["KitMenu 本身不拦", [[MENU_FILES[0]!, 'import { ContextMenu } from "@hx/ui/ui/context-menu";'], old], 0],
    ["用 useKitMenu 不拦", [["client/web/src/ui/d.tsx", "<a onContextMenu={menu.open(items)} />\n<DropdownMenu>"], ["client/android/app/src/x/B.kt", "KitMenuBox({ items }) { open -> }"], old], 0],
    ["存量迁完要删行", [["client/web/src/ui/old.tsx", "useKitMenu()"]], 1],
    ["注释不算", [["client/android/app/src/x/C.kt", "// 以前用 GlassMenu(open) 画"], old], 0],
  ];
  const bad = cases.filter(([, files, want]) => check(files, legacy).length !== want).map(([name]) => name);
  if (bad.length) {
    console.error(`菜单守卫自测失败: ${bad.join(", ")}`);
    process.exit(1);
  }
  console.log(`菜单守卫自测通过: ${cases.length} 例`);
}

if (process.argv.includes("--self-test")) selfTest();
else {
  const files = [...walk(WEB_SCOPE, /\.tsx?$/), ...walk(ANDROID_SCOPE, /\.kt$/)].map((f) => [f, readFileSync(f, "utf8")] as [string, string]);
  const errs = check(files);
  if (errs.length) {
    console.error(`菜单核对失败 (${errs.length} 处):\n- ${errs.join("\n- ")}`);
    process.exit(1);
  }
  console.log(`菜单核对通过: 只有 KitMenu 直接画菜单, 存量 ${Object.keys(LEGACY).length} 个文件迁移中 (#535)`);
}
