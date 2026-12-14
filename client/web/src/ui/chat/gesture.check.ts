// 群聊 @ 光标, 左滑引用与右栏额度的纯逻辑自测 (#688 #689): node --import tsx client/web/src/ui/chat/gesture.check.ts (不进应用包)
import { SWIPE_QUOTE_AT, SWIPE_QUOTE_MAX, cloudQuotaLines, cloudQuotaReset, cloudQuotaShort } from "@hx-aioa/protocol";
import { isSwipe, swipeStep } from "../chat-view/swipe";
import { insertMention, pickMention } from "./quote-mention";

let n = 0;
function ok(cond: unknown, what: string): void {
  n++;
  if (!cond) throw new Error(`失败: ${what}`);
}
const eq = (a: unknown, b: unknown, what: string) => ok(JSON.stringify(a) === JSON.stringify(b), `${what}: ${JSON.stringify(a)} != ${JSON.stringify(b)}`);

// 选 @ 后光标在 "@名字 " 后面 (主人例子: @ABC, 光标在 C 后面)
eq(pickMention("@AB", 3, "ABC"), { text: "@ABC ", caret: 5 }, "打了 @AB 选 ABC");
eq(pickMention("@", 1, "ABC"), { text: "@ABC ", caret: 5 }, "点 @ 键后选 ABC");
eq(pickMention("你好 @A 在吗", 5, "ABC"), { text: "你好 @ABC 在吗", caret: 8 }, "句中选, 后面原有的空格不重复");
eq(pickMention("你好", 2, "ABC"), { text: "你好 @ABC ", caret: 8 }, "光标前没有 @ 当作插入");
eq(insertMention("", 0, "林"), { text: "@林 ", caret: 3 }, "空输入框长按头像");
eq(insertMention("看看", 2, "林"), { text: "看看 @林 ", caret: 6 }, "紧挨着字先补空格");
eq(insertMention("看看 ", 3, "林"), { text: "看看 @林 ", caret: 6 }, "前面是空白不补");
eq(insertMention("前后", 1, "林"), { text: "前 @林 后", caret: 5 }, "插在中间, 光标在插入段末尾");
eq(insertMention("x", 99, "林"), { text: "x @林 ", caret: 5 }, "越界的光标按末尾");

// 左滑: 跟手, 过阈值才引用, 有上限, 往右不动
eq(swipeStep(-10), { offset: -10, armed: false }, "没过阈值");
ok(swipeStep(-SWIPE_QUOTE_AT).armed, "到阈值就算");
ok(swipeStep(-1000).offset === -SWIPE_QUOTE_MAX, "不超过上限");
ok(swipeStep(-(SWIPE_QUOTE_AT + 30)).offset > -(SWIPE_QUOTE_AT + 30), "过阈值后阻尼");
eq(swipeStep(40), { offset: -0, armed: false }, "往右不动");
ok(isSwipe(-20, 3), "横着往左是左滑");
ok(!isSwipe(-20, 30), "斜着往下是滚动");
ok(!isSwipe(20, 0), "往右不是");
ok(!isSwipe(-4, 0), "没过起滑距离");

// 右栏额度 (切点 ui.chat.rail.agent.quota): 每项一段, 取不到不画, 出错一段
const now = new Date(2026, 11, 14, 21, 0).getTime();
const midnight = new Date(2026, 11, 15, 0, 0).getTime();
const q = {
  accountId: "a",
  meters: [
    { id: "daily", label: "今日额度", used: 280, limit: 1000, unit: "token" as const, percent: 28, resetAt: midnight },
    { id: "pool", label: "周期额度", used: 9200, limit: 10000, unit: "token" as const, percent: 92, resetAt: new Date(2026, 11, 31).getTime() },
    { id: "primary", label: "使用率", used: 75, limit: 100, unit: "percent" as const, percent: 75 },
  ],
};
const lines = cloudQuotaLines(q, now);
eq(lines.map((l) => [l.label, l.value, l.tone, l.reset ?? ""]), [["今日", "剩 72%", "success", "00:00 刷新"], ["周期", "剩 8%", "danger", "12-31 刷新"], ["使用率", "剩 25%", "warning", ""]], "三项各一段");
ok(lines[0]!.title === "今日额度 280 / 1000, 00:00 刷新", "悬停看用量与刷新时间");
eq(cloudQuotaLines(undefined, now), [], "读中给空, 由界面画骨架");
eq(cloudQuotaLines(null, now), [], "取不到不画");
eq(cloudQuotaLines({ accountId: "a", meters: [], error: "Muse 额度查询需要先打开 Web UI" }, now).map((l) => [l.value, l.tone, l.title]), [["额度出错", "danger", "Muse 额度查询需要先打开 Web UI"]], "出错一段, 原因在悬停");
ok(cloudQuotaShort("Token 额度") === "Token" && cloudQuotaShort("额度") === "额度" && cloudQuotaShort("总额度") === "总额度", "去掉 额度 尾巴, 剩不到两个字留原样");
ok(cloudQuotaReset(midnight, now) === "00:00" && cloudQuotaReset(new Date(2026, 11, 31).getTime(), now) === "12-31", "一天内写时分, 再远写月日");
ok(!cloudQuotaLines({ ...q, meters: [{ ...q.meters[0]!, resetAt: now - 1 }] }, now)[0]!.reset, "已过的刷新时间不写");

console.log(`gesture.check: ${n} 项通过`);
