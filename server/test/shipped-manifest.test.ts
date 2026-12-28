import assert from "node:assert/strict";
import { test } from "node:test";
import { CLOUD_AGENT_PLUGIN, DISPATCH_FAILS_TITLE, DISPATCH_STATS_TITLE, HXOA_PLUGIN, L2A_TENANCY, MAIL_PLUGIN, hostOfChatView, RECEIPT_STATS_TITLE, MOUNTS_POINT, isUiIcon, mountsError, parseManifest, sameTenancy, type PluginManifest } from "@hx-aioa/protocol";
import cloudAgentManifest from "../src/cloud-agent/manifest.json";
import hxoaManifest from "../src/hxoa/manifest.json";
import mailManifest from "../../plugins/hengxin666.mail/plugin.json";
import { AllowStore } from "../src/plugins/allow-store";
import { builtinRow } from "../src/plugins/builtins";
import { PluginKernel } from "../src/plugins/kernel";
import { syncWidgets, widgetSpaceId } from "../src/plugins/widgets";
import { Spaces } from "../src/spaces";
import { OWNER_UID } from "./chat-core";
import { memSql } from "./sql";

// #1357: cloud-agent 与 hxoa 的随部署清单 (server/src/<插件>/manifest.json, 私有源上架清单的同版本副本) 被代码真的读到, 且和代码对得上
const { SERVER_PLUGINS } = await import("../src/plugins/registry");
type Def = { id: string; manifest?: Record<string, any>; views?: Record<string, unknown>; actions?: Record<string, unknown> };
const def = (id: string) => (SERVER_PLUGINS as Record<string, Def>)[id]!;
const parsed = (raw: unknown): PluginManifest => {
  const m = parseManifest(raw);
  if (typeof m === "string") throw new Error(m);
  return m;
};
const ids = (xs: { id: string }[] | undefined) => (xs ?? []).map((x) => x.id).sort();

for (const [id, file] of [[CLOUD_AGENT_PLUGIN, cloudAgentManifest], [HXOA_PLUGIN, hxoaManifest]] as const) {
  test(`${id}: 插件代码用的就是随部署清单文件, 清单合法, tenancy 与代码登记一致`, () => {
    const d = def(id);
    const m = parsed(file);
    assert.equal(m.id, id);
    assert.equal(m.server, true);
    assert.equal(d.manifest?.id, id, "代码里的 manifest 来自清单文件, 不是手写的残缺对象");
    assert.deepEqual(d.manifest?.contributes, file.contributes, "contributes 原样取自清单文件");
    assert.deepEqual(d.manifest?.permissions, ["net:*"], "出网权限不变");
    assert.ok(sameTenancy(m.tenancy, L2A_TENANCY[id]), "tenancy 与 L2A_TENANCY 一致");
  });

  test(`${id}: 代码实现的界面与动作 ⇔ 清单 views / actions, 挂载只挂声明过的界面`, () => {
    const d = def(id);
    const m = parsed(file);
    const views = m.contributes?.views ?? [];
    assert.deepEqual(Object.keys(d.views ?? {}).sort(), ids(views), "代码的 views 与清单 contributes.views 一一对应");
    assert.deepEqual(Object.keys(d.actions ?? {}).sort(), ids(m.contributes?.actions), "代码的 actions 与清单 contributes.actions 一一对应");
    assert.equal(mountsError(id, m.contributes?.mounts, new Set(views.map((v) => v.id)), isUiIcon), null);
  });
}

test("hxoa: 清单的两个 app.page 挂载经宿主注册后能取到; viewPoll 只随代码, 仍是 5 秒", () => {
  const kernel = new PluginKernel(new AllowStore(memSql()));
  kernel.put(builtinRow(hxoaManifest, 1));
  kernel.setEnabled("u1", HXOA_PLUGIN, true);
  const got = kernel.contributions("u1", MOUNTS_POINT).map((e: any) => [e.c.id, e.c.slot, e.c.view]).sort();
  assert.deepEqual(got, [
    ["hengxin666.hxoa.activity-page", "app.page", "hengxin666.hxoa.activity"],
    ["hengxin666.hxoa.page", "app.page", "hengxin666.hxoa.manage"],
  ]);
  assert.equal(def(HXOA_PLUGIN).manifest?.budget?.viewPoll?.everySec, 5);
  assert.equal(def(HXOA_PLUGIN).manifest?.budget?.requestsPerDay, hxoaManifest.budget.requestsPerDay, "其余 budget 原样取自清单");
});

test("cloud-agent: 清单的组件面板带 cloud_agent 组件 (两端按组件类型画整页)", () => {
  const m = parsed(cloudAgentManifest);
  const items = (m.contributes?.widgets ?? []).flatMap((w: any) => w.panel?.items ?? []);
  assert.deepEqual(items.map((i: any) => i.type), ["cloud_agent"]);
  assert.deepEqual(ids(m.contributes?.views), [], "cloud-agent 没有 plugin-view 界面");
});

test("cloud-agent: 宿主按这份清单落成组件空间 widgets:hengxin666.cloud-agent, 面板里是 cloud_agent 组件", async () => {
  const kv = new Map<string, unknown>();
  const storage = { get: async (k: string) => kv.get(k), put: async (k: string, v: unknown) => void kv.set(k, v) } as never;
  const kernel = new PluginKernel(new AllowStore(memSql()));
  kernel.put(builtinRow(cloudAgentManifest, 1));
  kernel.setEnabled(OWNER_UID, CLOUD_AGENT_PLUGIN, true);
  const spaces = new Spaces(storage);
  const core = { kernel, spaces, users: { ownerId: () => OWNER_UID }, sockets: { toV1Clients: () => {}, toV1ClientsBy: () => {} }, metrics: { latestOf: () => ({}) }, store: { recent: () => [] } } as never;
  await syncWidgets(core, CLOUD_AGENT_PLUGIN);
  const sp = (await spaces.get(widgetSpaceId(CLOUD_AGENT_PLUGIN))) as any;
  assert.ok(sp, "启用后落成空间");
  const types = (sp.panels ?? []).flatMap((p: any) => (p.items ?? []).map((i: any) => i.type));
  assert.deepEqual(types, ["cloud_agent"]);
});

test("cloud-agent: 清单在 space.page 挂云 Agent 整页, 在 space.action 挂三个统计弹窗 (#1359), 经宿主注册后能取到", () => {
  const kernel = new PluginKernel(new AllowStore(memSql()));
  kernel.put(builtinRow(cloudAgentManifest, 1));
  kernel.setEnabled("u1", CLOUD_AGENT_PLUGIN, true);
  const got = kernel.contributions("u1", MOUNTS_POINT).map((e: any) => [e.c.slot, e.c.host, e.c.title]);
  assert.deepEqual(got, [
    ["space.page", "cloud-agent.space", "云 Agent"],
    ["space.action", "dispatch.stats", DISPATCH_STATS_TITLE],
    ["space.action", "dispatch.fails", DISPATCH_FAILS_TITLE],
    ["space.action", "receipt.stats", RECEIPT_STATS_TITLE],
  ]);
  kernel.setEnabled("u1", CLOUD_AGENT_PLUGIN, false);
  assert.deepEqual(kernel.contributions("u1", MOUNTS_POINT), [], "停用后没有整页与弹窗挂载");
});

test("mail: 清单在 space.page 挂邮件整页 (#2284), 启用后落成插件空间, 原生页接管邮件群", async () => {
  const kv = new Map<string, unknown>();
  const storage = { get: async (k: string) => kv.get(k), put: async (k: string, v: unknown) => void kv.set(k, v) } as never;
  const kernel = new PluginKernel(new AllowStore(memSql()));
  kernel.put(builtinRow(mailManifest, 1));
  kernel.setEnabled(OWNER_UID, MAIL_PLUGIN, true);
  assert.equal(parsed(mailManifest).group?.title, "邮件", "group 留着: 清单校验必填");
  assert.deepEqual(kernel.contributions(OWNER_UID, MOUNTS_POINT).map((e: any) => [e.c.slot, e.c.host, e.c.title]), [["space.page", "mail.space", "邮件"]]);
  assert.equal(hostOfChatView("mail"), "mail.space");
  assert.equal(hostOfChatView("chat"), undefined);
  const spaces = new Spaces(storage);
  const core = { kernel, spaces, users: { ownerId: () => OWNER_UID }, sockets: { toV1Clients: () => {}, toV1ClientsBy: () => {} }, metrics: { latestOf: () => ({}) }, store: { recent: () => [] } } as never;
  await syncWidgets(core, MAIL_PLUGIN);
  const sp = (await spaces.get(widgetSpaceId(MAIL_PLUGIN))) as any;
  assert.equal(sp?.title, "邮件", "启用后落成 widgets:hengxin666.mail");
  kernel.setEnabled(OWNER_UID, MAIL_PLUGIN, false);
  assert.deepEqual(kernel.contributions(OWNER_UID, MOUNTS_POINT), [], "停用后没有整页挂载, 邮件群照常当群");
});
