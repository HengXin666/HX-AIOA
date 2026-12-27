// #25810 结论重点一句 / 关联胶囊 / 出错原因拆分: node --import tsx client/web/src/ui/chat/ui25810/refs.check.ts (不进应用包)
import { headlineOf, linkRefs, splitReason, topicNos } from "./refs";

let n = 0;
function ok(cond: unknown, what: string): void {
  n++;
  if (!cond) throw new Error(`失败: ${what}`);
}
const c = "已完成: 额度未知 664/697→152/697，pool/--pick 可选 1→397 人（PR #1817 门禁全绿合入部署，小享 #25425 实证；大头是整份";
const h = headlineOf(c);
ok(h.verdict === "已完成" && h.headline === "额度未知 664/697→152/697，pool/--pick 可选 1→397 人", "去掉 已完成: 前缀, 取第一分句去括号");
ok(headlineOf(c, "给定的一句").headline === "给定的一句", "结单写了重点就用它");
const refs = linkRefs([{ kind: "pr", url: "https://github.com/HengXin666/HX-AIOA/pull/1817" }], "issue#1822/PR#1823 合入, PR #1817 已合");
ok(refs.map((r) => `${r.kind}${r.n}`).join(",") === "pr1817,issue1822,pr1823", "结构化 links 优先, 文字里的 issue/PR 号补上不重复");
ok(topicNos("小享 #25425 实证, PR #1817").join(",") === "25425", "5 位以上的裸 #号 才是议题");
const r = splitReason("@ 后 5 分钟没开工 (网关收下了, 上游一直没开始), 换一位或请接入它的人看下网关");
ok(r.head === "@ 后 5 分钟没开工" && r.cause === "网关收下了, 上游一直没开始" && r.next.startsWith("换一位"), "出错原因拆成 重点 / 原因 / 建议");
ok(splitReason("超时").head === "超时", "没括号也能拆");
console.log(`refs.check 通过 ${n} 项`);
