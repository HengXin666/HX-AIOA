import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { checkPrompt, PROMPT_DEFS, type PromptId } from "@hx-aioa/protocol";
import { DEFAULT_BOOK, sayPart } from "../src/prompts/book";
import { PROMPT_DEFAULTS } from "../src/prompts/defaults";
import { renderDefaults, renderProbeDefaults } from "../../tools/gen-prompts";
import { snapshot } from "./prompt-snap";

const SNAP = JSON.parse(readFileSync(new URL("./prompt-defaults.json", import.meta.url), "utf8")) as Record<string, string>;

test("提示词默认正文: 渲染结果与快照逐字一致", () => {
  const now = snapshot();
  assert.deepEqual(Object.keys(now).sort(), Object.keys(SNAP).sort());
  for (const [k, v] of Object.entries(SNAP)) assert.equal(now[k], v, k);
});

// 迁移前写在调用处的短句, 默认渲染必须一字不差
test("提示与报错: 默认渲染与迁移前的写法一致", () => {
  const cases: [PromptId, string, Record<string, string>, string][] = [
    ["group-notices", "stale", { name: "a", version: "v1", guidePath: "/g", ackPath: "/g/ack" }, "a 的专属指令已更新到 v1: 下次干活前先运行 hxaioa guide --ack (直接调接口的: GET /g 再 POST /g/ack), 用新全文替换旧指令和自己存的模板。"],
    ["group-notices", "acked", { name: "a", version: "v1", client: "接口" }, "a 已更新到专属指令 v1 (接口)。"],
    ["api-errors", "conflict", { version: "v1", guidePath: "/g" }, "指令已更新到 v1, 请重新 GET /g"],
    ["api-errors", "expired", { version: "9.0", until: "2026-12-31" }, "9.0 大版本的兼容期已在 2026-12-31 结束, 本群暂停处理: 运行 hxaioa update 更新后继续"],
    ["todo-mcp", "instructions", {}, "用户的待办清单。先 list_todos 再回答待办相关的问题。"],
    ["todo-mcp", "list", {}, "列出待办 (Markdown, 按日期和仓库分组, 子待办缩进)。默认只列未完成的。"],
    ["todo-mcp", "add", {}, "新增一条待办, 返回它的 id。"],
    ["todo-mcp", "update", {}, "按 id 修改待办 (状态, 标题, 关联 issue 等), 只传要改的字段。"],
  ];
  for (const [id, key, vars, want] of cases) assert.equal(sayPart(DEFAULT_BOOK, id, key, vars), want, `${id}#${key}`);
});

test("注册表: 每条都有默认正文, 默认正文过 checkPrompt, defaults.ts 与探针自带的默认都与 .md 同步", () => {
  for (const def of PROMPT_DEFS) assert.equal(checkPrompt(PROMPT_DEFAULTS[def.id], def), null, def.id);
  const dir = fileURLToPath(new URL("../src/prompts", import.meta.url));
  assert.equal(readFileSync(new URL("../src/prompts/defaults.ts", import.meta.url), "utf8"), renderDefaults(dir));
  assert.equal(readFileSync(new URL("../../tools/probe-agent-prompts-default.mjs", import.meta.url), "utf8"), renderProbeDefaults(dir));
});
