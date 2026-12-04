import assert from "node:assert/strict";
import { test } from "node:test";
import { checkPrompt, promptPreview, promptVars, renderPrompt, type PromptDefIn } from "@hx-aioa/protocol";

const DEF: PromptDefIn = { id: "x", title: "x", group: "指令", reader: "x", vars: [{ name: "key", desc: "密钥", sample: "k_1", required: true }, { name: "title", desc: "群名", sample: "群" }] };

test("renderPrompt: 只换给了的变量, 代入的值不再扫描, 没给的原样留着", () => {
  assert.equal(renderPrompt("{{title}} / {{key}} / {{other}}", { title: "{{key}}", key: "k" }), "{{key}} / k / {{other}}");
  assert.equal(renderPrompt("{{ title }} {title} {{1x}}", { title: "t" }), "{{ title }} {title} {{1x}}", "只认 {{名字}}");
  assert.equal(renderPrompt('{"a":{"b":1}} {{title}}}', { title: "t" }), '{"a":{"b":1}} t}', "JSON 里的花括号不受影响");
});

test("checkPrompt: 空正文, 未知变量, 缺必填变量都报中文错误", () => {
  assert.equal(checkPrompt("登录 {{key}} {{title}}", DEF), null);
  assert.equal(checkPrompt("登录 {{key}}", DEF), null, "选填变量可以删");
  assert.match(checkPrompt("  \n", DEF) ?? "", /不能为空/);
  assert.match(checkPrompt("{{key}} {{nope}}", DEF) ?? "", /未知变量: \{\{nope\}\}; 可用: \{\{key\}\}, \{\{title\}\}/);
  assert.match(checkPrompt("{{title}}", DEF) ?? "", /缺少必填变量: \{\{key\}\}/);
  assert.match(checkPrompt("x".repeat(20001) + "{{key}}", DEF) ?? "", /最多/);
});

test("promptVars 与预览: 按出现顺序去重, 预览代入示例值", () => {
  assert.deepEqual(promptVars("{{b}}{{a}}{{b}}"), ["b", "a"]);
  assert.equal(promptPreview("{{title}}: {{key}}", DEF), "群: k_1");
});
