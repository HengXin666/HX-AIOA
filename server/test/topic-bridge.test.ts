import assert from "node:assert/strict";
import { test } from "node:test";
import { AGENT_INIT_VERSION, FORWARD_TOPIC_LEFT, PATH_CTX_GRANT_RESET, ctxMention, type CtxGrantTarget } from "@hx-aioa/protocol";
import { saveLayer } from "../src/context/service";
import { INIT_GAP } from "../src/ctx/bridge-init";
import { CTX_GRANT_ROUTES } from "../src/ctx/grants-api";
import { FileStore } from "../src/files/store";
import { ownFilesSha, putFile } from "../src/space/service";
import { OWNER_UID, call, ownerWho } from "./chat-core";
import { G, setup, topicOf } from "./topic-core";

// #862 #2350: 桥接 Agent 在议题里被 @ 时转发只带事实行, 同一对话只交代一次; 只读令牌能改 @ 过它的议题的卡, 不能改状态, 开, 结
const TARGET: CtxGrantTarget = { gateway: "gw", agentId: "a1", accountId: "acc", projectId: "p1" };
const OWNER = { actor: { id: OWNER_UID, name: "主人" }, role: "owner", owner: true, via: "user" } as const;
const tick = () => new Promise((r) => setTimeout(r, 20));
// 转发正文: 去掉前面补的初始化说明或增量
const body = (text: string) => text.split(INIT_GAP).at(-1)!;

function fakeBucket(): R2Bucket {
  const m = new Map<string, string>();
  return { put: async (k: string, v: string) => (m.set(k, v), { size: v.length }), get: async (k: string) => (m.has(k) ? { text: async () => m.get(k)! } : null), delete: async (k: string) => void m.delete(k) } as unknown as R2Bucket;
}

async function world() {
  const t = setup();
  const sent: { text: string }[] = [];
  const fail = { on: false };
  const run = async (x: { text: string; projectId?: string }) => {
    if (fail.on) throw new Error("网关离线");
    return sent.push(x), { accountId: "acc", projectId: x.projectId ?? `p${sent.length + 1}`, messageId: `m${sent.length}` };
  };
  Object.assign(t.core, { files: new FileStore(t.sql, fakeBucket(), undefined), l2a: { aspects: (p: string) => (p === "agent.session.send" ? [{ plugin: "test", run }] : []) } });
  const open = async (title: string, goal: string) => topicOf(await t.api(ownerWho, "POST", `/api/v1/chats/${G}/topics`, { title, goal })).id;
  const id = await open("议题优化专项", "Agent 感知议题");
  const other = await open("别的事", "不相干");
  const g = await t.grant({ kind: "room", channel: G }, ["read"]);
  return { t, sent, id, other, g, fail };
}

test("议题里 @ 桥接 Agent: 转发只传信息 (#875, AGENTS.md 4.9), 同一对话只第一条带议题行, 不带卡与用法; 回到群流说一句", async () => {
  const { t, sent, id, g } = await world();
  t.ctx.store.update({ ...t.ctx.store.grant(g.id)!, target: TARGET, delivered: 1 }); // 接入说明直送到这个对话, 收过初始化 (#2061)
  for (const n of [1, 2, 3]) {
    await t.post("@助手 看下这个议题", { topic: id, mentions: [ctxMention(g.id)] });
    await tick();
    assert.equal(sent.length, n);
    const said = body(sent.at(-1)!.text);
    if (n === 1) assert.ok(said.endsWith(`\n(这句话在议题 #${id}「议题优化专项」里)`), "第一条只多一行事实");
    else assert.match(said, /^\S+ 在群「群1001」说: 看下这个议题$/, "同一对话后续只有谁在哪说了什么");
    assert.doesNotMatch(said, /## 议题|目标:|hxaioa|--set-now|仓库:/, "不注入卡与用法");
  }
  assert.match(sent[0]!.text, /第 9 版/, "收过旧版初始化的对话第一条补一次增量");
  assert.ok(!sent.slice(1).some((x) => x.text.includes(INIT_GAP)), "增量只补一次");
  await t.post("@助手 群里叫你", { mentions: [ctxMention(g.id)] });
  await tick();
  assert.equal(sent.length, 4);
  assert.ok(body(sent[3]!.text).endsWith(`说: 群里叫你\n${FORWARD_TOPIC_LEFT}`), "从议题回到群流说一句");
});

test("换议题带议题行, 规章与文件版本变了只多一行差量, 转发里没有命令 (#2350)", async () => {
  const { t, sent, id, other, g } = await world();
  t.ctx.store.update({ ...t.ctx.store.grant(g.id)!, target: TARGET, inits: ["p1"], told: { p1: { v: AGENT_INIT_VERSION, topic: id } } });
  await saveLayer(t.core, G, "room", "## 能做\n- 读\n## 交付标准\n- PR", "首版", OWNER);
  await putFile(t.core, G, "room", "memory/a.md", "a", "写", OWNER);
  const sha = ownFilesSha(t.core, G);
  const at = async (text: string, topic?: number) => {
    await t.post(`@助手 ${text}`, { ...(topic ? { topic } : {}), mentions: [ctxMention(g.id)] });
    await tick();
    return body(sent.at(-1)!.text).split("\n").slice(1);
  };
  const first = await at("规章有了", id);
  assert.match(first[0]!, new RegExp(`^\\(本群 id ${G} 的规章 v1, shared=v1\\.[0-9a-f]{8}\\)$`), "规章第一次给版本");
  assert.equal(first[1], `(本群 id ${G} 的作用域文件 files=${sha})`, "文件第一次给指纹");
  assert.deepEqual(await at("再看", id), [], "没变什么都不带");
  assert.deepEqual(await at("换个事", other), [`(这句话在议题 #${other}「别的事」里)`], "换议题带议题行");
  await saveLayer(t.core, G, "room", "## 能做\n- 读\n## 交付标准\n- PR 带截图", "改交付", OWNER);
  const changed = await at("规章改了", other);
  assert.equal(changed.length, 1, changed.join("|"));
  assert.match(changed[0]!, new RegExp(`^\\(本群 id ${G} 的规章 v1 → v2: 改了「交付标准」, shared=v2\\.[0-9a-f]{8}\\)$`));
  await putFile(t.core, G, "room", "memory/a.md", "b", "写", OWNER);
  const sha2 = ownFilesSha(t.core, G);
  assert.deepEqual(await at("文件改了", other), [`(本群 id ${G} 的作用域文件变了, files=${sha} → ${sha2})`]);
  assert.ok(sent.every((x) => !/hxaioa|动手前/.test(body(x.text))), "转发正文里没有命令");
});

test("发失败不记 told, 下一条仍全量; 重置后新对话重新全量 (#2350)", async () => {
  const { t, sent, id, g, fail } = await world();
  t.ctx.store.update({ ...t.ctx.store.grant(g.id)!, target: TARGET, inits: ["p1"], told: { p1: { v: AGENT_INIT_VERSION } } });
  fail.on = true;
  await t.post("@助手 第一句", { topic: id, mentions: [ctxMention(g.id)] });
  await tick();
  assert.equal(t.ctx.store.grant(g.id)!.told?.p1?.topic, undefined, "发失败不写");
  fail.on = false;
  await t.post("@助手 第二句", { topic: id, mentions: [ctxMention(g.id)] });
  await tick();
  assert.match(body(sent.at(-1)!.text), /议题 #/, "失败那条没算告知过");
  assert.equal(t.ctx.store.grant(g.id)!.told?.p1?.topic, id);
  const r = await call(t.core, CTX_GRANT_ROUTES, ownerWho, "POST", PATH_CTX_GRANT_RESET.replace("{id}", g.id));
  assert.equal(r.status, 200);
  assert.equal(t.ctx.store.grant(g.id)!.told, undefined, "重置清空 told");
  await t.post("@助手 重置后", { topic: id, mentions: [ctxMention(g.id)] });
  await tick();
  assert.match(body(sent.at(-1)!.text), /议题 #/, "新对话重新带议题行");
});

test("只读令牌: @ 过它的议题能改卡与关联, 改状态, 结, 开新议题与别的议题都拒", async () => {
  const { t, id, other, g } = await world();
  assert.equal((await g.req("PATCH", `/topics/${id}`, { now: "在看" })).status, 403, "没被 @ 过不能改");
  await t.post("@助手 交给你", { topic: id, mentions: [ctxMention(g.id)] });
  const ok = await g.req("PATCH", `/topics/${id}`, { now: "在改转发", links: [{ kind: "issue", url: "https://github.com/o/r/issues/862" }] });
  assert.equal(ok.status, 200, "@ 过它的议题能改卡");
  const tp = topicOf(await t.api(ownerWho, "GET", `/api/v1/chats/${G}/topics/${id}`));
  assert.equal(tp.card.now, "在改转发");
  assert.equal(tp.links[0]?.url, "https://github.com/o/r/issues/862", "挂上关联");
  assert.equal((await g.req("PATCH", `/topics/${id}`, { status: "dropped" })).status, 403, "不能改状态");
  assert.equal((await g.req("POST", `/topics/${id}/close`, { conclusion: "完" })).status, 403, "不能结");
  assert.equal((await g.req("PATCH", `/topics/${other}`, { now: "串门" })).status, 403, "别的议题不行");
  assert.equal((await g.req("POST", "/topics", { room: G, title: "新的" })).status, 403, "不能开新议题");
});

test("群流议题卡的快照带服务端算的参与者, 不含系统 \"议题\" (#864)", async () => {
  const { t, id } = await world();
  await t.post("我来看", { topic: id });
  await t.api(ownerWho, "PATCH", `/api/v1/chats/${G}/topics/${id}`, { now: "在看" });
  const snap = t.cards(id).at(-1)!.data.topic!;
  assert.ok(snap.people?.length, "卡里有参与者");
  assert.ok(!snap.people!.some((p) => p.id.startsWith("system:")), "不含系统来源");
});

test("第 9 版的对话 (#2403): 升到第 10 版只补一次新版 Hark 指南, 不重注第 2 到 9 版; 已是最新的不补", async () => {
  const { t, sent, g } = await world();
  t.ctx.store.update({ ...t.ctx.store.grant(g.id)!, target: TARGET, inits: ["p1"], told: { p1: { v: 9 } } });
  for (const n of [1, 2]) {
    await t.post("@助手 问个事", { mentions: [ctxMention(g.id)] });
    await tick();
    assert.equal(sent.length, n);
  }
  const first = sent[0]!.text;
  assert.match(first, new RegExp(`从第 9 版更新到第 ${AGENT_INIT_VERSION} 版`));
  assert.match(first, /与 Hark 交流 \(第 3 版, 第 10 版改写\)[\s\S]*背景: 在做什么/, "只补改写后的 Hark 指南");
  assert.doesNotMatch(first, /第 [2-9] 版\)|hxaioa ctx kb/, "不重注第 2 到 9 版与知识库");
  assert.ok(!sent[1]!.text.includes(INIT_GAP), "同一对话只补一次 (#2350)");
  assert.equal(t.ctx.store.grant(g.id)!.told?.p1?.v, AGENT_INIT_VERSION);
});
