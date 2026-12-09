import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

// 确认与危险操作只有一个件 (#535, docs/design/ui-spec/patterns/confirm.md): 两端都用 KitConfirm, 不许第二套。
// 由 pnpm run check:kit 调用; --self-test 先用埋好的反例自测守卫本身。
const WEB_SCOPE = "client/web/src";
const KT_SCOPES = ["client/android/app/src", "client/android/ui/src", "client/android/gallery/src"];
const WEB_KIT = "client/web/src/ui/kit/confirm.tsx";
// 还没迁的自拼确认框, 只减不增
const ALLOW = [
  "client/web/src/ui/agent/gui/Rewind.tsx", // 迁移中 #535: 还原前要先列出会改的文件, 待 KitConfirm 支持异步说明
];

type Rule = [RegExp, string];
const WEB_RULES: Rule[] = [
  [/from\s+"@hx\/ui\/ui\/confirm-dialog"/, "直接用 HX-UI ConfirmDialog, 改用 src/ui/kit 的 KitConfirm"],
  [/(^|[^\w.])(window\.)?confirm\(\s*[`"']/, "浏览器 confirm(), 改用 KitConfirm"],
  [/<DialogFooter>(?:(?!<\/DialogFooter>)[\s\S])*variant="destructive"/, "Dialog 自拼危险确认, 改用 KitConfirm (danger)"],
];
const KT_RULES: Rule[] = [
  [/\bConfirmDialog\(/, "ConfirmDialog 已改名 KitConfirm"],
  [/\bAlertDialog\((?:(?!\n\s*\)\n)[\s\S])*confirmButton\s*=\s*\{(?:(?!dismissButton|\n\s*\)\n)[\s\S])*(danger|colorScheme\.error)/, "AlertDialog 自拼危险确认 (红色确认键), 改用 KitConfirm(danger = true)"],
];

function hits(src: string, rules: Rule[]): string[] {
  return rules.filter(([re]) => re.test(src)).map(([, why]) => why);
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

function selfTest() {
  const bad: [string, Rule[]][] = [
    ['import { ConfirmDialog } from "@hx/ui/ui/confirm-dialog";', WEB_RULES],
    ['onClick={() => confirm("删除?") && del()}', WEB_RULES],
    ['<DialogFooter>\n<Button variant="ghost">取消</Button>\n<Button variant="destructive">删除</Button>\n</DialogFooter>', WEB_RULES],
    ['ConfirmDialog(open, "删除?", {}, {})', KT_RULES],
    ['AlertDialog(\n    onDismissRequest = close,\n    confirmButton = { TextButton(run) { Text("删除", color = c.danger) } },\n)\n', KT_RULES],
  ];
  const good: [string, Rule[]][] = [
    ['<KitConfirm title="删除?" action="删除" danger onConfirm={run} />', WEB_RULES],
    ['<DialogFooter>\n<Button>保存</Button>\n</DialogFooter>\n<Badge variant="destructive" />', WEB_RULES],
    ['AlertDialog(\n    onDismissRequest = close,\n    text = { Text(err, color = c.danger) },\n    confirmButton = { TextButton(save) { Text("保存") } },\n)\n', KT_RULES],
  ];
  const fails = [...bad.filter(([s, r]) => !hits(s, r).length).map(([s]) => `没抓到: ${s}`), ...good.filter(([s, r]) => hits(s, r).length).map(([s]) => `误报: ${s}`)];
  if (fails.length) {
    console.error(`确认框守卫自测失败:\n- ${fails.join("\n- ")}`);
    process.exit(1);
  }
}

selfTest();
const errs: string[] = [];
const scan = (files: string[], rules: Rule[]) => {
  for (const f of files) if (f !== WEB_KIT && !ALLOW.includes(f)) for (const why of hits(readFileSync(f, "utf8"), rules)) errs.push(`${f}: ${why}`);
};
scan(walk(WEB_SCOPE, /\.tsx?$/), WEB_RULES);
for (const d of KT_SCOPES) scan(walk(d, /\.kt$/), KT_RULES);
for (const f of ALLOW) if (!existsSync(f)) errs.push(`${f} 已不存在, 从 tools/check-confirm.ts 的 ALLOW 删掉`);
if (errs.length) {
  console.error(`确认框核对失败 (${errs.length} 处, 见 docs/design/ui-spec/patterns/confirm.md):\n- ${errs.join("\n- ")}`);
  process.exit(1);
}
console.log(`确认框核对通过: 两端只用 KitConfirm, 迁移中 ${ALLOW.length} 处`);
