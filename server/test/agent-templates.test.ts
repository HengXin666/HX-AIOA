import assert from "node:assert/strict";
import { test } from "node:test";
import { AGENT_TEMPLATES_MAX, DEFAULT_FEED_TAGS, DEFAULT_TEMPLATES, TEMPLATE_CADENCE_LEAD, TEMPLATE_VAR_ROOM, feedOfReply, feedSeriesStats, parseFeed, parseTemplates, pickTemplate, switchTemplateKind, templateRoute, templateTags, templateTask, templateValues, templatesFor, templatesOf } from "@hx-aioa/protocol";
import FILE from "../../protocol/src/v1/agent-templates.json";

// 任务模板 (#705): 配置文件 protocol/src/v1/agent-templates.json 是唯一数据, 协议只校验与取用
const NAMES = ["羊毛优惠", "每日简报", "盯动态", "到货提醒", "依赖更新", "持仓跟踪"];
const NAME_SHORT = 6;
const good = () => structuredClone(FILE.templates) as Record<string, unknown>[];

// 一次性的原话不带节奏词, 用户触发不能读成每天跑的任务; 定时任务的节奏只写在 cadence
const RHYTHM = /每天|每轮|每 ?\d|每个交易日|定时/;
const CADENCE = /每天|每 ?\d|每个交易日/;

test("仓库自带的模板: 文件整份过校验, 顺序即显示顺序, 名字短, 示例只一条且自洽, 链接只用 example.com", () => {
  assert.equal(typeof parseTemplates(FILE.templates), "object", String(parseTemplates(FILE.templates)));
  assert.deepEqual(DEFAULT_TEMPLATES.map((t) => t.name), NAMES);
  for (const t of DEFAULT_TEMPLATES) {
    assert.ok([...t.name].length <= NAME_SHORT, `${t.name} 太长`);
    assert.equal(t.sample.items.length, 1, `${t.id} 示例只放一条, 手机上不撑长`);
    assert.ok(!/示例/.test(t.sample.source ?? ""), `${t.id} 的来源不再标示例, 区块标题标一次`);
    assert.ok(t.once && !RHYTHM.test(t.once), `${t.id} 的一次性原话不带节奏: ${t.once}`);
    assert.ok(!RHYTHM.test(t.line), `${t.id} 的一句说明两种接法都用, 不带节奏: ${t.line}`);
    assert.ok(t.task && !CADENCE.test(t.task), `${t.id} 的定时任务不另写节奏, 节奏只在 cadence: ${t.task}`);
    for (const it of t.sample.items) {
      assert.ok(it.site && !it.site.includes("example"), `${t.id} 的示例条目写真实来源站点`);
      assert.ok(!/示例数据/.test(it.summary ?? ""), `${t.id} 的示例正文不再重复标示例`);
      for (const u of [it.url, ...(it.links ?? []).map((l) => l.url)].filter(Boolean)) assert.match(u!, /^https:\/\/example\.com\//, `${t.id} 的链接只用 example.com`);
      if (it.series) {
        const st = feedSeriesStats(it.series);
        if (it.series.low) assert.notEqual(it.series.low.value, st.last, `${t.id} 参考线不与现价重复`);
      }
    }
  }
  const deal = DEFAULT_TEMPLATES[0]!.sample.items[0]!;
  assert.ok(deal.summary!.includes(`${Math.round(-feedSeriesStats(deal.series!).change * 100)}%`), "羊毛优惠正文的降幅与走势变化一致");
  const tags = (id: string) => templateTags(DEFAULT_TEMPLATES.find((t) => t.id === id)!);
  assert.notEqual(DEFAULT_TEMPLATES.find((t) => t.id === "restock")!.sample.items[0]!.kind, DEFAULT_TEMPLATES.find((t) => t.id === "deals")!.sample.items[0]!.kind, "到货提醒与羊毛优惠的标签分开");
  assert.ok(tags("restock").some((x) => x.label === "到货") && tags("deals").length === DEFAULT_FEED_TAGS.length);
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
    ["有定时接法却没节奏", (l) => [{ ...l[0], cadence: undefined }]],
    ["有用户触发却没有一次性原话", (l) => [{ ...l[0], once: undefined }]],
    ["一次性原话里的未知占位", (l) => [{ ...l[0], once: "看 {链接}" }]],
    ["示例标签不在默认四类与 tag 里", (l) => [{ ...l[0], sample: { items: [{ title: "x", kind: "restock" }] } }]],
    ["坏 tag", (l) => [{ ...l[0], tag: { id: "X" } }]],
  ];
  for (const [why, make] of bad) assert.equal(typeof parseTemplates(make(good())), "string", `拒收: ${why}`);
  const ok = parseTemplates([{ ...good()[0], routes: ["local", "local"] }]);
  assert.ok(Array.isArray(ok) && ok[0]!.routes.length === 1, "重复接法去掉");
  const onceOnly = parseTemplates([{ ...good()[0], routes: ["cloud-user"], task: undefined, cadence: undefined }]);
  assert.ok(Array.isArray(onceOnly) && onceOnly[0]!.task === undefined && onceOnly[0]!.once, "只给用户触发时不要 task 与 cadence");
});

test("templatesOf: 实例设置合法用它, 没设或不合法用仓库自带的", () => {
  const one = [{ ...good()[1], id: "only" }];
  assert.deepEqual(templatesOf(one).map((t) => t.id), ["only"]);
  assert.deepEqual(templatesOf(undefined).map((t) => t.name), NAMES);
  assert.deepEqual(templatesOf([{ id: "x" }]).map((t) => t.name), NAMES);
});

test("按接法取模板与选中后的效果: 定时的原话以节奏开头, 用户触发与本地是一次性原话; {群名} 换成群名", () => {
  const list = templatesOf(undefined);
  assert.deepEqual(templatesFor(list, "cloud-poll").map((t) => t.id), ["deals", "daily", "watch", "restock", "deps", "stocks"], "定时巡群: 完整接入与仅推送的都算");
  assert.deepEqual(templatesFor(list, "cloud-user").map((t) => t.id), list.map((t) => t.id), "用户触发 (桥接) 都有一次性原话");
  const restock = list.find((t) => t.id === "restock")!;
  assert.equal(templateRoute(restock, "cloud-poll"), "cloud-push");
  assert.deepEqual(templateValues(restock, "cloud-poll", { mode: ["full"] }), { mode: ["push"] }, "到货提醒切到仅推送");
  assert.deepEqual(templateValues(list[0]!, "cloud-poll", { mode: ["push"] }), { mode: ["full"] }, "羊毛优惠切回读群并发言");
  assert.deepEqual(templateValues(restock, "cloud-user", { ttl: ["7"] }), { ttl: ["7"] }, "别的种类不动高级设置");
  for (const t of list) {
    assert.equal(templateTask(t, "cloud-poll"), `${TEMPLATE_CADENCE_LEAD}${t.cadence}。${t.task!.split(TEMPLATE_VAR_ROOM).join("本群")}`, `${t.id} 节奏进原话`);
    for (const k of ["cloud-user", "local"] as const) {
      assert.ok(!templateTask(t, k).includes(TEMPLATE_CADENCE_LEAD) && !RHYTHM.test(templateTask(t, k)), `${t.id} ${k} 不带节奏`);
    }
  }
  const daily = list.find((t) => t.id === "daily")!;
  assert.ok(daily.task!.includes(TEMPLATE_VAR_ROOM));
  assert.ok(templateTask(daily, "cloud-poll", "科技早报").includes("「科技早报」") && !templateTask(daily, "cloud-poll", "科技早报").includes(TEMPLATE_VAR_ROOM));
  assert.ok(templateTask(daily, "cloud-poll", "  ").includes("「本群」"), "没有群名写本群");
});

test("pickTemplate: 换成模板时存下自己写的, 选回 自己写 换回; 改过的模板原话算自己写的", () => {
  const list = templatesFor(templatesOf(undefined), "cloud-poll");
  const [a, b] = list;
  const mine = { id: null, task: "我自己写的任务", draft: "" };
  const s1 = pickTemplate(mine, list, a!.id, "cloud-poll");
  assert.deepEqual(s1, { id: a!.id, task: templateTask(a!, "cloud-poll"), draft: "我自己写的任务" });
  const s2 = pickTemplate(s1, list, b!.id, "cloud-poll");
  assert.equal(s2.draft, "我自己写的任务", "模板之间换不丢草稿");
  assert.deepEqual(pickTemplate(s2, list, null, "cloud-poll"), { id: null, task: "我自己写的任务", draft: "" }, "选回自己写换回");
  const edited = { ...s2, task: `${s2.task} 再加一句` };
  assert.deepEqual(pickTemplate(edited, list, null, "cloud-poll"), { id: null, task: edited.task, draft: "" }, "改过的模板原话留着");
  assert.equal(pickTemplate(edited, list, a!.id, "cloud-poll").draft, edited.task, "改过的再换模板时存下");
  assert.deepEqual(pickTemplate({ id: null, task: "", draft: "" }, list, a!.id, "cloud-poll").draft, "", "空任务框不存草稿");
  assert.equal(switchTemplateKind(s1, list, "cloud-poll", "cloud-user").task, templateTask(a!, "cloud-user"), "换到用户触发换成一次性原话");
  assert.equal(switchTemplateKind({ ...s1, task: "改过" }, list, "cloud-poll", "cloud-user").task, "改过", "改过的不动");
});

test("feedOfReply: 整段或代码块里的信息流拆出来, 其余正文留着; 不是信息流原样不动", () => {
  const raw = { source: "到货提醒", items: [{ title: "DDR5 跌到 ¥899", url: "https://example.com/x" }] };
  const feed = parseFeed(raw);
  assert.deepEqual(feedOfReply(JSON.stringify({ feed: raw })), { feed, rest: "" }, "按协议规整 (补上 site)");
  assert.deepEqual(feedOfReply(JSON.stringify(raw))?.feed, feed, "直接是 FeedData 也认");
  const mixed = `这轮查到一条:\n\n\`\`\`json\n${JSON.stringify({ feed: raw }, null, 2)}\n\`\`\`\n\n下轮 15 分钟后`;
  assert.deepEqual(feedOfReply(mixed), { feed, rest: "这轮查到一条:\n\n下轮 15 分钟后" });
  const attr = `给你:\n\n\`\`\`json title="HX-AIOA 信息流 JSON"\n${JSON.stringify({ feed: raw })}\n\`\`\``;
  assert.deepEqual(feedOfReply(attr), { feed, rest: "给你:" }, "代码块开头带属性也认");
  for (const text of ["看了, 是空指针", "```json\n{\"a\": 1}\n```", "```json\n{\"items\": []}\n```", "{坏 json"]) assert.equal(feedOfReply(text), null, text);
});
