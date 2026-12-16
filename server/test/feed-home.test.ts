import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { applyFeedSignal, feedHeadsOf, feedHome, feedHomeCounts, feedHomeLine, feedHomeSince, feedRelStrength, parseFeed, parseFeedSignalWrite, type FeedData, type FeedHomeEntry, type FeedTag } from "@hx-aioa/protocol";

// #732 首屏按事分组: 样例与 Web ?mock=feed&ch=home, 安卓 FeedHomeTest 同一份
type Case = { name: string; wrong: string[]; noHeads?: boolean; expect: { total: number; fresh: number; interrupts: string[]; groups: { goal: string; kind: string; keys: string[]; fresh: number; line: string }[]; aside: string[]; counts: string[] } };
type Fixture = { base: number; sinceMin: number; tags: FeedTag[]; feeds: (FeedData & { agoMin: number })[]; cases: Case[] };
const FX = JSON.parse(readFileSync(new URL("../../protocol/fixtures/feed/home.json", import.meta.url), "utf8")) as Fixture;
const MIN = 60_000;
const SINCE = FX.base - FX.sinceMin * MIN;
// 两端信息流的顺序: 新推送在前, 同一批按推送顺序
const batches = [...FX.feeds].sort((a, b) => a.agoMin - b.agoMin);
const entries: FeedHomeEntry[] = batches.flatMap((f) => f.items.map((it) => ({ ...it, key: it.id!, ts: FX.base - f.agoMin * MIN })));

test("feed-home: 样例条目都过 parseFeed, rel 与 heads 原样保留", () => {
  for (const f of FX.feeds) {
    const r = parseFeed(f);
    assert.ok(typeof r !== "string", String(r));
    assert.deepEqual(r.items.map((it) => it.rel), f.items.map((it) => it.rel));
    assert.deepEqual(r.heads, f.heads);
  }
});

test("feed-home: 分组, 组头, 顶上计数与样例 expect 一致", () => {
  for (const c of FX.cases) {
    const heads = c.noHeads ? new Map<string, string>() : feedHeadsOf(batches.map((f) => f.heads));
    const wrong = new Set(c.wrong);
    const h = feedHome(entries, { since: SINCE, heads, relWrong: (k) => wrong.has(k) });
    const got = {
      total: h.total,
      fresh: h.fresh,
      interrupts: h.interrupts.map((e) => e.key),
      groups: h.groups.map((g) => ({ goal: g.goal, kind: g.kind, keys: g.items.map((e) => e.key), fresh: g.fresh, line: feedHomeLine(g) })),
      aside: h.aside.map((e) => e.key),
      counts: feedHomeCounts(h),
    };
    assert.deepEqual(got, c.expect, c.name);
  }
});

test("feed-home: 强弱由依据推出, 没有强关联时不分组, 第一次打开写共 N 条", () => {
  const hynix = entries.find((e) => e.key === "news:hynix-hbm")!;
  assert.equal(feedRelStrength(hynix.rel!), "weak");
  assert.equal(feedRelStrength(entries.find((e) => e.key === "gh:ntfy")!.rel!), "strong");
  const flat = feedHome(entries.filter((e) => !e.rel || e.key === "news:hynix-hbm"), { since: 0 });
  assert.equal(flat.groups.length, 0);
  assert.deepEqual(feedHomeCounts(flat), []);
  assert.equal(feedHomeSince(flat, "x"), `共 ${flat.total} 条`);
  assert.equal(feedHomeSince(feedHome(entries, { since: SINCE }), "12-16 22:40"), "上次打开 12-16 22:40 之后新增 7 条");
});

test("feed-home: rel 与 heads 校验", () => {
  const one = (rel: unknown) => parseFeed({ items: [{ title: "x", rel }] });
  const ok = { goal: "HX-AIOA", kind: "project", because: "同题", basis: [{ kind: "src", label: "README" }] };
  assert.equal(typeof one(ok), "object");
  for (const bad of [
    { ...ok, kind: "team" },
    { ...ok, goal: "" },
    { ...ok, because: "x".repeat(201) },
    { ...ok, basis: [] },
    { ...ok, basis: Array(5).fill(ok.basis[0]) },
    { ...ok, basis: [{ kind: "web", label: "x" }] },
    { ...ok, basis: [{ kind: "src", label: "x", url: "javascript:alert(1)" }] },
  ])
    assert.equal(typeof one(bad), "string", JSON.stringify(bad).slice(0, 80));
  assert.equal(typeof parseFeed({ items: [{ title: "x" }], heads: [{ goal: "a" }] }), "string");
  assert.equal(typeof parseFeed({ items: [{ title: "x" }], heads: [{ goal: "a", text: "b" }] }), "object");
});

test("feed-home: 关联错了信号与有用 / 噪音互不影响, 可撤回", () => {
  const w = parseFeedSignalWrite({ patches: [{ group: "g", item: "k", rel: "wrong" }] });
  assert.ok(typeof w !== "string");
  const a = applyFeedSignal({ label: "useful" }, w.patches[0]!, 1);
  assert.deepEqual(a, { label: "useful", rel: "wrong" });
  assert.deepEqual(applyFeedSignal(a, { group: "g", item: "k", rel: null }, 2), { label: "useful" });
  assert.equal(typeof parseFeedSignalWrite({ patches: [{ group: "g", item: "k", rel: "right" }] }), "string");
});
