import assert from "node:assert/strict";
import { test } from "node:test";
import { pageDupError, pagedViews, spaceWidgets } from "@hx-aioa/protocol";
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

test("挂了 app.page 的界面不再落成面板; 别的界面与没挂页面的照旧 (#218)", () => {
  assert.deepEqual([...pagedViews(dup)], [VIEW], "overview.card 不算页面");
  assert.deepEqual(spaceWidgets(dup), []);
  assert.match(pageDupError(dup) ?? "", /a\.x\.panel.*app\.page/);
  const other = { contributes: { widgets: [{ id: "a.x.panel", panel: panelOf("a.x.other") }], mounts: [page] } };
  assert.equal(spaceWidgets(other).length, 1);
  assert.equal(pageDupError(other), null);
  const noPage = { contributes: { widgets: [{ id: "a.x.panel", panel: panelOf(VIEW) }], mounts: [card] } };
  assert.equal(spaceWidgets(noPage).length, 1, "只挂总览卡片的仍要插件空间");
  const mixed = { contributes: { widgets: [{ id: "a.x.panel", panel: { ...panelOf(VIEW), items: [...panelOf(VIEW).items, { id: "n", type: "value" }] } }], mounts: [page] } };
  assert.equal(spaceWidgets(mixed).length, 1, "面板里还有别的组件就保留");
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
