// 插件界面纯逻辑自测: node --import tsx client/web/src/core/pview.check.ts (不进应用包)
import { formInit, formOut, span, timeText, treeOpen } from "./pview-fmt";

let n = 0;
function ok(cond: unknown, what: string): void {
  n++;
  if (!cond) throw new Error(`失败: ${what}`);
}
const NOW = new Date(2026, 10, 30, 23, 5, 9).getTime();

ok(span(59_000) === "59 秒" && span(185_000) === "3 分 5 秒" && span(2 * 3600_000 + 600_000) === "2 小时 10 分", "时长到秒");
ok(span(-5) === "0 秒" && span(3 * 86_400_000 + 4 * 3600_000) === "3 天 4 小时", "负数与按天");
ok(timeText({ at: NOW - 65_000, fmt: "ago" }, NOW) === "1 分 5 秒前", "多久前");
ok(timeText({ at: NOW + 120_000, fmt: "in" }, NOW) === "2 分 0 秒后" && timeText({ at: NOW - 1, fmt: "in" }, NOW) === "随时", "多久后");
ok(timeText({ at: NOW, fmt: "clock" }, NOW) === "23:05:09" && timeText({ at: NOW, fmt: "date" }, NOW) === "11-30", "时钟与日期");
ok(timeText({ at: NOW, fmt: "datetime" }, NOW) === "11-30 23:05", "日期时间");

const fields = [
  { name: "phone", label: "手机号", type: "phone" as const },
  { name: "every", label: "间隔", type: "select" as const, options: [{ value: "3", label: "3 小时" }] },
  { name: "on", label: "启用", type: "switch" as const },
  { name: "max", label: "最高价", type: "number" as const, value: 100 },
];
const init = formInit(fields);
ok(init.phone === "" && init.every === "3" && init.on === false && init.max === 100, "表单初值");
const out = formOut(fields, { ...init, phone: " 138 ", max: "" });
ok(out.phone === "138" && !("max" in out) && out.on === false, "提交值: 去空白, 空数字不带");
ok(formOut(fields, { ...init, max: "12.5" }).max === 12.5, "数字转数");
const tree = [{ id: "gpu", title: "显卡", children: [{ id: "rtx50", title: "RTX 50", children: [{ id: "5090", title: "5090", open: true }] }] }, { id: "ssd", title: "固态", open: false }];
ok([...treeOpen(tree)].join() === "gpu,5090", "树: 第一层默认展开, open 优先");
console.log(`pview.check: ${n} 项通过`);
