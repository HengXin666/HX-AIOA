import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

// 选图唯一入口 (#535, 规范 docs/design/ui-spec/patterns/image.md): 选图, 裁剪, 压缩只在 Kit 选图件里, 别处一律调它。
// 由 pnpm run check:kit 调用; --self-test 用埋好的正反例自测守卫本身。
const WEB_SCOPE = "client/web/src";
const ANDROID_SCOPE = "client/android/app/src";
// 唯一允许直接调系统选图与裁剪的文件
export const PICKER_FILES = ["client/web/src/ui/kit/image-picker.tsx", "client/android/app/src/main/java/com/hengxin/aioa/ui/ImagePickerHost.kt"];
// 迁移中 #535: 第 2 期把这些迁到 KitImagePicker / KitAvatarEdit 后删掉对应行; 只许删行或调小, 处数变少要同步调小, 新文件不收
export const LEGACY: Record<string, number> = {
  "client/web/src/ui/me/Account.tsx": 1,
  "client/web/src/ui/shell/IconPicker.tsx": 1,
  "client/web/src/ui/chat/AvatarEdit.tsx": 2,
  "client/web/src/ui/chat/info/avatar.tsx": 2,
  "client/web/src/ui/chat/Attach.tsx": 1,
  "client/android/app/src/main/java/com/hengxin/aioa/ui/chat/AvatarCropper.kt": 1,
  "client/android/app/src/main/java/com/hengxin/aioa/ui/chat/GroupRoomPage.kt": 2,
  "client/android/app/src/main/java/com/hengxin/aioa/ui/settings/Wallpapers.kt": 1,
  "client/android/app/src/main/java/com/hengxin/aioa/ui/SpaceIconSheet.kt": 1,
  "client/android/app/src/main/java/com/hengxin/aioa/ui/bus/WorkspaceIcon.kt": 1,
};

type Rule = [RegExp, string];
const WEB_RULES: Rule[] = [
  [/<input\b[^>]*?\btype="file"[^>]*?\baccept=\{?"image|<input\b[^>]*?\baccept=\{?"image[^>]*?\btype="file"/g, '<input type="file" accept="image..."> 自己选图'],
  [/<Dropzone\b[^>]*?\baccept=/g, "带 accept 的 Dropzone 自己选图"],
  [/from\s+"@hx\/ui\/ui\/image-cropper"/g, "自己挂裁剪"],
  [/\breadAsDataURL\(/g, "FileReader 读图自己做头像流程"],
];
const KT_RULES: Rule[] = [
  [/\b(GetContent|GetMultipleContents|PickVisualMedia|PickMultipleVisualMedia)\(\)/g, "系统选图 contract"],
  [/\.launch\([^)\n]*(MIMES\b|"image\/)/g, "按图片类型打开文档选择器"],
];
const FIX = "改用 KitImagePicker (选图 → 裁剪 → 压缩) 或 KitAvatarEdit, 见 docs/design/ui-spec/patterns/image.md";

const stripComments = (t: string) => t.replace(/^\s*(\/\/|\*).*$/gm, "");
export function countHits(text: string, kt: boolean): { n: number; why: string[] } {
  const body = stripComments(text);
  const why: string[] = [];
  let n = 0;
  for (const [re, w] of kt ? KT_RULES : WEB_RULES) {
    const m = body.match(re)?.length ?? 0;
    if (m) (n += m), why.push(w);
  }
  return { n, why };
}

function walk(dir: string, ext: RegExp, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) {
      if (f !== "build" && f !== "node_modules") walk(p, ext, out);
    } else if (ext.test(f)) out.push(p);
  }
  return out;
}

export function check(files: [string, string][], legacy = LEGACY): string[] {
  const errs: string[] = [];
  const seen = new Set<string>();
  for (const [f, text] of files) {
    if (PICKER_FILES.includes(f)) continue;
    const { n, why } = countHits(text, f.endsWith(".kt"));
    if (!n) continue;
    seen.add(f);
    const cap = legacy[f] ?? 0;
    if (n > cap) errs.push(`${f}: 选图 / 裁剪 ${n} 处 (${why.join(", ")}), 存量 ${cap}; ${FIX}`);
    else if (n < cap) errs.push(`${f}: 选图 / 裁剪只剩 ${n} 处, 把 tools/check-pickers.ts LEGACY 里这行调成 ${n}`);
  }
  for (const f of Object.keys(legacy)) if (!seen.has(f)) errs.push(`${f}: 已经不再自己选图, 删掉 tools/check-pickers.ts LEGACY 里这一行`);
  return errs;
}

function selfTest(): void {
  const legacy = { "client/web/src/ui/old.tsx": 1 };
  const cases: [string, [string, string][], number][] = [
    ["新文件自己选图被拦", [["client/web/src/ui/a.tsx", '<input type="file" accept="image/*" hidden />'], ["client/web/src/ui/old.tsx", '<input hidden type="file" accept="image/png" />']], 1],
    ["跨行 Dropzone accept 被拦", [["client/web/src/ui/b.tsx", "<Dropzone ref={p}\n accept={IMAGES} />"], ["client/web/src/ui/old.tsx", '<input type="file" accept="image/*" />']], 1],
    ["安卓 PickVisualMedia 被拦", [["client/android/app/src/x/A.kt", "rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) {}"], ["client/web/src/ui/old.tsx", '<input type="file" accept="image/*" />']], 1],
    ["安卓按 MIMES 开文档被拦", [["client/android/app/src/x/B.kt", "upload.launch(SpaceIconImport.MIMES)"], ["client/web/src/ui/old.tsx", '<input type="file" accept="image/*" />']], 1],
    ["普通文件上传不拦", [["client/web/src/ui/c.tsx", '<input type="file" multiple hidden />'], ["client/android/app/src/x/C.kt", 'pick.launch(arrayOf("*/*"))'], ["client/web/src/ui/old.tsx", '<input type="file" accept="image/*" />']], 0],
    ["Kit 选图件本身不拦", [[PICKER_FILES[0]!, '<input type="file" accept="image/*" />'], [PICKER_FILES[1]!, "PickVisualMedia()"], ["client/web/src/ui/old.tsx", '<input type="file" accept="image/*" />']], 0],
    ["存量迁完要删行", [["client/web/src/ui/old.tsx", "<KitAvatarEdit />"]], 1],
    ["注释不算", [["client/web/src/ui/d.tsx", '// 以前用 <input type="file" accept="image/*">'], ["client/web/src/ui/old.tsx", '<input type="file" accept="image/*" />']], 0],
  ];
  const bad = cases.filter(([, files, want]) => check(files, legacy).length !== want).map(([name]) => name);
  if (bad.length) {
    console.error(`选图守卫自测失败: ${bad.join(", ")}`);
    process.exit(1);
  }
  console.log(`选图守卫自测通过: ${cases.length} 例`);
}

if (process.argv.includes("--self-test")) selfTest();
else {
  const files = [...walk(WEB_SCOPE, /\.tsx?$/), ...walk(ANDROID_SCOPE, /\.kt$/)].map((f) => [f, readFileSync(f, "utf8")] as [string, string]);
  const errs = check(files);
  if (errs.length) {
    console.error(`选图核对失败 (${errs.length} 处):\n- ${errs.join("\n- ")}`);
    process.exit(1);
  }
  console.log(`选图核对通过: 只有 Kit 选图件直接选图, 存量 ${Object.keys(LEGACY).length} 个文件迁移中 (#535)`);
}
