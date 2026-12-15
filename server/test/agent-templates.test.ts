import assert from "node:assert/strict";
import { test } from "node:test";
import { AGENT_TEMPLATES_MAX, DEFAULT_TEMPLATES, TEMPLATE_VAR_ROOM, feedOfReply, parseFeed, parseTemplates, templateRoute, templateTask, templateValues, templatesFor, templatesOf } from "@hx-aioa/protocol";
import FILE from "../../protocol/src/v1/agent-templates.json";

// 任务模板 (#705): 配置文件 protocol/src/v1/agent-templates.json 是唯一数据, 协议只校验与取用
const NAMES = ["羊毛优惠", "每日简报", "盯动态", "到货提醒", "依赖更新", "持仓跟踪"];
const NAME_SHORT = 6;
const good = () => structuredClone(FILE.templates) as Record<string, unknown>[];

test("仓库自带的模板: 文件整份过校验, 顺序即显示顺序, 名字短, 示例标明演示且链接只用 example.com", () => {
  assert.equal(typeof parseTemplates(FILE.templates), "object", String(parseTemplates(FILE.templates)));
  assert.deepEqual(DEFAULT_TEMPLATES.map((t) => t.name), NAMES);
  for (const t of DEFAULT_TEMPLATES) {
    assert.ok([...t.name].length <= NAME_SHORT, `${t.name} 太长`);
    assert.match(t.sample.source ?? "", /^示例/, `${t.id} 的示例来源要标明示例`);
    for (const it of t.sample.items) {
      assert.match(it.summary ?? "", /示例数据/, `${t.id} 的示例条目要写明是示例数据`);
      for (const u of [it.url, ...(it.links ?? []).map((l) => l.url)].filter(Boolean)) assert.match(u!, /^https:\/\/example\.com\//, `${t.id} 的链接只用 example.com`);
    }
  }
});

test("parseTemplates 拒收坏数据: 空, 超量, 重复 id, 名字过长, 未知接法, 未知占位, 坏示例", () => {
  const bad: [string, (l: Record<string, unknown>[]) => unknown][] = [
    ["空数组", () => []],
    ["不是数组", () => ({ templates: [] })],
    ["超量", (l) => Array.from({ length: AGENT_TEMPLATES_MAX + 1 }, (_, i) => ({ ...l[0], id: `t${i}` }))],
    ["重复 id", (l) => [l[0], l[0]]],
    ["名字过长", (l) => [{ ...l[0], name: "一二三四五六七八九" }]],
    ["未知接法", (l) => [{ ...l[0], routes: ["cron"] }]],
    ["空接法", (l) => [{ ...l[0], routes: [] }]],
    ["未知占位", (l) => [{ ...l[0], task: "盯 {网址} 的更新" }]],
    ["示例没有条目", (l) => [{ ...l[0], sample: { items: [] } }]],
    ["示例链接不是 http", (l) => [{ ...l[0], sample: { items: [{ title: "x", url: "ftp://example.com" }] } }]],
    ["没有任务", (l) => [{ ...l[0], task: " " }]],
  ];
  for (const [why, make] of bad) assert.equal(typeof parseTemplates(make(good())), "string", `拒收: ${why}`);
  const ok = parseTemplates([{ ...good()[0], routes: ["local", "local"] }]);
  assert.ok(Array.isArray(ok) && ok[0]!.routes.length === 1, "重复接法去掉");
});

test("templatesOf: 实例设置合法用它, 没设或不合法用仓库自带的", () => {
  const one = [{ ...good()[1], id: "only" }];
  assert.deepEqual(templatesOf(one).map((t) => t.id), ["only"]);
  assert.deepEqual(templatesOf(undefined).map((t) => t.name), NAMES);
  assert.deepEqual(templatesOf([{ id: "x" }]).map((t) => t.name), NAMES);
});

test("按接法取模板与选中后的效果: 定时巡群含仅推送, 选了切干活方式; {群名} 换成群名", () => {
  const list = templatesOf(undefined);
  assert.deepEqual(templatesFor(list, "cloud-poll").map((t) => t.id), ["deals", "daily", "watch", "restock", "deps", "stocks"], "定时巡群: 完整接入与仅推送的都算");
  assert.deepEqual(templatesFor(list, "cloud-user").map((t) => t.id), list.map((t) => t.id), "用户触发 (桥接) 都能用");
  const restock = list.find((t) => t.id === "restock")!;
  assert.equal(templateRoute(restock, "cloud-poll"), "cloud-push");
  assert.deepEqual(templateValues(restock, "cloud-poll", { mode: ["full"] }), { mode: ["push"] }, "到货提醒切到仅推送");
  assert.deepEqual(templateValues(list[0]!, "cloud-poll", { mode: ["push"] }), { mode: ["full"] }, "羊毛优惠切回读群并发言");
  assert.deepEqual(templateValues(restock, "cloud-user", { ttl: ["7"] }), { ttl: ["7"] }, "别的种类不动高级设置");
  const daily = list.find((t) => t.id === "daily")!;
  assert.ok(daily.task.includes(TEMPLATE_VAR_ROOM));
  assert.ok(templateTask(daily, "科技早报").includes("「科技早报」") && !templateTask(daily, "科技早报").includes(TEMPLATE_VAR_ROOM));
  assert.ok(templateTask(daily, "  ").includes("「本群」"), "没有群名写本群");
});

test("feedOfReply: 整段或代码块里的信息流拆出来, 其余正文留着; 不是信息流原样不动", () => {
  const raw = { source: "到货提醒", items: [{ title: "DDR5 跌到 ¥899", url: "https://example.com/x" }] };
  const feed = parseFeed(raw);
  assert.deepEqual(feedOfReply(JSON.stringify({ feed: raw })), { feed, rest: "" }, "按协议规整 (补上 site)");
  assert.deepEqual(feedOfReply(JSON.stringify(raw))?.feed, feed, "直接是 FeedData 也认");
  const mixed = `这轮查到一条:\n\n\`\`\`json\n${JSON.stringify({ feed: raw }, null, 2)}\n\`\`\`\n\n下轮 15 分钟后`;
  assert.deepEqual(feedOfReply(mixed), { feed, rest: "这轮查到一条:\n\n下轮 15 分钟后" });
  for (const text of ["看了, 是空指针", "```json\n{\"a\": 1}\n```", "```json\n{\"items\": []}\n```", "{坏 json"]) assert.equal(feedOfReply(text), null, text);
});
