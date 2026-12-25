import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { TODO_BOARD_VIEW, TODO_CHIPS_VIEW, TODO_EXT_VIEW, TODO_FOCUS_VIEW, TODO_LIST_VIEW, TODO_PLUGIN, TODO_SHARED_VIEW, TODO_V2, pluginChannel, type PluginView, type ViewNode } from "@hx-aioa/protocol";
import { expectView } from "./expect-view";
import { OWNER, BOB, hub, row } from "./sdk-fixture";

// #1362: 外部接入原来是安卓插件详情里按插件 id 手写的外部接入段, 现在待办插件出 hengxin666.todo.ext 挂 plugin.detail
const { todoPlugin } = await import("../src/plugins/todo-plugin");
const { EXT_CALL, actExt, renderExt } = await import("../src/plugins/todo-ext-view");
const { SLOT_ROUTES } = await import("../src/plugins/api-slot");

const BASE = "https://aioa.test";
const FX_URL = new URL("../../protocol/fixtures/plugin-view/todo-ext.json", import.meta.url);
const MANIFEST = JSON.parse(readFileSync(new URL("../../plugins/hengxin666.todo/plugin.json", import.meta.url), "utf8"));

/** 只够外部接入用的 registry: 密钥存内存。 */
function registry() {
  const keys = new Map<string, Record<string, unknown>>();
  let n = 0;
  return {
    keys: () => [...keys.values()],
    key: (id: string) => keys.get(id),
    createKey: async (req: { name: string; channels: string[] }) => {
      const info = { id: `k${++n}`, name: req.name, prefix: "hx_", channels: req.channels, scopes: [], created: 1 };
      keys.set(info.id, info);
      return { info, key: `hx_secret${n}` };
    },
    saveKey: (info: { id: string }) => void keys.set(info.id, info as never),
    deleteKey: (id: string) => keys.delete(id),
  };
}

function setup() {
  const reg = registry();
  const core = { users: { ownerId: () => OWNER }, registry: reg };
  return { ctx: { core: () => core } as never, reg };
}

const walk = (ns: readonly ViewNode[]): ViewNode[] => ns.flatMap((n) => [n, ...(n.t === "section" ? walk(n.nodes) : [])]);
const titles = (v: PluginView) => walk(v.nodes).flatMap((n) => (n.t === "section" && n.title ? [n.title] : []));
const rows = (v: PluginView) => walk(v.nodes).flatMap((n) => (n.t === "list" ? n.rows : []));
const client = { net: false, base: BASE };

test("清单: 七个界面, 外部接入挂 plugin.detail, 共享给我的挂 space.panel 且空间里有这块面板, 看板挂 app.page 与 space.panel (#1309), 精简列表 / 重点卡 / 消息下挂的待办挂 space.panel / overview.card / chat.message (#1311); 代码登记了同名 view, 协议快照一致", () => {
  assert.deepEqual(MANIFEST.contributes.views.map((v: { id: string }) => v.id), ["hengxin666.todo.flow", TODO_EXT_VIEW, TODO_SHARED_VIEW, TODO_BOARD_VIEW, TODO_LIST_VIEW, TODO_FOCUS_VIEW, TODO_CHIPS_VIEW]);
  assert.deepEqual(MANIFEST.contributes.mounts.map((m: { slot: string; view: string }) => [m.slot, m.view]), [["plugin.detail", TODO_EXT_VIEW], ["space.panel", TODO_SHARED_VIEW], ["app.page", TODO_BOARD_VIEW], ["space.panel", TODO_BOARD_VIEW], ["space.panel", TODO_LIST_VIEW], ["overview.card", TODO_FOCUS_VIEW], ["chat.message", TODO_CHIPS_VIEW]]);
  assert.ok(MANIFEST.space.panels.some((p: { items: { props: { view?: string } }[] }) => p.items.some((i) => i.props.view === TODO_SHARED_VIEW)));
  assert.deepEqual(Object.keys(todoPlugin.views ?? {}).sort(), MANIFEST.contributes.views.map((v: { id: string }) => v.id).sort());
  assert.deepEqual(TODO_V2.contributes!.mounts, MANIFEST.contributes.mounts);
  assert.deepEqual(MANIFEST.permissions, ["data:own"], "权限一项不变");
});

test("没发过密钥: 只有新建表单, 默认名称 Hark, 只读, 24 小时; 已发出的一段不出现", () => {
  const { ctx } = setup();
  const v = renderExt(ctx, OWNER);
  expectView(v, { slot: "plugin.detail" });
  assert.deepEqual(titles(v), ["新建密钥"]);
  const form = walk(v.nodes).find((n) => n.t === "form") as Extract<ViewNode, { t: "form" }>;
  assert.deepEqual(form.fields.map((f) => [f.name, f.value]), [["name", "Hark"], ["write", false], ["hours", "24"]]);
  assert.deepEqual(form.actions.map((a) => a.call), [EXT_CALL.create]);
});

test("新建: 回包带一次性密钥与两种复制, 列表多一把; 重画后密钥不再出现; 吊销后列表清空", async () => {
  const { ctx, reg } = setup();
  const r = await actExt(ctx, OWNER, EXT_CALL.create, { name: "Claude", write: true, hours: "168" }, client);
  expectView(r.view!, { slot: "plugin.detail" });
  assert.deepEqual(titles(r.view!), ["新密钥 (只显示这一次)", "新建密钥", "已发出的密钥 · 1"]);
  assert.match(JSON.stringify(r.view), /hx_secret1/);
  const k = reg.keys()[0] as { ext: string; channels: string[]; expires: number };
  assert.equal(k.ext, "write");
  assert.deepEqual(k.channels, [pluginChannel(TODO_PLUGIN)]);
  assert.ok(k.expires > Date.now() + 160 * 3_600_000);
  const copies = walk(r.view!.nodes).flatMap((n) => (n.t === "actions" ? n.items : [])).filter((a) => a.call === EXT_CALL.copy);
  assert.equal(copies.length, 2);
  assert.match(String(copies[0]!.args!.text), new RegExp(`${BASE}.*\\n请求头: Authorization: Bearer hx_secret1`));
  const md = String(copies[1]!.args!.text);
  assert.ok(md.startsWith(BASE) && md.endsWith("?key=hx_secret1"));
  assert.equal((await actExt(ctx, OWNER, EXT_CALL.copy, copies[1]!.args!, client)).copy, md);
  const again = renderExt(ctx, OWNER);
  assert.doesNotMatch(JSON.stringify(again), /hx_secret1/, "密钥只在新建那次回包里");
  const row1 = rows(again)[0]!;
  assert.equal(row1.title, "Claude");
  assert.deepEqual([row1.value, row1.tone], ["读写", "warning"]);
  assert.equal(row1.actions![0]!.call, EXT_CALL.revoke);
  assert.ok(row1.actions![0]!.confirm);
  const gone = await actExt(ctx, OWNER, EXT_CALL.revoke, row1.actions![0]!.args!, client);
  assert.deepEqual(titles(gone.view!), ["新建密钥"]);
  await assert.rejects(() => actExt(ctx, OWNER, EXT_CALL.revoke, row1.actions![0]!.args!, client), /已经不在了/);
});

test("名称空着用 外部接入, 不过期为 0; 有效期越界被拒", async () => {
  const { ctx, reg } = setup();
  await actExt(ctx, OWNER, EXT_CALL.create, { name: " ", write: false, hours: "0" }, client);
  const k = reg.keys()[0] as { name: string; ext: string; expires?: number };
  assert.deepEqual([k.name, k.ext, k.expires], ["外部接入", "read", undefined]);
  await assert.rejects(() => actExt(ctx, OWNER, EXT_CALL.create, { hours: "99999" }, client), /hours/);
});

test("子号: 只给一句空态, 动作一律拒 (接口同样只给主人)", async () => {
  const { ctx } = setup();
  const v = renderExt(ctx, BOB);
  expectView(v, { slot: "plugin.detail" });
  assert.equal(v.nodes[0]!.t, "empty");
  await assert.rejects(() => actExt(ctx, BOB, EXT_CALL.create, {}, client), /只有主人/);
});

async function detailSlot(core: unknown) {
  const url = new URL(`https://hub.test/api/v1/plugin-slot/plugin.detail?client=android&cb=999999&plugin=${TODO_PLUGIN}`);
  const r = SLOT_ROUTES.find((x) => x.method === "GET" && x.re.test(url.pathname))!;
  const res = await r.handler({ req: new Request(url), url, params: r.re.exec(url.pathname)!.slice(1), who: { owner: true }, core } as never);
  return ((await res.json()) as { items: { id: string; view$?: PluginView; error?: string }[] }).items;
}

test("插件详情插槽: 启用时给外部接入一段并画得出; 停用后这一段消失", async () => {
  const { reg } = setup();
  const def = { ...todoPlugin, create: () => ({}) };
  const w = hub({ [TODO_PLUGIN]: def }, [row(TODO_PLUGIN, { clients: MANIFEST.clients, contributes: { views: MANIFEST.contributes.views, mounts: MANIFEST.contributes.mounts } })], { [OWNER]: [TODO_PLUGIN] });
  (w.core as Record<string, unknown>).registry = reg;
  const on = await detailSlot(w.core);
  assert.deepEqual(on.map((i) => [i.id, !!i.view$, i.error]), [["hengxin666.todo.ext", true, undefined]]);
  expectView(on[0]!.view$!, { slot: "plugin.detail" });
  w.kernel.setEnabled(OWNER, TODO_PLUGIN, false);
  assert.deepEqual(await detailSlot(w.core), [], "停用插件后外部接入入口消失");
});

// 样例给 Web ?pvmock&todo 与安卓 PluginViewTodoTest 截图; TODO_FX=1 时重写, 平时核对样例仍是现在的画法
test("截图样例: 没发过 / 刚新建 / 有一把在用, 与现在渲染一致", async () => {
  const { ctx } = setup();
  const none = renderExt(ctx, OWNER);
  const made = (await actExt(ctx, OWNER, EXT_CALL.create, { name: "Hark", write: true, hours: "24" }, client)).view!;
  const keys = renderExt(ctx, OWNER);
  const fx = { none, made, keys };
  const norm = (v: unknown) => JSON.stringify(v).replace(/"at":\d+/g, '"at":1798192800000');
  if (process.env.TODO_FX) writeFileSync(FX_URL, `${JSON.stringify(JSON.parse(norm(fx)), null, 1)}\n`);
  const saved = JSON.parse(readFileSync(FX_URL, "utf8")) as Record<string, PluginView>;
  for (const k of Object.keys(fx)) expectView(saved[k]!, { slot: "plugin.detail" });
  assert.equal(norm(saved), norm(fx));
});
