import assert from "node:assert/strict";
import { test } from "node:test";
import { KB_SNIPPET_MAX, kbCite, kbCites, kbRank, kbScore, kbSnippet, kbTerms, parseKbQuery, type KbHit } from "@hx-aioa/protocol";
import { ownerWho } from "./chat-core";
import { G, OTHER, setup, topicOf } from "./topic-core";
import { postTurn } from "../src/ctx/send";
import { OWNER_UID } from "./chat-core";

// 工作区知识库第一切片 (#953): ctx/kb 只搜令牌能读的群与议题, 议题范围令牌只搜它的议题, 交接包只有自己的; 切点能加命中, 短路, 删来源
type Hit = KbHit;
const q = (s: string, more = "") => `/kb?q=${encodeURIComponent(s)}${more}`;

async function world() {
  const t = setup();
  const open = async (room: string, title: string, goal: string) => topicOf(await t.api(ownerWho, "POST", `/api/v1/chats/${room}/topics`, { title, goal })).id;
  const a = await open(G, "桥接 502 排查", "新桥接超时 网关 60 秒");
  const b = await open(G, "知识库设计", "索引放 hxoad 本机");
  const c = await open(OTHER, "别的群的网关议题", "网关 超时 不该被搜到");
  await t.api(ownerWho, "POST", `/api/v1/chats/${G}/topics/${b}/close`, { conclusion: "定了: 网关不建新表" });
  return { t, a, b, c };
}

const hits = (r: { body: Record<string, any> }) => (r.body.hits as Hit[]).map((h) => `${h.source}:${h.ref}`);

test("协议: 切词, 每个词都要命中, 标题加倍, 摘录截短, 引用拼解往返, 排序, 查询参数", () => {
  assert.deepEqual(kbTerms("  网关  超时 网关 "), ["网关", "超时"]);
  assert.equal(kbScore(["网关", "超时"], "网关", "超时 了"), 3);
  assert.equal(kbScore(["网关", "缺"], "网关", "超时"), 0);
  const long = `${"前".repeat(400)}关键词${"后".repeat(400)}`;
  const s = kbSnippet(long, ["关键词"]);
  assert.ok(s.includes("关键词") && s.startsWith("…") && s.endsWith("…") && s.length <= KB_SNIPPET_MAX + 2);
  const h = { source: "topic", ref: "7049" };
  assert.equal(kbCite(h), "[kb:topic:7049]");
  assert.deepEqual(kbCites(`见 ${kbCite(h)} 与 [kb:handoff:ctx_1] 和 [kb:bad]`), [h, { source: "handoff", ref: "ctx_1" }]);
  const mk = (ref: string, score: number, at: number): Hit => ({ source: "topic", ref, title: "", snippet: "", score, at });
  assert.deepEqual(kbRank([mk("1", 1, 9), mk("2", 3, 1), mk("3", 1, 10)], 2).map((x) => x.ref), ["2", "3"]);
  assert.deepEqual(parseKbQuery(new URLSearchParams("q=x&source=topic,topic&limit=99")), { q: "x", sources: ["topic"], limit: 20 });
  assert.ok("error" in parseKbQuery(new URLSearchParams("q=")));
});

test("权限: 只搜令牌能读的群; 已结议题的结论也搜得到; 别的群的议题搜不到; 吊销后 401", async () => {
  const { t, a, b, c } = await world();
  const g = await t.grant({ kind: "room", channel: G });
  const r = await g.req("GET", q("网关 超时"));
  assert.equal(r.status, 200);
  assert.deepEqual(hits(r), [`topic:${a}`]);
  assert.ok(!hits(r).includes(`topic:${c}`), "别的群的议题搜不到");
  assert.deepEqual(hits(await g.req("GET", q("不建新表"))), [`topic:${b}`], "已结议题的结论");
  assert.equal((await g.req("GET", q("网关", "&source=nope"))).status, 400);
  t.ctx.store.revoke(OWNER_UID, g.id);
  assert.equal((await g.req("GET", q("网关"))).status, 401);
});

test("权限: 议题范围令牌只搜到它的议题; agent.read.guard 拒了的群搜不到", async () => {
  const { t, a, b } = await world();
  const only = await t.grant({ kind: "room", channel: G, topic: b });
  assert.deepEqual(hits(await only.req("GET", q("网关"))), [`topic:${b}`], "只有它的议题");
  const g = await t.grant({ kind: "room", channel: G });
  const deny = { run: async (x: { rooms: string[] }, next: (y?: unknown) => Promise<{ rooms: string[]; denied: unknown[] }>) => ({ ...(await next(x)), rooms: [], denied: [{ room: G, reason: "群主关了" }] }) };
  Object.assign(t.core, { l2a: { aspects: (p: string) => (p === "agent.read.guard" ? [deny] : []), publish() {} } });
  const r = await g.req("GET", q("网关"));
  assert.deepEqual([r.status, hits(r)], [200, []], "读不到的群不出命中");
  assert.ok(!JSON.stringify(r.body).includes(`"ref":"${a}"`));
});

test("交接包: 只搜自己的结论与记忆; 别的令牌的搜不到; source 可只选一种", async () => {
  const { t } = await world();
  const g = await t.grant({ kind: "room", channel: G });
  const other = await t.grant({ kind: "room", channel: G });
  assert.equal((await g.req("PUT", "/handoff", { conclusions: "网关新开对话要等 60 秒", memory: "HXOA_PROFILE=hx-aioa" })).status, 200);
  const mine = await g.req("GET", q("网关", "&source=handoff"));
  assert.deepEqual(hits(mine), [`handoff:${g.id}`]);
  assert.equal((mine.body.hits as Hit[])[0]!.title, "关键结论");
  assert.deepEqual(hits(await other.req("GET", q("网关", "&source=handoff"))), [], "别人的交接包搜不到");
  assert.deepEqual(hits(await g.req("GET", q("网关", "&source=topic"))).every((h) => h.startsWith("topic:")), true);
});

test("切点: ws.knowledge.search 能加命中与短路; ws.knowledge.sources 删掉的来源不再检索", async () => {
  const { t, a } = await world();
  const g = await t.grant({ kind: "room", channel: G });
  const extra: Hit = { source: "wiki", ref: "home", title: "Wiki", snippet: "网关", at: 1, score: 99 };
  const add = { run: async (x: unknown, next: (y?: unknown) => Promise<{ hits: Hit[] }>) => ({ hits: [extra, ...(await next(x)).hits] }) };
  const set = (m: Record<string, unknown[]>) => Object.assign(t.core, { l2a: { aspects: (p: string) => m[p] ?? [], publish() {} } });
  set({ "ws.knowledge.search": [add] });
  assert.deepEqual(hits(await g.req("GET", q("网关 超时"))), ["wiki:home", `topic:${a}`]);
  set({ "ws.knowledge.search": [{ run: async () => ({ hits: [] }) }] });
  assert.deepEqual(hits(await g.req("GET", q("网关 超时"))), [], "短路");
  const seen: string[][] = [];
  const drop = { run: async (x: unknown, next: (y?: unknown) => Promise<{ sources: { id: string; name: string; ok: boolean }[] }>) => ({ sources: (await next(x)).sources.filter((s) => s.id !== "topic") }) };
  const spy = { run: async (x: { sources: string[] }, next: (y?: unknown) => Promise<unknown>) => (seen.push(x.sources), next(x)) };
  set({ "ws.knowledge.sources": [drop], "ws.knowledge.search": [spy] });
  const r = await g.req("GET", q("网关 超时"));
  assert.deepEqual(hits(r), []);
  assert.deepEqual(seen, [["handoff", "pick"]]);
  assert.equal((await g.req("GET", q("网关", "&source=topic"))).status, 400, "删掉的来源当没有");
});

// 第二切片: 群里的引用挂进 data.kb, 权限不放松
test("引用: ctx send 的 [kb:..] 按令牌核对挂进 data.kb; 同群议题 ok 带标题, 别的群与交接包与未知来源 ok: false 不带内容; 没引用不挂", async () => {
  const { t, a, c } = await world();
  const g = await t.grant({ kind: "room", channel: G });
  const text = `结论见 [kb:topic:${a}] 与 [kb:topic:${c}], 记忆 [kb:handoff:${g.id}], 外链 [kb:wiki:x], 重复 [kb:topic:${a}]`;
  const r = await g.req("POST", "/send", { room: G, text });
  assert.equal(r.status, 200);
  const ev = t.store.bySeq(r.body.seq as number)!;
  assert.equal(ev.data.text ?? ev.data.title, text, "正文不改");
  assert.deepEqual(ev.data.kb, [
    { source: "topic", ref: String(a), ok: true, title: "桥接 502 排查", room: G, topic: a },
    { source: "topic", ref: String(c), ok: false },
    { source: "handoff", ref: g.id, ok: false },
    { source: "wiki", ref: "x", ok: false },
  ]);
  const plain = await g.req("POST", "/send", { room: G, text: "没有引用" });
  assert.equal(t.store.bySeq(plain.body.seq as number)!.data.kb, undefined);
});

test("引用: 议题范围令牌引用范围外的议题 ok: false; 切点 ws.knowledge.cite 能改写", async () => {
  const { t, a, b } = await world();
  const only = await t.grant({ kind: "room", channel: G, topic: b });
  const r = await only.req("POST", "/send", { room: G, text: `[kb:topic:${a}] [kb:topic:${b}]` });
  assert.equal(r.status, 200);
  assert.deepEqual((t.store.bySeq(r.body.seq as number)!.data.kb as { ok: boolean }[]).map((x) => x.ok), [false, true]);
  const g = await t.grant({ kind: "room", channel: G });
  const wiki = { run: async (x: unknown, next: (y?: unknown) => Promise<{ refs: { source: string; ref: string; ok: boolean }[] }>) => ({ refs: (await next(x)).refs.map((f) => (f.source === "wiki" ? { ...f, ok: true, title: "Wiki 首页" } : f)) }) };
  Object.assign(t.core, { l2a: { aspects: (p: string) => (p === "ws.knowledge.cite" ? [wiki] : []), publish() {} } });
  const w = await g.req("POST", "/send", { room: G, text: "[kb:wiki:home]" });
  assert.deepEqual(t.store.bySeq(w.body.seq as number)!.data.kb, [{ source: "wiki", ref: "home", ok: true, title: "Wiki 首页" }]);
});

test("引用: 桥接回合卡 (postTurn) 也按卡里的正文挂 data.kb", async () => {
  const { t, a, c } = await world();
  const g = await t.grant({ kind: "room", channel: G });
  const grant = t.ctx.store.grant(g.id)!;
  const ok = await postTurn(t.core, grant, G, "turn-1", { op: "append", parts: [{ type: "markdown", text: `按 [kb:topic:${a}] 做, 别看 [kb:topic:${c}]` }] }, { title: "回合", who: "助手" });
  assert.equal(ok, true);
  const ev = t.store.groupBefore(G, Number.MAX_SAFE_INTEGER, 50).find((e) => !!e.data.card)!;
  assert.deepEqual((ev.data.kb as { ref: string; ok: boolean }[]).map((x) => [x.ref, x.ok]), [[String(a), true], [String(c), false]]);
});

// 第三切片: 两端画法的共用规则 (Web KbRefs.tsx, 安卓 proto/KbRefs.kt 同)
test("kbChips: ok 的议题去重可点; 越权, 交接包, 缺字段的只计数不露内容; 空与旧数据什么都不画", async () => {
  const { kbChips, kbHiddenText } = await import("@hx-aioa/protocol");
  const refs = [
    { source: "topic", ref: "12", ok: true, title: "桥接 502 排查", room: G, topic: 12 },
    { source: "topic", ref: "12", ok: true, title: "桥接 502 排查", room: G, topic: 12 },
    { source: "topic", ref: "99", ok: false, title: "不该显示" },
    { source: "topic", ref: "7", ok: true },
    { source: "handoff", ref: "ctx_x", ok: false },
  ];
  const c = kbChips(refs);
  assert.deepEqual(c.shown, [{ room: G, topic: 12, title: "桥接 502 排查" }]);
  assert.equal(c.hidden, 3);
  assert.ok(!JSON.stringify(c).includes("不该显示"));
  assert.equal(kbHiddenText(3), "另有 3 条引用不可见");
  assert.deepEqual(kbChips(undefined), { shown: [], hidden: 0 });
});

// #971 第一片: 群精选 pick 来源。精选 = 主人标成日报 / 周报的群里带转发来源的消息
async function pickWorld() {
  const w = await world();
  const put = (room: string, text: string, fwd = true) =>
    w.t.store.put({ id: `p_${room}_${text.length}_${Math.random()}`, seq: 0, ts: Date.now(), kind: "event", channel: room, source: { id: "user:张三", name: "张三" }, ...(fwd ? { fwd: { src: "张三", ts: 1, channel: OTHER } } : {}), priority: "happening", data: { title: text, severity: "normal" } } as never).seq;
  w.t.chats.patchChat(G, { digest: "daily" });
  const picked = put(G, "精选: 新桥接建对话只等 20 秒, 网关 超时改 60 秒");
  const plain = put(G, "闲聊: 网关 超时 又来了", false);
  const otherPick = put(OTHER, "别的群精选: 网关 超时 机密", true);
  return { ...w, picked, plain, otherPick };
}

test("群精选 (#971): 读得到的日报群里转发进来的才算; 不是精选的, 不是日报群的, 别的群的都搜不到; 议题范围令牌不查", async () => {
  const { t, picked, b } = await pickWorld();
  const g = await t.grant({ kind: "room", channel: G });
  const r = await g.req("GET", q("网关 超时", "&source=pick"));
  assert.equal(r.status, 200);
  assert.deepEqual(hits(r), [`pick:${G}/${picked}`], "只有日报群里转发进来的那条");
  const h = (r.body.hits as Hit[])[0]!;
  assert.equal(h.title, "精选: 新桥接建对话只等 20 秒, 网关 超时改 60 秒");
  assert.equal(h.room, G);
  assert.ok((r.body.sources as { id: string; ok: boolean }[]).some((s) => s.id === "pick" && s.ok), "来源列表有群精选");
  t.chats.patchChat(OTHER, { digest: "weekly" });
  assert.ok(!hits(await g.req("GET", q("机密"))).length, "别的群 (令牌读不到) 的精选搜不到");
  const only = await t.grant({ kind: "room", channel: G, topic: b });
  assert.deepEqual(hits(await only.req("GET", q("网关 超时", "&source=pick"))), [], "议题范围令牌不查精选");
  t.chats.patchChat(G, { digest: null } as never);
  assert.deepEqual(hits(await g.req("GET", q("网关 超时", "&source=pick"))), [], "取消日报后不再算精选");
});

test("群精选引用 (#971): 同群读得到 ok 带摘要与 seq; 别的群, 不是精选, 坏引用一律 ok: false 不带内容", async () => {
  const { t, picked, plain, otherPick } = await pickWorld();
  const g = await t.grant({ kind: "room", channel: G });
  const text = `按 [kb:pick:${G}/${picked}] 改; 另见 [kb:pick:${G}/${plain}] [kb:pick:${OTHER}/${otherPick}] [kb:pick:bad]`;
  const r = await g.req("POST", "/send", { room: G, text });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const kb = (t.store.bySeq(r.body.seq as number)! as unknown as { data: { kb: { source: string; ref: string; ok: boolean; title?: string; seq?: number }[] } }).data.kb;
  assert.deepEqual(kb.map((x) => x.ok), [true, false, false, false]);
  assert.equal(kb[0]!.seq, picked);
  assert.equal(kb[0]!.title, "精选: 新桥接建对话只等 20 秒, 网关 超时改 60 秒");
  assert.ok(!JSON.stringify(kb.slice(1)).includes("机密") && kb.slice(1).every((x) => x.title === undefined && x.seq === undefined), "越权的不带内容");
});

test("kbChips 认群精选 (#971): ok 带 seq 可点, 其余计数", async () => {
  const { kbChips, parseKbPickRef, kbPickRef } = await import("@hx-aioa/protocol");
  assert.deepEqual(parseKbPickRef(kbPickRef(G, 42)), { room: G, seq: 42 });
  assert.equal(parseKbPickRef("1001"), null);
  const c = kbChips([
    { source: "pick", ref: `${G}/42`, ok: true, title: "结论", room: G, seq: 42 },
    { source: "pick", ref: `${G}/42`, ok: true, title: "结论", room: G, seq: 42 },
    { source: "pick", ref: `${OTHER}/1`, ok: false },
  ]);
  assert.deepEqual(c, { shown: [{ room: G, seq: 42, title: "结论" }], hidden: 1 });
});
