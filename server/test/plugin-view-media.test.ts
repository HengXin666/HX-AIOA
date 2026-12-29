import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { applyViewPatch, checkPluginView, checkSlotView, checkViewPatch, downgradeReply, downgradeView, kitGaps, lintPluginView, parseViewFeats, UI_KIT, VIEW_FEATS, VIEW_NODE_TYPES, viewCacheKey, viewEtag, type PluginView, type ViewNode } from "@hx-aioa/protocol";
import { expectView } from "./expect-view";

// #2351 富节点与乐观补丁契约: 样例两端渲染 (u1 / u2) 共读, legacy 是宿主给旧端降级后的样子
const FX = JSON.parse(readFileSync(new URL("../../protocol/fixtures/plugin-view/media.json", import.meta.url), "utf8")) as { feats: string[]; view: PluginView; legacy: PluginView };
const ALL = parseViewFeats(VIEW_FEATS.join(","));
const NONE = parseViewFeats(null);
const one = (n: object) => checkPluginView({ v: 1, nodes: [n] }).join();
const hero = { t: "hero", title: "葬送的芙莉莲" };
const sheet = (nodes: object[]) => ({ t: "sheet", label: "选集", nodes });

test("样例合法, 写法干净, expectView 过; 新节点都登记了 Kit 件", () => {
  assert.deepEqual(checkPluginView(FX.view), []);
  assert.deepEqual(lintPluginView(FX.view), []);
  expectView(FX.view, { slot: "app.page" });
  assert.deepEqual(kitGaps(VIEW_NODE_TYPES), []);
  for (const [name, t] of [["KitHero", "hero"], ["KitRating", "rating"], ["KitSheet", "sheet"]] as const) assert.ok(UI_KIT.find((k) => k.name === name)?.nodes.includes(t));
  assert.deepEqual(FX.feats, [...VIEW_FEATS]);
});

test("旧端降级: 结果等于样例 legacy, 只含老节点与老字段, 仍合法; key 保留", () => {
  const old = downgradeView(FX.view, NONE);
  assert.deepEqual(old, FX.legacy);
  assert.deepEqual(checkPluginView(old), []);
  const json = JSON.stringify(old);
  for (const t of ["hero", "rating", "sheet"]) assert.ok(!json.includes(`"t":"${t}"`), t);
  for (const f of ["layout", "aux", "optimistic", "block", "stars", "count"]) assert.ok(!json.includes(`"${f}":`), f);
  assert.equal((old.nodes[0] as ViewNode).key, "head");
  assert.equal(old.nodes[2].t, "section");
});

test("新端带全部能力: 原样下发; 只带部分能力只降没带的", () => {
  assert.deepEqual(downgradeView(FX.view, ALL), FX.view);
  const part = downgradeView(FX.view, parseViewFeats("hero,rating,nope"));
  assert.equal(part.nodes[0].t, "hero");
  assert.equal(part.nodes[2].t, "section");
  assert.equal(parseViewFeats("hero,nope").size, 1);
});

test("坏样例: sheet 嵌 sheet, 弹层里的表单再收弹层, rating 超 max, optimistic 的 key 不存在, 都被拒", () => {
  assert.match(one(sheet([sheet([{ t: "text", text: "x" }])])), /弹层里不能再放 sheet/);
  assert.match(one(sheet([{ t: "section", nodes: [sheet([])] }])), /弹层里不能再放 sheet/);
  assert.match(one(sheet([{ t: "form", id: "f", fields: [], actions: [{ call: "a", label: "a" }], sheet: "打分" }])), /弹层里不能再收成弹层/);
  assert.equal(checkPluginView({ v: 1, nodes: [sheet([{ t: "grid", items: [] }]), sheet([{ t: "grid", items: [] }])] }).join(), "");
  assert.match(one({ t: "rating", score: 11 }), /score/);
  assert.match(one({ t: "rating", score: 4, max: 5, mine: 6 }), /mine/);
  assert.match(one({ t: "rating", score: 4, max: 11 }), /max/);
  assert.match(one({ ...hero, rating: { score: 10.5 } }), /score/);
  const act = { call: "watched", label: "看完", optimistic: [{ key: "missing", node: null }] };
  assert.match(one({ t: "actions", items: [act] }), /没有 key "missing"/);
  assert.match(one({ t: "actions", key: "a", items: [{ ...act, optimistic: [{ key: "a", node: { t: "text", text: "x" } }] }] }), /同一个 key/);
  assert.equal(one({ t: "actions", key: "a", items: [{ ...act, optimistic: [{ key: "a", node: { t: "text", key: "a", text: "x" } }] }] }), "");
  const inner = { t: "actions", items: [{ ...act, optimistic: [{ key: "s", node: { t: "sheet", key: "s", label: "选集", nodes: [] } }] }] };
  assert.equal(one({ t: "sheet", key: "s", label: "选集", nodes: [inner] }), "");
});

test("新字段的校验: 海报排法, 次按钮, 带数标签, 行封面与星级, 全宽按钮, cache", () => {
  const p = { id: "1", title: "x" };
  assert.match(one({ t: "posters", layout: "grid", items: [p] }), /layout/);
  assert.match(one({ t: "posters", items: [{ ...p, aux: { label: "选集" } }] }), /call/);
  assert.match(one({ t: "chips", items: [{ text: "悬疑", count: -1 }] }), /count/);
  assert.match(one({ t: "chips", items: [{ count: 3 }] }), /text/);
  assert.match(one({ t: "list", rows: [{ id: "r", title: "x", cover: { url: "http://a/b.jpg" } }] }), /cover/);
  assert.match(one({ t: "list", rows: [{ id: "r", title: "x", stars: { value: 6, max: 5 } }] }), /stars/);
  assert.match(one({ t: "actions", block: "yes", items: [] }), /block/);
  assert.match(one({ ...hero, cover: "http://x" }), /https/);
  assert.match(checkPluginView({ v: 1, nodes: [], cache: "no" }).join(), /cache/);
  assert.equal(checkPluginView({ v: 1, nodes: [], cache: false }).join(), "");
});

test("写法检查: hero 不在页首, 弹层只有一两句话, 乐观动作还写 pending", () => {
  const v = (nodes: object[]) => lintPluginView({ v: 1, nodes } as PluginView).join();
  assert.match(v([{ t: "text", text: "x" }, hero]), /hero-top/);
  assert.equal(v([{ t: "banner", tone: "danger", text: "登录失效" }, hero]), "");
  assert.match(v([sheet([{ t: "text", text: "x" }])]), /thin-sheet/);
  assert.match(v([{ t: "actions", key: "a", items: [{ call: "x", label: "x", pending: "标记中", optimistic: [{ key: "a", node: null }] }] }]), /optimistic-pending/);
});

test("乐观补丁: 补丁里的节点不算重复 key, 套用后只换目标; 回包 patch 里的乐观 key 可指向块外", () => {
  const act = FX.view.nodes[1] as Extract<ViewNode, { t: "actions" }>;
  const after = applyViewPatch(FX.view, act.items[0].optimistic!);
  assert.ok(after);
  assert.equal((after!.nodes[1] as Extract<ViewNode, { t: "actions" }>).items[0].label, "看完第 14 话");
  assert.equal(after!.nodes[0], FX.view.nodes[0]);
  assert.deepEqual(checkViewPatch([{ key: "next", node: act }]), []);
  const rows = (FX.view.nodes[5] as Extract<ViewNode, { t: "section" }>).nodes[0];
  assert.deepEqual(checkViewPatch([{ key: "watching", node: rows }]), []);
});

test("回包降级同样处理 view 与 patch", () => {
  const r = downgradeReply({ patch: [{ key: "eps-sheet", node: FX.view.nodes[2] }], view: FX.view, toast: "好了" }, NONE);
  assert.equal(r.patch![0].node!.t, "section");
  assert.deepEqual(r.view, FX.legacy);
  assert.equal(r.toast, "好了");
});

test("插槽子集查到弹层里面; 总览卡片不收新节点", () => {
  assert.match(checkSlotView("chat.message", { v: 1, nodes: [{ t: "section", nodes: [sheet([{ t: "grid", items: [] }])] }] } as PluginView).join(), /sheet/);
  assert.match(checkSlotView("overview.card", { v: 1, nodes: [hero] } as PluginView).join(), /hero/);
});

test("expectView 拦下旧端降级后超层数的界面", () => {
  const deep = { v: 1, nodes: [{ t: "section", nodes: [{ t: "section", nodes: [{ t: "section", nodes: [{ t: "rating", score: 7, action: { call: "rate", label: "打分" } }] }] }] }] } as PluginView;
  assert.deepEqual(checkPluginView(deep), []);
  assert.throws(() => expectView(deep), /旧客户端降级后/);
});

test("缓存键与 ETag: 两端同算法, ctx 键序无关, 账号不同不同键", () => {
  assert.equal(viewCacheKey("u", "p", "v", "app.page", { b: "2", a: "1" }), viewCacheKey("u", "p", "v", "app.page", { a: "1", b: "2" }));
  assert.notEqual(viewCacheKey("u", "p", "v"), viewCacheKey("u2", "p", "v"));
  assert.equal(viewCacheKey("u", "p", "v"), '["u","p","v","",[]]');
  assert.equal(viewEtag(""), (0x811c9dc5).toString(36));
  assert.notEqual(viewEtag(JSON.stringify(FX.view)), viewEtag(JSON.stringify(FX.legacy)));
});
