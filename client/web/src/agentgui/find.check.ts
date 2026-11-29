// 会话内查找 / 提示词历史 / 标题自测: node --import tsx client/web/src/agentgui/find.check.ts (不进应用包)
import { HANDOFF } from "./constants";
import { countLabel, findOccurrences, firstPrompt, promptHistory, stepHistory, stepIndex, titleFromPrompt, TITLE_MAX } from "./find";

let n = 0;
function ok(cond: unknown, what: string): void {
  n++;
  if (!cond) throw new Error(`失败: ${what}`);
}
const t = (text: string | null) => ({ user: text === null ? null : [{ type: "text", text }] });

// 1. 查找: 不分大小写, 不重叠, 空查询没有
ok(findOccurrences("Foo foo FOO", "foo").join() === "0,4,8", "不分大小写");
ok(findOccurrences("aaaa", "aa").join() === "0,2", "不重叠");
ok(findOccurrences("abc", "").length === 0, "空查询");
ok(stepIndex(0, 3, -1) === 2 && stepIndex(2, 3, 1) === 0 && stepIndex(9, 3, 1) === 0, "首尾循环");
ok(countLabel(1, 5, "x") === "第 2 / 共 5 处" && countLabel(0, 0, "x") === "无结果" && countLabel(0, 0, "") === "", "计数文案");

// 2. 提示词历史: 空框上翻到最新, 继续往前; 下翻回到空; 改过就不翻
const turns = [t("一"), t(null), t("二"), t("二"), t("三"), { user: [{ type: "text", text: "交接", _meta: { [HANDOFF.meta]: true } }] }];
const h = promptHistory(turns);
ok(h.join() === "一,二,三", "去重, 跳过空和交接块");
const s1 = stepHistory("back", h, null, "");
ok(s1?.text === "三", "空框上翻取最新");
const s2 = stepHistory("back", h, s1!.pos, "三");
ok(s2?.text === "二", "再上翻往前");
const s3 = stepHistory("back", h, { index: 0, recalled: "一" }, "一");
ok(s3 === null, "到头不动");
ok(stepHistory("forward", h, s2!.pos, "二")?.text === "三", "下翻往后");
const s4 = stepHistory("forward", h, s1!.pos, "三");
ok(s4?.text === "" && s4.pos === null, "翻过最新回到空");
ok(stepHistory("back", h, null, "草稿") === null, "有草稿不翻");
ok(stepHistory("back", h, s1!.pos, "三改") === null, "改过取回的内容不翻");
ok(stepHistory("back", [], null, "") === null, "没有历史");

// 3. 标题: 第一个非空行, 压空白, 截到 TITLE_MAX
ok(titleFromPrompt("\n\n  修一下   登录页 \n第二行") === "修一下 登录页", "第一行");
const long = titleFromPrompt("字".repeat(60));
ok(Array.from(long).length === TITLE_MAX && long.endsWith("…"), "截断");
ok(firstPrompt([t(null), t("  "), t("真正的第一句")]) === "真正的第一句", "第一条用户消息");

console.log(`find.check: ${n} 项通过`);
