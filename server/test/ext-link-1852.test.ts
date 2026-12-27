import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { EXT_LINK_LOOK_DEFAULT, EXT_LINK_LOOKS, EXT_LINK_RULES, extLinkHostHint, extLinkOf, extLinkTitle, type ExtLinkRule } from "@hx-aioa/protocol";

// #1852: 外部链接胶囊的站点规则, 全在本机算; 例子与安卓 kit ExtLink.kt 的单测同一份 (protocol/src/v1/ext-link.cases.json)
type Case = { url: string; kind: string; short: string; sub?: string; key?: string };
const C = JSON.parse(readFileSync(new URL("../../protocol/src/v1/ext-link.cases.json", import.meta.url), "utf8")) as { self: string[]; cases: Case[]; none: string[]; hints: { href: string; label?: string; hint?: string }[]; raw: string[] };

test("规则表: 每条例子拆出的种类, 短名, 补充, 本机标题键", () => {
  for (const c of C.cases) {
    const x = extLinkOf(c.url, C.self);
    assert.ok(x, c.url);
    assert.equal(x.kind, c.kind, c.url);
    assert.equal(x.short, c.short, c.url);
    assert.equal(x.sub, c.sub, c.url);
    assert.equal(x.key, c.key, c.url);
    assert.equal(x.url, c.url, "原 URL 不改");
  }
});

test("不认: 非 http(s) 与不是链接的", () => {
  for (const s of C.none) assert.equal(extLinkOf(s, C.self), null, s);
});

test("本站群与议题: 只认本站域名, 带号的是议题", () => {
  assert.equal(extLinkOf("https://aioa.woa.qzz.io/#/chat/100008/topic/25978", C.self)?.topic, 25978);
  assert.equal(extLinkOf("https://aioa.woa.qzz.io/#/chat/100008", C.self)?.room, "100008");
  assert.equal(extLinkOf("https://aioa.woa.qzz.io/#/chat/100008", [])?.kind, "web");
});

test("规则表是切面: 插件往前插一条能盖住内置", () => {
  const mine: ExtLinkRule = { id: "x", match: (u) => (u.hostname === "github.com" ? { url: u.href, kind: "web", short: "插件盖的", host: u.hostname, path: u.pathname } : null) };
  assert.equal(extLinkOf("https://github.com/HengXin666/HX-AIOA/pull/1836", [], [mine, ...EXT_LINK_RULES])?.short, "插件盖的");
});

test("版式与标题: 默认胶囊, 四种同安卓; 标题去前缀并省略", () => {
  assert.equal(EXT_LINK_LOOK_DEFAULT, "pill");
  assert.deepEqual([...EXT_LINK_LOOKS], ["pill", "compact", "link", "raw"]);
  assert.equal(extLinkTitle("feat(prompts): 设置里可选特化模型, B 模型只重写一步, 加关联面门禁"), "设置里可选特化模型, B 模型只重…");
});

test("#1991 灰字真实域名: 带链接文字或文档站才给, 本站群与议题不给", () => {
  for (const h of C.hints) {
    const x = extLinkOf(h.href, C.self);
    assert.ok(x, h.href);
    assert.equal(extLinkHostHint(x, h.label), h.hint, `${h.href} [${h.label ?? ""}]`);
  }
});

test("#1991 url 保留原文: 大小写, 中文路径, user@ 都不改 (复制与打开用它)", () => {
  for (const r of C.raw) assert.equal(extLinkOf(r, C.self)?.url, r, r);
});
