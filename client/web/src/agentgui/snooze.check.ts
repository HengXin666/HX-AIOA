// 暂停 / 自动归档自测: node --import tsx client/web/src/agentgui/snooze.check.ts (不进应用包)
import { DAY, hiddenWhy, snoozeChoices, untilText } from "./snooze";

let n = 0;
function ok(cond: unknown, what: string): void {
  n++;
  if (!cond) throw new Error(`失败: ${what}`);
}
const noon = new Date(2026, 11, 2, 12, 0).getTime(); // 周三中午
const c = Object.fromEntries(snoozeChoices(noon).map((x) => [x.id, x]));
ok(c["1h"]!.until === noon + 3_600_000, "1 小时");
ok(new Date(c.tonight!.until).getHours() === 20 && c.tonight!.label === "今晚 8 点", "今晚 8 点");
const late = new Date(2026, 11, 2, 21, 0).getTime();
ok(snoozeChoices(late).find((x) => x.id === "tonight")!.label === "明晚 8 点", "过了 8 点给明晚");
ok(new Date(c.week!.until).getDay() === 1 && c.week!.until > noon, "下周一");
ok(new Date(c.tomorrow!.until).getDate() === 3 && new Date(c.tomorrow!.until).getHours() === 9, "明早 9 点");
const base = { settled: false, pinned: false, updated: noon, state: "idle" };
ok(hiddenWhy(base, noon) === "", "普通会话显示");
ok(hiddenWhy({ ...base, settled: true }, noon) === "settled", "手动归档");
ok(hiddenWhy({ ...base, snoozedUntil: noon + 1 }, noon) === "snoozed" && hiddenWhy({ ...base, snoozedUntil: noon - 1 }, noon) === "", "暂停到点就回来");
ok(hiddenWhy({ ...base, autoDays: 3, updated: noon - 4 * DAY }, noon) === "auto", "超过天数自动归档");
ok(hiddenWhy({ ...base, autoDays: 3, updated: noon - 4 * DAY, pinned: true }, noon) === "" && hiddenWhy({ ...base, autoDays: 3, updated: noon - 4 * DAY, state: "running" }, noon) === "", "置顶与在跑的不自动归档");
ok(untilText(noon + 3_600_000, noon) === "今天 13:00" && untilText(c.tomorrow!.until, noon) === "明天 09:00", "到点文字");
console.log(`暂停自测 ${n} 项通过`);
