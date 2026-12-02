import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { KIT_VIEW, checkManifest, entryDupError, pagedViews, spaceWidgets, uniqueMounts } from "@hx-aioa/protocol";
import { syncWidgets, warmWidgets, widgetSpaceId } from "../src/plugins/widgets";
import { Spaces } from "../src/spaces";
import { OWNER_UID } from "./chat-core";

// #218: 同一个界面既做面板又挂 app.page 时, 侧栏会出现两个入口; 宿主只留插件页面, 已经落成的空间迁移时拆掉
const ID = "a.x";
const VIEW = "a.x.board";
const panelOf = (view: string) => ({ id: "board", title: "看板", items: [{ id: "board", type: "plugin_view", props: { view } }] });
const page = { id: "a.x.page", slot: "app.page", view: VIEW, title: "看板" };
const card = { id: "a.x.card", slot: "overview.card", view: "a.x.glance", title: "卡" };
const dup = { contributes: { widgets: [{ id: "a.x.panel", panel: panelOf(VIEW) }], mounts: [page, card] } };

test("一个界面只占一个入口: 已挂 app.page 或前面面板放过的去掉, 别的照旧 (#218)", () => {
  assert.deepEqual([...pagedViews(dup)], [VIEW], "overview.card 不算页面");
  assert.deepEqual(spaceWidgets(dup), []);
  const other = { contributes: { widgets: [{ id: "a.x.panel", panel: panelOf("a.x.other") }], mounts: [page] } };
  assert.equal(spaceWidgets(other).length, 1);
  assert.equal(entryDupError(other), null);
  const noPage = { contributes: { widgets: [{ id: "a.x.panel", panel: panelOf(VIEW) }], mounts: [card] } };
  assert.equal(spaceWidgets(noPage).length, 1, "只挂总览卡片的仍要插件空间");
  const extra = { id: "n", type: "value" };
  const mixed = { contributes: { widgets: [{ id: "a.x.panel", panel: { ...panelOf(VIEW), items: [...panelOf(VIEW).items, extra] } }], mounts: [page] } };
  assert.deepEqual(spaceWidgets(mixed).map((w) => w.panel.items), [[extra]], "面板里还有别的组件: 只去掉重复的界面");
  const twice = { contributes: { widgets: [{ id: "p1", panel: panelOf("a.x.other") }, { id: "p2", panel: panelOf("a.x.other") }] } };
  assert.deepEqual(spaceWidgets(twice).map((w) => w.id), ["p1"], "两个面板放同一个界面只留第一个");
  assert.deepEqual(uniqueMounts([{ plugin: ID, view: VIEW, id: "1" }, { plugin: ID, view: VIEW, id: "2" }, { plugin: "b.y", view: VIEW, id: "3" }]).map((m) => m.id), ["1", "3"]);
});

test("清单校验: 每种两个入口的写法都报错 (#218)", () => {
  assert.match(entryDupError(dup) ?? "", /widgets\/a\.x\.panel.*app\.page/);
  const mixed = { contributes: { widgets: [{ id: "a.x.panel", panel: { ...panelOf(VIEW), items: [...panelOf(VIEW).items, { id: "n", type: "value" }] } }], mounts: [page] } };
  assert.match(entryDupError(mixed) ?? "", /a\.x\.panel/, "面板里混着别的组件也拦");
  assert.match(entryDupError({ contributes: { mounts: [page, { ...page, id: "a.x.page2" }] } }) ?? "", /mounts\/a\.x\.page2/, "同一插槽挂两次");
  assert.match(entryDupError({ contributes: { widgets: [{ id: "p1", panel: panelOf("v") }, { id: "p2", panel: panelOf("v") }] } }) ?? "", /widgets\/p2/, "两个面板放同一个界面");
  assert.equal(entryDupError({ contributes: { mounts: [page, { ...card, view: VIEW }] } }), null, "页面与总览卡片用同一个界面可以");
  // 走 checkManifest (市场 CI 与服务端拉源共用的入口): 组件库清单加一个放同一界面的面板
  const kit = JSON.parse(readFileSync(new URL("../../plugins/hengxin666.kit/plugin.json", import.meta.url), "utf8")) as { contributes: Record<string, unknown> };
  assert.deepEqual(checkManifest(kit).errors, []);
  kit.contributes.widgets = [{ id: "hengxin666.kit.panel", title: "组件库", panel: { ...panelOf(KIT_VIEW), refresh: { mode: "push" } } }];
  assert.ok(checkManifest(kit).errors.some((e) => e.includes("#218")), checkManifest(kit).errors.join("; "));
});

test("迁移: 已经落成的重复空间被拆掉, 启用不动; 再同步也不会建回来 (#218)", async () => {
  const kv = new Map<string, unknown>();
  const spaces = new Spaces({ get: async (k: string) => kv.get(k), put: async (k: string, v: unknown) => void kv.set(k, v), delete: async (k: string) => kv.delete(k) } as never);
  const frames: unknown[] = [];
  const enabled = new Set([ID]);
  const core = {
    kernel: { accounts: () => [OWNER_UID], enabledOf: () => [...enabled], get: () => ({ manifest: dup, meta: { id: ID, name: "x" } }), isEnabled: () => enabled.has(ID) },
    spaces,
    users: { ownerId: () => OWNER_UID },
    sockets: { toV1Clients: (f: unknown) => frames.push(f) },
  } as never;
  const sid = widgetSpaceId(ID);
  const put = await spaces.put({ id: sid, title: "x", tab: "none", panels: [{ ...panelOf(VIEW), refresh: { mode: "push" } }] } as never, "plugin:" + ID);
  assert.ok(!("errors" in put), "先造一个旧版落成的空间");
  assert.ok(await spaces.get(sid));
  await warmWidgets(core);
  assert.equal(await spaces.get(sid), null, "重复的空间拆掉");
  assert.deepEqual(frames.at(-1), { t: "space_update", id: sid, deleted: true }, "界面收到删除");
  assert.ok(enabled.has(ID), "启用状态不动");
  await syncWidgets(core, ID);
  assert.equal(await spaces.get(sid), null, "重新放行同步也不建回来");
});
