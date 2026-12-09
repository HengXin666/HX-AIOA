import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

// 就地编辑守卫 (#535, docs/design/ui-spec/patterns/inline-edit.md): 改名一律 KitInlineEdit, 新建取名一律 KitNameDialog (安卓 TextDialog);
// 页面里不再自写名字对话框 / 改名输入框, 也不再弹 "改名" / "重命名" 对话框。pnpm run check:kit 跑它; --self-test 先自测规则。
const ROOTS = ["client/web/src/ui", "client/android/app/src/main/java"];
const SKIP = [/\/kit\//, /\.check\.tsx?$/, /\.harness\.tsx$/, /dev-harness/, /\/ui\/dev\//];
const RULES: [RegExp, string][] = [
  [/\bfun\s+((Name|Rename|Text|Input)Dialog|TextAsk)\s*\(|\bfunction\s+((Name|Rename|Text|Input)Dialog|TextAsk)\b|\b(fun|function)\s+Rename\w*\b/, "自写的名字对话框 / 改名框, 改用 KitInlineEdit (改名) 或 KitNameDialog (新建)"],
  [/(Dialog|TextAsk|title\s*=\s*\{\s*Text)\b[^\n]*"[^"\n]*(改名|重命名)[^"\n]*"|->\s*"(改名|重命名)"/, "弹对话框改名, 改成在名字上就地改 (KitInlineEdit)"],
];
// 还没迁的旧写法, 迁走一处删一行 (迁移中 #535)
const LEGACY: Record<string, number> = {
  "client/android/app/src/main/java/com/hengxin/aioa/ui/hxoa/HxoaWorkspace.kt": 1, // 迁移中 #535: InputDialog (网盘与 home 库新建)
  "client/android/app/src/main/java/com/hengxin/aioa/ui/drive/DriveDialogs.kt": 1, // 迁移中 #535: 网盘改名
  "client/android/app/src/main/java/com/hengxin/aioa/ui/term/TermFiles.kt": 1, // 迁移中 #535: 终端文件改名
  "client/android/app/src/main/java/com/hengxin/aioa/ui/cloudagent/CaBoardSheets.kt": 2, // 迁移中 #535: 云 Agent 账号 / 分组改名
  "client/android/app/src/main/java/com/hengxin/aioa/ui/cloudagent/CloudAgentParts.kt": 1, // 迁移中 #535: TextAsk
  "client/android/app/src/main/java/com/hengxin/aioa/ui/cloudagent/CloudAgentManage.kt": 1, // 迁移中 #535: 网关改名
};

export function hits(text: string): string[] {
  const out: string[] = [];
  text.split("\n").forEach((line, i) => {
    if (/^\s*(\/\/|\*)/.test(line)) return;
    for (const [re, why] of RULES) if (re.test(line)) out.push(`${i + 1}: ${why}`);
  });
  return out;
}

function walk(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(tsx?|kt)$/.test(f) && !SKIP.some((re) => re.test(p))) out.push(p);
  }
  return out;
}

if (process.argv.includes("--self-test")) {
  const bad = ['function NameDialog({ title }) {', 'private fun RenameDialog(title: String) {', '<TextDialog title="账号改名" />', 'TextAsk("分组改名", s.g.name)', 'InputDialog("改名", d.n.name, "不能含 /")', 'title = { Text("改名", c.text, 18) },', 'is Ask.Rename -> "改名"'];
  const good = ['<KitInlineEdit label="名称" />', 'KitNameDialog(true, "新建群", {})', '// 改名对话框以前在这里', 'toast.error(`改名失败: ${e.message}`)'];
  for (const b of bad) if (!hits(b).length) throw new Error(`自测: 该报的没报: ${b}`);
  for (const g of good) if (hits(g).length) throw new Error(`自测: 不该报的报了: ${g}`);
}

const errs: string[] = [];
for (const root of ROOTS)
  for (const f of walk(root)) {
    const h = hits(readFileSync(f, "utf8"));
    if (h.length > (LEGACY[f] ?? 0)) errs.push(...h.map((x) => `${f}:${x}`));
  }
if (errs.length) {
  console.error(`就地编辑核对失败 (${errs.length} 处, 见 docs/design/ui-spec/patterns/inline-edit.md):\n- ${errs.join("\n- ")}`);
  process.exit(1);
}
console.log(`就地编辑核对通过: 改名走 KitInlineEdit, 新建走 KitNameDialog; 迁移中 ${Object.values(LEGACY).reduce((a, b) => a + b, 0)} 处`);
