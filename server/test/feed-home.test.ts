import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { applyFeedSignal, feedGroupPeek, feedHeadsOf, feedHome, feedHomeChipText, feedHomeIsNew, feedHomeLine, feedHomeOverview, feedHomeSince, feedRelStrength, parseFeed, parseFeedSignalWrite, type FeedData, type FeedHomeEntry, type FeedTag } from "@hx-aioa/protocol";

// #732 首屏按事分组: 样例与 Web ?mock=feed&ch=home, 安卓 FeedHomeTest 同一份
type ExpGroup = { id: string; goal: string; kind: string; keys: string[]; fresh: number; line: string; slots: string[]; moved: string[]; peek: string[]; rest: string[] };
type Case = { name: string; wrong: string[]; moved: string[]; noHeads?: boolean; expect: { total: number; fresh: number; interrupts: string[]; groups: ExpGroup[]; aside: string[]; newKeys: string[]; head: string; overview: string[] } };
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

test("feed-home: 分组, 组头, 占位, 每组露几张, 新条目, 顶上概览与样例 expect 一致", () => {
  for (const c of FX.cases) {
    const heads = c.noHeads ? new Map<string, string>() : feedHeadsOf(batches.map((f) => f.heads));
    const wrong = new Set(c.wrong);
    const moved = new Set(c.moved);
    const h = feedHome(entries, { since: SINCE, heads, relWrong: (k) => wrong.has(k), moved: (k) => moved.has(k) });
    const got = {
      total: h.total,
      fresh: h.fresh,
      interrupts: h.interrupts.map((e) => e.key),
      groups: h.groups.map((g) => {
        const p = feedGroupPeek(g, false);
        return {
          id: g.id,
          goal: g.goal,
          kind: g.kind,
          keys: g.items.map((e) => e.key),
          fresh: g.fresh,
          line: feedHomeLine(g),
          slots: g.slots.map((s) => s.it.key),
          moved: g.slots.filter((s) => s.moved).map((s) => s.it.key),
          peek: p.shown.map((s) => s.it.key),
          rest: p.rest.map((e) => e.key),
        };
      }),
      aside: h.aside.map((e) => e.key),
      newKeys: entries.filter((e) => feedHomeIsNew(h.since, e.ts)).map((e) => e.key),
      head: feedHomeSince(h, "12-16 22:40"),
      overview: feedHomeOverview(h).map(feedHomeChipText),
    };
    assert.deepEqual(got, c.expect, c.name);
    // 概览各格的新条数加起来等于顶上的 "新增 N 条" (r1 评审: 分项和总数对不上)
    assert.equal(feedHomeOverview(h).reduce((n, x) => n + x.fresh, 0), h.fresh, c.name);
    assert.deepEqual(feedGroupPeek(h.groups[0]!, true).shown, h.groups[0]!.slots, c.name);
  }
});

test("feed-home: 强弱由依据推出, 没有强关联时不分组, 第一次打开写共 N 条", () => {
  const hynix = entries.find((e) => e.key === "news:hynix-hbm")!;
  assert.equal(feedRelStrength(hynix.rel!), "weak");
  assert.equal(feedRelStrength(entries.find((e) => e.key === "gh:ntfy")!.rel!), "strong");
  const flat = feedHome(entries.filter((e) => !e.rel || e.key === "news:hynix-hbm"), { since: 0 });
  assert.equal(flat.groups.length, 0);
  assert.deepEqual(feedHomeOverview(flat), []);
  assert.equal(feedHomeSince(flat, "x"), `共 ${flat.total} 条`);
  assert.ok(entries.every((e) => !feedHomeIsNew(0, e.ts)), "第一次打开不标新");
  const flatAlert = feedHome(entries.filter((e) => !e.rel || e.key === "news:hynix-hbm" || e.key === "cf:quota"), { since: 0 });
  assert.deepEqual(feedHomeOverview(flatAlert).map(feedHomeChipText), ["要你处理 1", `其他 ${flatAlert.total - 1}`]);
  assert.equal(feedHomeSince(flatAlert, "x"), `共 ${flatAlert.total} 条：`);
  const quiet = feedHome(entries, { since: FX.base });
  assert.equal(feedHomeSince(quiet, "12-17 00:00"), `上次打开 12-17 00:00 之后没有新的, 共 ${quiet.total} 条`);
  assert.ok(feedHomeOverview(quiet).every((x) => feedHomeChipText(x) === x.label), "没有新的时概览只写名字");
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
