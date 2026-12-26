import assert from "node:assert/strict";
import { test } from "node:test";
import { TODO_V2, isUiIcon, mountsError, pageEntries } from "@hx-aioa/protocol";
import githubManifest from "../../plugins/hengxin666.github/plugin.json";
import todoManifest from "../../plugins/hengxin666.todo/plugin.json";

// 插件栏只列真正的入口 (#1738): 只作子页的 app.page 写 entry: false, 跳转照常, 入口不列
const err = (o: Record<string, unknown>) => mountsError("demo.x", [{ id: "demo.x.m", slot: "app.page", view: "demo.x.v", title: "页", ...o }], new Set(["demo.x.v"]), isUiIcon);
const pageTitles = (m: { contributes?: { mounts?: { slot: string; title: string; entry?: boolean }[] } }) => pageEntries((m.contributes?.mounts ?? []).filter((x) => x.slot === "app.page")).map((x) => x.title);

test("清单: entry 只能写 false, 只用于 app.page", () => {
  assert.equal(err({ entry: false }), null);
  assert.match(String(err({ entry: true })), /entry 只能写 false/);
  assert.match(String(err({ entry: false, slot: "space.panel" })), /只用于 app.page/);
});

test("待办看板与选择仓库只作子页, 不进插件栏", () => {
  assert.deepEqual(pageTitles(todoManifest), [], "点子待办空间已有看板, app.page 只给总览与群里跳转");
  assert.deepEqual(pageTitles({ contributes: { mounts: TODO_V2.contributes?.mounts as never } }), []);
  assert.deepEqual(pageTitles(githubManifest), [], "选择仓库从 GitHub 页进");
  assert.deepEqual(pageEntries([{ id: "a" }, { id: "b", entry: false }]).map((m) => m.id), ["a"]);
});
