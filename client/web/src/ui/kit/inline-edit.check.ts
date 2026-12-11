// 就地编辑的提交规则自测 (#535), 与安卓 InlineCommitTest 同输入同结果: node --import tsx client/web/src/ui/kit/inline-edit.check.ts
import { inlineCommit, type InlineCommit } from "./inline-edit-model";

let n = 0;
const eq = (got: InlineCommit, want: InlineCommit, what: string) => {
  if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(`${what}: 得到 ${JSON.stringify(got)}, 应为 ${JSON.stringify(want)}`);
  n++;
};
const noSlash = (v: string) => (v.includes("/") ? "不能含 /" : null);
eq(inlineCommit("  新名字 ", "旧名字"), { kind: "save", value: "新名字" }, "去首尾空白后保存");
eq(inlineCommit("旧名字 ", "旧名字"), { kind: "cancel" }, "没变 = 取消");
eq(inlineCommit("   ", "旧名字"), { kind: "cancel" }, "空 = 取消");
eq(inlineCommit("a/b", "x", noSlash), { kind: "error", text: "不能含 /" }, "校验不过报原因");
eq(inlineCommit("ab", "x", noSlash), { kind: "save", value: "ab" }, "校验通过");
eq(inlineCommit("  ", "旧公告", undefined, true), { kind: "save", value: "" }, "可清空的字段清空也保存");
eq(inlineCommit("", "", undefined, true), { kind: "cancel" }, "本来就空不算改");
console.log(`inline-edit.check: ${n} 条通过`);
