import assert from "node:assert/strict";
import { test } from "node:test";
import { checkSlotView, kitGaps, lintPluginView, missingCaps, parseManifest, UI_ICONS, VIEW_NODE_TYPES, type PluginManifest } from "@hx-aioa/protocol";
import { OWNER, hub, row } from "./sdk-fixture";

// 插槽与组件目录 (#214): 目录覆盖全部节点, 挂载校验, 插槽子集, 手搓告警, 批量接口与诊断
const { SLOT_ROUTES } = await import("../src/plugins/api-slot");
const { ui } = await import("../src/plugins/sdk/view");
const { recipes } = await import("../src/plugins/sdk/recipes");
const { expectView } = await import("./expect-view");

const ID = "demo.price";
const VIEW = `${ID}.board`;
const GLANCE = `${ID}.glance`;
const base = { id: ID, name: "n", summary: "s", version: "1.0.0", readme: "README.md", prompt: "prompt.md", group: { title: "甲" }, api: "2", engines: { aioa: "^2" }, server: true };
const views = [{ id: VIEW }, { id: GLANCE }];
const mount = (o: Record<string, unknown>) => parseManifest({ ...base, contributes: { views, mounts: [{ id: `${ID}.m`, slot: "app.page", view: VIEW, title: "比价", ...o }] } });

test("目录: 每种界面节点都有 Kit 件, 图标不重复", () => {
  assert.deepEqual(kitGaps(VIEW_NODE_TYPES), []);
  assert.equal(new Set(UI_ICONS).size, UI_ICONS.length);
});

test("清单: 挂载要指向本插件的界面, 插槽登记过, 图标在目录里, 每插槽有上限, 只给服务端插件", () => {
  assert.equal(typeof mount({}), "object");
  assert.match(String(mount({ slot: "sidebar.x" })), /没有插槽/);
  assert.match(String(mount({ view: "other.v" })), /contributes.views/);
  assert.match(String(mount({ icon: "skull" })), /UI_ICONS/);
  assert.match(String(mount({ title: "" })), /title/);
  const many = ["a", "b"].map((n) => ({ id: `${ID}.${n}`, slot: "plugin.detail", view: VIEW, title: n }));
  assert.match(String(parseManifest({ ...base, contributes: { views, mounts: many } })), /最多挂 1 个/);
  assert.match(String(parseManifest({ ...base, server: false, contributes: { views, mounts: [{ id: `${ID}.m`, slot: "app.page", view: VIEW, title: "t" }] } })), /server/);
});

test("按端: 早于插槽登记构建号的客户端算缺能力, 没登记的插槽 (host.detail) 都缺", () => {
  const m = mount({ slot: "overview.card", view: GLANCE }) as PluginManifest;
  assert.deepEqual(missingCaps(m, "web", 1).map((n) => n.name), ["overview.card"]);
  assert.deepEqual(missingCaps(m, "web", 999_999), []);
  const h = mount({ slot: "host.detail", view: GLANCE }) as PluginManifest;
  assert.deepEqual(missingCaps(h, "android", 999_999).map((n) => n.name), ["host.detail"]);
});

test("插槽子集: 总览卡片只收数字, 列表等, 行数与刷新有上限", () => {
  assert.deepEqual(checkSlotView("overview.card", recipes.glance({ stats: [ui.cell("降价", "3 项")], rows: [{ id: "a", title: "5090", value: "¥1" }], empty: "无", everySec: 30 })), [], "模板自己守规矩");
  assert.match(checkSlotView("overview.card", ui.view([ui.form("f", [], [ui.action("go", "去")])])).join(), /不收 form/);
  const rows = Array.from({ length: 6 }, (_, i) => ({ id: `r${i}`, title: `${i}` }));
  assert.match(checkSlotView("overview.card", ui.view([ui.list(rows.slice(0, 3)), ui.list(rows.slice(3))])).join(), /最多 5 行/, "多个列表合计");
  assert.match(checkSlotView("overview.card", ui.view([ui.list(rows)])).join(), /最多 5 行/);
  assert.match(checkSlotView("overview.card", ui.view([ui.stats([])], { refresh: { everySec: 10 } })).join(), /不能小于 60/);
  assert.deepEqual(checkSlotView("app.page", ui.view([ui.tabs([ui.tab("a", "全部", [ui.list(rows)])])])), []);
});

test("手搓告警: 带色 text 当提示, note 拼数字, 行上操作太多, 一两列表格, 连续 text 当列表", () => {
  const w = lintPluginView(
    ui.view([
      ui.text("登录失效", { tone: "danger" }),
      ui.list([{ id: "a", title: "5090", note: "历史最低 ¥12 · 目标 ¥10", actions: ["a", "b", "c", "d", "e", "f"].map((n) => ui.action(n, n)) }]),
      ui.table(["名", "值"], [["a", "1"]]),
      ui.text("1"),
      ui.text("2"),
      ui.text("3"),
    ]),
  ).join("\n");
  for (const re of [/\[loud-text\]/, /\[packed-note\]/, /\[row-actions\]/, /\[table-cols\]/, /\[text-list\]/]) assert.match(w, re);
  assert.deepEqual(lintPluginView(recipes.listPage({ rows: [{ id: "a", title: "5090", value: "¥1", facts: [ui.cell("史低", "¥1"), ui.cell("目标", "¥2")] }], empty: "无", status: [ui.kv([ui.cell("账号", "a1")])] })), []);
  assert.throws(() => expectView(ui.view([ui.text("x", { tone: "warning" })])), /banner/);
  assert.throws(() => expectView(ui.view([ui.form("f", [], [ui.action("go", "去")])]), { slot: "overview.card" }), /不收 form/);
  expectView(ui.view([ui.text("x", { tone: "warning" })]), { allow: [{ rule: "loud-text", why: "演示豁免" }] });
  assert.throws(() => expectView(ui.view([ui.text("x", { tone: "warning" })]), { allow: [{ rule: "loud-text", why: "" }] }), /理由/);
  const nested = lintPluginView(ui.view([ui.section("账号", [ui.text("出错了", { tone: "danger" })]), ui.tree([{ id: "g", title: "组", rows: [{ id: "r", title: "a", note: "史低 ¥1 · 目标 ¥2" }] }]), ui.actions(["tabAll", "tabHit", "tabOff"].map((n) => ui.action(n, n)))])).join("\n");
  for (const re of [/\[loud-text\] nodes\[0\]/, /\[packed-note\] nodes\[1\]/, /\[fake-nav\]/]) assert.match(nested, re);
  assert.deepEqual(lintPluginView(ui.view([ui.list([{ id: "r", title: "a", detail: [ui.text("上游出错", { tone: "danger", size: "s" })] }])])), [], "行详情里的出错说明可以带色");
});

async function slot(core: unknown, name: string, qs = "client=web&cb=999999", etag?: string) {
  const url = new URL(`https://hub.test/api/v1/plugin-slot/${name}?${qs}`);
  const r = SLOT_ROUTES.find((x) => x.method === "GET" && x.re.test(url.pathname))!;
  const req = new Request(url, etag ? { headers: { "if-none-match": etag } } : {});
  return r.handler({ req, url, params: r.re.exec(url.pathname)!.slice(1), who: { owner: true }, core } as never);
}

test("批量接口: 给本插槽全部挂载的界面, 带 ctx, 出错只坏一项, 同内容 304, 诊断记下告警", async () => {
  const seen: unknown[] = [];
  const def = {
    id: ID,
    create: () => ({}),
    views: {
      [VIEW]: { render: (_s: unknown, _u: string, _c: unknown, at?: unknown) => (seen.push(at), ui.view([ui.text("hi", { tone: "danger" })])) },
      [GLANCE]: { render: () => { throw new Error("上游挂了"); } },
    },
  };
  const manifest = { clients: ["web", "android"], contributes: { views, mounts: [{ id: `${ID}.p`, slot: "app.page", view: VIEW, title: "比价", icon: "tag" }, { id: `${ID}.q`, slot: "app.page", view: GLANCE, title: "坏的", order: 1 }] } };
  const w = hub({ [ID]: def }, [row(ID, manifest)], { [OWNER]: [ID] });
  const { CLIENT_CAPS } = await import("@hx-aioa/protocol");
  const was = CLIENT_CAPS.web.slots["app.page"];
  CLIENT_CAPS.web.slots["app.page"] = 1;
  try {
    const res = await slot(w.core, "app.page", `client=web&cb=999999&ctx=${encodeURIComponent(JSON.stringify({ path: "a/b", evil: "x" }))}`);
    const body = (await res.json()) as { items: { title: string; view$?: unknown; error?: string }[] };
    assert.deepEqual(body.items.map((i) => i.title), ["比价", "坏的"]);
    assert.ok(body.items[0]!.view$);
    assert.match(body.items[1]!.error!, /上游挂了/);
    assert.deepEqual(seen[0], { slot: "app.page", ctx: { path: "a/b" } }, "只给插槽登记过的 ctx 键");
    const again = await slot(w.core, "app.page", `client=web&cb=999999&ctx=${encodeURIComponent(JSON.stringify({ path: "a/b" }))}`, res.headers.get("etag")!);
    assert.equal(again.status, 304);
    const diag = SLOT_ROUTES.find((x) => x.re.test(`/api/v1/plugin-view-diag/${ID}`))!;
    const url = new URL(`https://hub.test/api/v1/plugin-view-diag/${ID}`);
    const d = (await (await diag.handler({ req: new Request(url), url, params: [ID], who: { owner: true }, core: w.core } as never)).json()) as { items: { lint: string[]; errors: string[] }[] };
    assert.ok(d.items.some((i) => i.lint.some((l) => /banner/.test(l))));
    assert.ok(d.items.some((i) => i.errors.some((l) => /上游挂了/.test(l))));
    const one = (await (await slot(w.core, "app.page", `client=web&cb=999999&only=${ID}.p`)).json()) as { items: { id: string }[] };
    assert.deepEqual(one.items.map((i) => i.id), [`${ID}.p`], "only= 只画要显示的");
    assert.deepEqual(((await (await slot(w.core, "app.page", "client=web&cb=999999&plugin=x.y")).json()) as { items: [] }).items, [], "plugin= 只要这个插件的");
    const { VIEW_ROUTES } = await import("../src/plugins/api-view");
    const vurl = new URL(`https://hub.test/api/v1/plugin-view/${ID}/${GLANCE}?slot=overview.card`);
    const vr = VIEW_ROUTES.find((x) => x.method === "GET" && x.re.test(vurl.pathname))!;
    await assert.rejects(() => vr.handler({ req: new Request(vurl), url: vurl, params: vr.re.exec(vurl.pathname)!.slice(1), who: { owner: true }, core: w.core } as never) as Promise<unknown>, /没有挂在这个插槽/);
    assert.deepEqual(await (await slot(w.core, "app.page", "client=android&cb=100")).json(), { slot: "app.page", items: [] }, "客户端构建号早于插槽登记的就不给");
  } finally {
    if (was === undefined) delete (CLIENT_CAPS.web.slots as Record<string, number>)["app.page"];
    else CLIENT_CAPS.web.slots["app.page"] = was;
  }
});
