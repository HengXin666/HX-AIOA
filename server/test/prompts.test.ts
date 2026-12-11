import assert from "node:assert/strict";
import { test } from "node:test";
import { checkPrompt, promptPreview, promptVars, renderPrompt, renderSection, type PromptDefIn } from "@hx-aioa/protocol";

const DEF: PromptDefIn = { id: "x", title: "x", group: "群 Agent", reader: "x", vars: [{ name: "key", desc: "密钥", sample: "k_1", required: true }, { name: "title", desc: "群名", sample: "群" }] };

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

test("条件: {{#if 变量}} 有值才留, {{#if !变量}} 取反, 空串算没有, 可以嵌套", () => {
  const t = "a{{#if x}}[{{x}}{{#if y}}+{{y}}{{/if}}]{{/if}}{{#if !x}}(无){{/if}}b";
  assert.equal(renderPrompt(t, { x: "1", y: "2" }), "a[1+2]b");
  assert.equal(renderPrompt(t, { x: "1", y: "" }), "a[1]b");
  assert.equal(renderPrompt(t, { x: "" }), "a(无)b");
  assert.equal(renderPrompt(t, {}), "a(无)b", "没给的变量算没有");
  assert.equal(renderPrompt("{{#if x}}{{x}}{{/if}}", { x: "{{#if y}}不解析{{/if}}" }), "{{#if y}}不解析{{/if}}", "代入的值不再解析条件");
});

test("条件: 单独占一行的标记连同换行一起去掉, 文档可以一行一个标记", () => {
  const t = "头\n{{#if x}}\n- {{x}}\n{{/if}}\n尾";
  assert.equal(renderPrompt(t, { x: "有" }), "头\n- 有\n尾");
  assert.equal(renderPrompt(t, {}), "头\n尾");
  assert.equal(renderPrompt("头\n  {{#if x}}  \n中\n{{/if}}\n", { x: "1" }), "头\n中\n", "前后空白也算单独一行");
});

test("checkPrompt: 条件要成对, 只认 #if, 条件里的变量也要声明, 也算用过", () => {
  assert.equal(checkPrompt("{{#if title}}{{key}}{{/if}}", DEF), null);
  assert.match(checkPrompt("{{#if title}}{{key}}", DEF) ?? "", /没有闭合/);
  assert.match(checkPrompt("{{key}}{{/if}}", DEF) ?? "", /多了一个/);
  assert.match(checkPrompt("{{#unless title}}{{key}}{{/unless}}", DEF) ?? "", /条件写法不对/);
  assert.match(checkPrompt("{{#if nope}}{{key}}{{/if}}", DEF) ?? "", /未知变量: \{\{nope\}\}/);
  assert.deepEqual(promptVars("{{#if !a}}{{b}}{{/if}}"), ["a", "b"]);
});

const SEC: PromptDefIn = { id: "s", title: "s", group: "提示与报错", reader: "x", vars: [], sections: [{ key: "one", title: "一", reader: "x", vars: [{ name: "n", desc: "n", sample: "N", required: true }] }, { key: "two", title: "二", reader: "x", vars: [] }] };

test("分节文档: 按 ## key 切开取一节, 每节按自己的变量校验, 预览保留标题", () => {
  const text = "## one 第一节\n你好 {{n}}\n\n## two\n第二节";
  assert.equal(renderSection(text, "one", { n: "甲" }), "你好 甲");
  assert.equal(renderSection(text, "two"), "第二节");
  assert.equal(checkPrompt(text, SEC), null);
  assert.match(checkPrompt("## one\n{{n}}", SEC) ?? "", /缺少节: two/);
  assert.match(checkPrompt(`${text}\n\n## three\nx`, SEC) ?? "", /未知的节: three/);
  assert.match(checkPrompt("## one\n你好\n\n## two\nx", SEC) ?? "", /节 one: 缺少必填变量/);
  assert.match(checkPrompt("开头\n## one\n{{n}}\n## two\nx", SEC) ?? "", /前面不能有正文/);
  assert.equal(promptPreview(text, SEC), "## one 第一节\n你好 N\n\n## two\n第二节");
});
