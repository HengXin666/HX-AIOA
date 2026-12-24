import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { CLIENT_CAPS, SLOTS, missingCaps, type GithubFootprint, type GithubTrendResult, type PluginManifest, type PluginView } from "@hx-aioa/protocol";
import manifest from "../../plugins/hengxin666.github/plugin.json";
import { FOOTPRINT_VIEW, FOOT_MAX, FOOT_SHOWN, footDate, renderFootprint } from "../src/github/footprint-view";
import type { GithubService } from "../src/github/service";
import { expectView } from "./expect-view";

// #1196 (H9): GitHub 页的足迹由服务端出, 挂 res.detail; 两端不再手写 (Web gh/Footprint.tsx, 安卓 FootprintSection)。样例 JSON 给 Web ?pvmock&ghf 与安卓 PluginViewGhFootTest 截图
const FX_URL = new URL("../../protocol/fixtures/plugin-view/github-footprint.json", import.meta.url);
const AT = Date.UTC(2026, 11, 20);
const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 24, 8);
const foot = (i: number, more: Partial<GithubFootprint> = {}): GithubFootprint => ({ repo: `HengXin666/repo-${i}`, url: `https://github.com/HengXin666/repo-${i}`, at: AT - i * DAY, ...more });
const created = [foot(0, { description: "HX-AIOA 的界面组件库", stars: 12 }), foot(1, { fork: true, parent: "pingdotgg/t3code" }), foot(2, { private: true }), ...Array.from({ length: 9 }, (_, i) => foot(3 + i))];
const starred = Array.from({ length: 24 }, (_, i) => ({ ...foot(i), repo: `octo/lib-${i}`, url: `https://github.com/octo/lib-${i}`, stars: 1000 - i * 10 }));
const DATA: GithubTrendResult = { login: "HengXin666", days: { points: [], received: 0 }, weeks: { points: [], received: 0 }, created, starred, backfill: { done: true } };
const svcOf = (body: GithubTrendResult) => ({ of: () => ({ trend: async () => ({ body, tag: "t" }) }) }) as unknown as GithubService;

test("足迹: 新建仓库 / Star 两页, 先露 8 行其余收起, 一页至多 20 行多的链到 GitHub; fork 写上游", async () => {
  const v = await renderFootprint(svcOf(DATA), "u1", "UTC", NOW);
  expectView(v, { slot: "res.detail" });
  assert.deepEqual(v.refresh, { data: true });
  const tabs = v.nodes[0]!;
  assert.ok(tabs.t === "tabs");
  assert.deepEqual(tabs.items.map((p) => [p.title, p.badge]), [["新建仓库", "12"], ["Star", "24"]]);
  const mine = tabs.items[0]!.nodes;
  assert.ok(mine[0]!.t === "list" && mine[0]!.rows.length === FOOT_SHOWN);
  assert.equal(mine[0]!.rows[1]!.subtitle, "fork 自 pingdotgg/t3code");
  assert.equal(mine[0]!.rows[0]!.value, "★ 12 · 12-20");
  assert.equal(footDate(Date.UTC(2025, 10, 26), "Asia/Shanghai", NOW), "2025-11-26");
  assert.ok(mine[1]!.t === "section" && mine[1]!.fold && mine[1]!.title === "再显示 4 个");
  const star = tabs.items[1]!.nodes;
  assert.ok(star.at(-1)!.t === "link" && star.at(-1)!.t === "link");
  const shown = star.flatMap((n) => (n.t === "list" ? n.rows : n.t === "section" ? n.nodes.flatMap((x) => (x.t === "list" ? x.rows : [])) : []));
  assert.equal(shown.length, FOOT_MAX);
});

test("足迹: 没新建过停在 Star 页, 都没有写一句; 样例 JSON 与单测同出", async () => {
  const onlyStar = await renderFootprint(svcOf({ ...DATA, created: [] }), "u1", "UTC", NOW);
  assert.ok(onlyStar.nodes[0]!.t === "tabs" && onlyStar.nodes[0]!.items[0]!.id === "star");
  const none = await renderFootprint(svcOf({ ...DATA, created: [], starred: [] }), "u1", "UTC", NOW);
  assert.equal(none.nodes[0]!.t, "empty");
  const data = await renderFootprint(svcOf(DATA), "u1", "UTC", NOW);
  const fx = { _: "#1196 足迹界面样例 (server/test/github-footprint-view.test.ts 出的真界面, GH_FX=1 重新生成); Web ?pvmock&ghf 与安卓 PluginViewGhFootTest 截图用", data, none };
  if (process.env.GH_FX) writeFileSync(FX_URL, `${JSON.stringify(fx, null, 1)}\n`);
  const saved = JSON.parse(readFileSync(FX_URL, "utf8")) as Record<string, PluginView>;
  assert.deepEqual(saved.data, fx.data);
  assert.deepEqual(saved.none, fx.none);
});

test("插槽 res.detail 登记了两端构建号; 清单把足迹挂在这里, 两端清单最低构建号跟着升", () => {
  assert.equal(SLOTS["res.detail"].frame, "block");
  assert.ok(2 * FOOT_MAX <= SLOTS["res.detail"].maxRows);
  assert.ok(manifest.contributes.mounts.some((x) => x.slot === "res.detail" && x.view === FOOTPRINT_VIEW));
  const pm = manifest as unknown as PluginManifest;
  assert.deepEqual(missingCaps(pm, "android", Number(manifest.engines.android.slice(2))), []);
  assert.equal(manifest.engines.web, `>=${Math.max(...manifest.contributes.mounts.filter((x) => !("host" in x)).map((x) => CLIENT_CAPS.web.slots[x.slot as keyof typeof CLIENT_CAPS.web.slots] ?? 0))}`, "Web 最低构建号 = 清单用到的插槽里最晚登记的 (挂 host 的原生页不算, 同 missingCaps)");
});
