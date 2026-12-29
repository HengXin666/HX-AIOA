import assert from "node:assert/strict";
import { test } from "node:test";
import { checkPluginView, parseManifest, type Space } from "@hx-aioa/protocol";
import { BOB, OWNER, hub, row } from "./sdk-fixture";

// 插件界面 (#209): 服务端插件拼界面, 宿主校验后下发, 动作只回到插件自己的 act
const { VIEW_ROUTES } = await import("../src/plugins/api-view");
const { ApiFail } = await import("../src/http");
const { ui } = await import("../src/plugins/sdk/view");
const { spaceFor } = await import("../src/plugins/client");

const ID = "demo.board";
const VIEW = `${ID}.main`;
const VIEWS = { contributes: { views: [{ id: VIEW, title: "看板", legacy: "old_board" }] } };
const owner = { owner: true };
const bob = { owner: false, key: { id: "member:b", scopes: [] }, member: { user: { id: BOB, role: "member" }, session: "" } };

async function call(core: unknown, who: unknown, method: string, view: string, body?: unknown, q = "") {
  const url = new URL(`https://hub.test/api/v1/plugin-view/${ID}/${encodeURIComponent(view)}${q}`);
  const r = VIEW_ROUTES.find((x) => x.method === method && x.re.test(url.pathname))!;
  const req = new Request(url, { method, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
  try {
    const res = await r.handler({ req, url, params: r.re.exec(url.pathname)!.slice(1), who, core } as never);
    return { status: res.status, body: (await res.json()) as Record<string, any> };
  } catch (e) {
    if (e instanceof ApiFail) return { status: e.status, body: { error: e.message } };
    throw e;
  }
}

function world(bad = false) {
  const seen: unknown[] = [];
  const def = {
    id: ID,
    create: () => ({ n: 0 }),
    views: {
      [VIEW]: {
        render: (svc: { n: number }, uid: string) => ui.view([ui.text(`${uid}:${svc.n}`), ui.form("f", [{ name: "phone", label: "手机号", type: "phone" }], [ui.action("send", "发")])], { refresh: { data: true } }),
        act: (svc: { n: number }, uid: string, call: string, args: unknown) => {
          seen.push({ uid, call, args });
          svc.n += 1;
          if (call === "bad") return { view: bad ? ({ v: 1, nodes: [{ t: "nope" }] } as never) : undefined };
          if (call === "patch") return { toast: "换了", patch: [ui.patch("line", ui.text("新"))] };
          return call === "toast" ? { toast: "好了" } : undefined;
        },
        calls: ["send", "toast", "bad", "patch", "x", "ep.*"],
      },
    },
  };
  return { ...hub({ [ID]: def }, [row(ID, VIEWS)], { [OWNER]: [ID] }), seen };
}

test("界面校验: 合法的过, 未知节点, 非 https 图片, 超深嵌套都报出来", () => {
  assert.deepEqual(checkPluginView(ui.view([ui.section("甲", [ui.stats([{ label: "今日", value: "3 / 100" }]), ui.progress(2, 5, { live: true })])])), []);
  assert.match(checkPluginView({ v: 1, nodes: [{ t: "html", html: "<b>" }] }).join(), /未知节点/);
  assert.deepEqual(checkPluginView(ui.view([ui.section("账号", [ui.kv([{ label: "今日", value: "3 / 100" }])], { summary: "a1 在用", fold: true })])), []);
  assert.match(checkPluginView({ v: 1, nodes: [{ t: "section", fold: true, nodes: [] }] }).join(), /要有 title/);
  assert.match(checkPluginView({ v: 1, nodes: [{ t: "section", title: "甲", fold: "yes", nodes: [] }] }).join(), /fold 只能是布尔/);
  assert.match(checkPluginView(ui.view([ui.image("http://x/a.png")])).join(), /https/);
  const deep = ui.view([ui.section("1", [ui.section("2", [ui.section("3", [ui.section("4", [ui.text("x")])])])])]);
  assert.match(checkPluginView(deep).join(), /嵌套/);
  assert.match(checkPluginView({ v: 2, nodes: [] }).join(), /v: 1/);
  const leaf = { id: "r", title: "5090", value: "¥1" };
  const g = (id: string, children?: unknown[]) => ({ id, title: id, summary: [{ label: "最低", value: "¥1" }], ...(children ? { children } : { rows: [leaf] }) });
  assert.deepEqual(checkPluginView(ui.view([ui.tree([g("显卡", [g("RTX 50", [g("5090")])]) as never])])), [], "分组树");
  let deepTree: unknown = g("7");
  for (let i = 6; i >= 1; i--) deepTree = g(String(i), [deepTree]);
  assert.match(checkPluginView(ui.view([ui.tree([deepTree as never])])).join(), /树超过/);
  assert.match(checkPluginView(ui.view([ui.tree([{ id: "", title: "x" }])])).join(), /树节点/);
  assert.match(checkPluginView(ui.view([ui.list([{ id: "a", title: "t", links: [{ label: "x", url: "javascript:alert(1)" }] }])])).join(), /http/);
});

test("清单: views 只给服务端插件, 面板里的 plugin_view 只能指向自己声明的界面, legacy 不能是现有组件类型", () => {
  const base = { id: ID, name: "n", summary: "s", version: "1.0.0", readme: "README.md", prompt: "prompt.md", group: { title: "甲" }, api: "2", engines: { aioa: "^2" } };
  const panel = (view: string) => ({ id: "p", title: "看板", refresh: { mode: "push" }, items: [{ id: "v", type: "plugin_view", props: { view } }] });
  assert.match(String(parseManifest({ ...base, contributes: { views: [{ id: VIEW }] } })), /服务端/);
  assert.equal(typeof parseManifest({ ...base, server: true, contributes: { views: [{ id: VIEW }], widgets: [{ id: `${ID}.w`, panel: panel(VIEW) }] } }), "object");
  assert.match(String(parseManifest({ ...base, server: true, contributes: { views: [{ id: VIEW }], widgets: [{ id: `${ID}.w`, panel: panel("x.y") }] } })), /props.view/);
  assert.match(String(parseManifest({ ...base, server: true, contributes: { views: [{ id: VIEW, legacy: "list" }] } })), /legacy/);
});

test("取界面: 启用了的账号拿到插件按自己账号画的界面; 没启用或没声明的 404", async () => {
  const w = world();
  const r = await call(w.core, owner, "GET", VIEW);
  assert.equal(r.status, 200);
  assert.equal(r.body.nodes[0].text, `${OWNER}:0`);
  assert.equal((await call(w.core, bob, "GET", VIEW)).status, 404, "子号自己没启用");
  w.kernel.setEnabled(BOB, ID, true);
  assert.equal((await call(w.core, bob, "GET", VIEW)).body.nodes[0].text, `${BOB}:0`, "按调用者自己的账号");
  assert.equal((await call(w.core, owner, "GET", `${ID}.nope`)).status, 404);
});

test("动作: 表单值与动作参数一起交给插件 (参数优先), 没回界面就重画; 插件给错的界面报 500", async () => {
  const w = world(true);
  const r = await call(w.core, owner, "POST", VIEW, { call: "send", args: { phone: "1" }, form: { phone: "138", code: "1234" } });
  assert.equal(r.status, 200);
  assert.deepEqual(w.seen[0], { uid: OWNER, call: "send", args: { phone: "1", code: "1234" } });
  assert.equal(r.body.view.nodes[0].text, `${OWNER}:1`, "重画后的界面");
  assert.equal((await call(w.core, owner, "POST", VIEW, { call: "toast" })).body.toast, "好了");
  assert.equal((await call(w.core, owner, "POST", VIEW, { call: "bad" })).status, 500);
  assert.equal((await call(w.core, owner, "POST", VIEW, { call: "" })).status, 400);
  assert.equal((await call(w.core, owner, "POST", VIEW, { call: "x", form: { o: { a: 1 } } })).status, 400, "表单值只能是标量");
});

test("动作契约 (#2272): 界面 calls 里没列的动作回 400 带中文原因, 不进插件也不重画; 前缀一族照收", async () => {
  const w = world();
  const r = await call(w.core, owner, "POST", VIEW, { call: "nope" });
  assert.equal(r.status, 400);
  assert.equal(r.body.error, "这个按钮的动作没有实现: nope");
  assert.equal(w.seen.length, 0, "没声明的动作不交给插件");
  const ep = await call(w.core, owner, "POST", VIEW, { call: "ep.mark", args: { ep: 3 } });
  assert.equal(ep.status, 200);
  assert.deepEqual(w.seen[0], { uid: OWNER, call: "ep.mark", args: { ep: 3 } });
  assert.equal((await call(w.core, owner, "POST", VIEW, { call: "ep" })).status, 400, "前缀一族不含前缀本身");
  assert.equal((await call(w.core, owner, "POST", VIEW, { call: "epx" })).status, 400);
});

test("动作契约: 不写 act 的界面不收任何动作, 单独一个 * 不算全收", async () => {
  const bare = (views: Record<string, unknown>) => hub({ [ID]: { id: ID, create: () => ({}), views } }, [row(ID, VIEWS)], { [OWNER]: [ID] });
  const none = bare({ [VIEW]: { render: () => ui.view([ui.text("x")]) } });
  assert.equal((await call(none.core, owner, "POST", VIEW, { call: "send" })).status, 400);
  const star = bare({ [VIEW]: { render: () => ui.view([ui.text("x")]), act: () => ({ toast: "收了" }), calls: ["*"] } });
  assert.equal((await call(star.core, owner, "POST", VIEW, { call: "send" })).status, 400);
});

test("存量工作台: 插件界面声明 legacy 后, 旧组件类型按这个界面显示", () => {
  const w = world();
  const space = { id: "s", title: "s", panels: [{ id: "p", title: "p", refresh: { mode: "push" }, items: [{ id: "i", type: "old_board", props: { limit: 5 } }] }] } as unknown as Space;
  const out = spaceFor(w.core as never, space, { kind: "web" })!;
  assert.deepEqual(out.panels[0]!.items[0], { id: "i", type: "plugin_view", props: { limit: 5, plugin: ID, view: VIEW } });
});

test("存量工作台: 界面已在插件自己的组件空间里时, 旧组件直接拿掉, 拿空的面板与工作台不给", () => {
  const panel = { id: "w", title: "看板", refresh: { mode: "push" }, items: [{ id: "v", type: "plugin_view", props: { view: VIEW } }] };
  const both = { contributes: { views: [{ id: VIEW, title: "看板", legacy: "old_board" }], widgets: [{ id: `${ID}.w`, title: "看板", panel }] } };
  const w = hub({ [ID]: { id: ID, create: () => ({}), views: { [VIEW]: { render: () => ui.view([]), act: () => undefined } } } }, [row(ID, both)], { [OWNER]: [ID] });
  const p = (id: string, types: string[]) => ({ id, title: id, refresh: { mode: "push" }, items: types.map((t, i) => ({ id: `${id}${i}`, type: t })) });
  const only = { id: "s", title: "s", panels: [p("a", ["old_board"])] } as unknown as Space;
  assert.equal(spaceFor(w.core as never, only, { kind: "web" }), null, "整个工作台只有旧看板");
  const mixed = { id: "s", title: "s", panels: [p("a", ["old_board"]), p("b", ["report", "old_board"]), p("c", [])] } as unknown as Space;
  const out = spaceFor(w.core as never, mixed, { kind: "web" })!;
  assert.deepEqual(out.panels.map((x) => [x.id, x.items.map((it) => it.type)]), [["b", ["report"]], ["c", []]]);
});

test("界面的 kpi: 至多 4 格, delta 与 spark 照行的规则校验 (#426)", () => {
  const ok = { v: 1, nodes: [], kpi: [{ label: "最低价", value: "¥1999", delta: { text: "↓ ¥100", tone: "success" }, spark: [1, 2, 3] }] };
  assert.deepEqual(checkPluginView(ok), []);
  const many = { v: 1, nodes: [], kpi: Array.from({ length: 5 }, () => ({ label: "x", value: "1" })) };
  assert.ok(checkPluginView(many).some((e) => e.includes("kpi 是 1 到 4")));
  const bad = { v: 1, nodes: [], kpi: [{ label: "x", delta: "↓", spark: ["a"] }] };
  const errs = checkPluginView(bad);
  assert.ok(errs.some((e) => e.includes("delta")) && errs.some((e) => e.includes("spark")), errs.join(" | "));
});

test("回包 patch 只给声明 ?patch=1 的客户端, 旧端拿到整份界面", async () => {
  const w = world();
  const old = (await call(w.core, owner, "POST", VIEW, { call: "patch" })).body;
  assert.equal(old.patch, undefined);
  assert.equal(old.toast, "换了");
  assert.match(JSON.stringify(old.view), /"text":"u-owner:1"/);
  const neu = (await call(w.core, owner, "POST", VIEW, { call: "patch" }, "?patch=1")).body;
  assert.equal(neu.view, undefined);
  assert.deepEqual(neu.patch, [{ key: "line", node: { t: "text", text: "新", key: "line" } }]);
});

test("取界面带 ETag (#2351 u3): 没变回 304 不带回包, 数据变了换新 ETag", async () => {
  const w = world();
  const url = new URL(`https://hub.test/api/v1/plugin-view/${ID}/${encodeURIComponent(VIEW)}`);
  const r = VIEW_ROUTES.find((x) => x.method === "GET" && x.re.test(url.pathname))!;
  const get = (h: Record<string, string> = {}) => r.handler({ req: new Request(url, { headers: h }), url, params: r.re.exec(url.pathname)!.slice(1), who: owner, core: w.core } as never);
  const a = await get();
  const tag = a.headers.get("ETag");
  assert.equal(a.status, 200);
  assert.ok(tag, "首次取带 ETag");
  const b = await get({ "If-None-Match": tag! });
  assert.equal(b.status, 304, "没变回 304");
  assert.equal(await b.text(), "", "304 不带回包");
  await call(w.core, owner, "POST", VIEW, { call: "x" });
  const c = await get({ "If-None-Match": tag! });
  assert.equal(c.status, 200, "插件数据变了照常回界面");
  assert.notEqual(c.headers.get("ETag"), tag);
});
