import assert from "node:assert/strict";
import { test } from "node:test";
import { chatCore, said } from "./chat-core";

const { TODO_COLL, TODO_PLUGIN, isGroupId } = await import("@hx-aioa/protocol");
const { createGroup, ensureChannel, resolveChannel, chatParams } = await import("../src/chat-ids");
const { migrateGroupIds } = await import("../src/chat-ids-migrate");
const { Config } = await import("../src/config");
const { Registry } = await import("../src/registry");
const { PDataStore } = await import("../src/plugins/pdata");

const OLD = "福利羊毛";
const FEED = "linux.do";
const tx = <T>(fn: () => T): T => fn();

function fakeStorage() {
  const kv = new Map<string, unknown>();
  return { get: async (k: string) => kv.get(k), put: async (k: string, v: unknown) => void kv.set(k, v), delete: async (k: string) => kv.delete(k) } as unknown as DurableObjectStorage;
}

test("新建群: 数字 id 递增, 群名只是 title; 按名字推送自动建群, 以后按名字和群名都认", () => {
  const { chats } = chatCore();
  const a = createGroup(chats, "新闻");
  const b = createGroup(chats, "开发");
  assert.ok(isGroupId(a.channel));
  assert.equal(Number(b.channel), Number(a.channel) + 1);
  assert.equal(resolveChannel(chats, "新闻"), a.channel);
  const c = ensureChannel(chats, "推送来的名字");
  assert.ok(isGroupId(c));
  assert.deepEqual(chats.chat(c)?.aliases, ["推送来的名字"]);
  chats.patchChat(c, { title: "改了名" });
  assert.equal(resolveChannel(chats, "推送来的名字"), c);
  assert.equal(resolveChannel(chats, "改了名"), c);
  assert.equal(ensureChannel(chats, "推送来的名字"), c);
  for (const fixed of ["system", "mail", "备忘", "plugin-todo", "dm:a:b", "self:u1"]) assert.equal(resolveChannel(chats, fixed), fixed);
});

test("重名的群名不认, 删掉的群不认 (再推就建新群)", () => {
  const { chats } = chatCore();
  createGroup(chats, "同名");
  createGroup(chats, "同名");
  assert.equal(resolveChannel(chats, "同名"), null);
  const g = ensureChannel(chats, "要删的");
  chats.replaceChat({ ...chats.chat(g)!, deleted: 5 });
  const again = ensureChannel(chats, "要删的");
  assert.notEqual(again, g);
});

test("路径里的旧名换成群 id; 主人改对不上的名字的资料时建群", () => {
  const { chats } = chatCore();
  const g = ensureChannel(chats, OLD);
  assert.deepEqual(chatParams(chats, "/api/v1/chats/{channel}/agents", [encodeURIComponent(OLD)], false), [g]);
  assert.deepEqual(chatParams(chats, "/api/v1/chats/{channel}", ["%E6%B2%A1%E6%9C%89"], false), ["%E6%B2%A1%E6%9C%89"]);
  const made = chatParams(chats, "/api/v1/chats/{channel}", [encodeURIComponent("旧版客户端建的")], true);
  assert.ok(isGroupId(made[0]!));
  assert.equal(chats.chat(made[0]!)?.title, "旧版客户端建的");
  assert.deepEqual(chatParams(chats, "/api/v1/senders", [encodeURIComponent(OLD)], false), [encodeURIComponent(OLD)]);
});

async function oldDb() {
  const c = chatCore(["u_m"]);
  const { core, sql, chats, store, rooms } = c;
  const registry = new Registry(sql);
  const pdata = new PDataStore(sql);
  const config = new Config(fakeStorage());
  Object.assign(core, { registry, pdata, config });
  chats.replaceChat({ channel: OLD, title: "论坛资讯", updated: 1, agents: [{ keyId: "k1", sourceId: "s1", name: "整理员", reads: [OLD, "备忘"], created: 1 }] });
  said(store, OLD, "第一条");
  store.put({ id: "f1", seq: 0, ts: 2, kind: "event", source: { id: "src_ld", name: FEED }, priority: "happening", data: { title: "帖子", severity: "normal" } } as never);
  said(store, "备忘", "备忘不动");
  store.put({ id: "fw", seq: 0, ts: 3, kind: "event", source: { id: "user:张三", name: "张三" }, channel: "备忘", fwd: { src: "张三", ts: 1, channel: OLD }, priority: "happening", data: { title: "转发", severity: "normal" } } as never);
  rooms.add(OLD, "u_m", "member");
  chats.reads.mark("u_m", OLD, 3);
  const key = await registry.createKey({ name: "整理员", scopes: [], channels: [OLD, "news-*"] });
  registry.saveSource({ id: "src_x", userId: "u_owner", name: "脚本", type: "script", channel: OLD, created: 1, rules: [{ id: "r", name: "来源规则", enabled: true, when: { channels: [OLD] }, action: "push" }] } as never);
  pdata.put("u_owner", TODO_PLUGIN, TODO_COLL, `${OLD}:t1`, 0, { channel: OLD, title: "跟进", state: "open", prio: 2, created: 1 });
  await config.patchSettings({ chatFolders: [{ name: OLD, groups: [OLD, FEED] }], chatTags: { 工作: [OLD] } });
  assert.notEqual(typeof (await config.addRule({ name: "旧群提醒", enabled: true, when: { channels: [OLD] }, action: "push" })), "string");
  return { ...c, registry, pdata, config, keyId: key.info.id };
}

test("老群迁移: 群, 消息, 成员, 已读, 密钥, 来源, 规则, 待办, 域与标签都换成数字 id, 旧名记进 aliases", async () => {
  const d = await oldDb();
  const { core, sql, chats, store, rooms, registry, pdata, config } = d;
  const head = store.head();
  assert.equal(await migrateGroupIds(core, sql, tx), 2);
  const id = resolveChannel(chats, OLD)!;
  const feed = resolveChannel(chats, FEED)!;
  assert.ok(isGroupId(id) && isGroupId(feed));
  assert.equal(resolveChannel(chats, "论坛资讯"), id);
  const meta = chats.chat(id)!;
  assert.equal(meta.title, "论坛资讯");
  assert.deepEqual(meta.aliases, [OLD]);
  assert.deepEqual(meta.agents?.[0]?.reads, [id, "备忘"]);
  assert.equal(chats.chat(OLD), null);
  assert.equal(chats.chat(feed)?.title, FEED);
  assert.equal(sql.exec("SELECT COUNT(*) AS n FROM ev WHERE grp = ?", id).one().n, 1);
  assert.equal(store.bySeq(1)?.channel, id);
  assert.equal(sql.exec("SELECT COUNT(*) AS n FROM ev WHERE grp = ?", feed).one().n, 1);
  assert.equal(sql.exec("SELECT COUNT(*) AS n FROM ev WHERE grp = '备忘'").one().n, 2);
  assert.equal(store.get("fw")?.fwd?.channel, id, "转发来源里的群也换");
  assert.deepEqual(rooms.members(id).map((m) => m.member), ["u_m"]);
  assert.equal(chats.reads.get("u_m", id), 3);
  assert.deepEqual(registry.key(d.keyId)?.channels, [id, "news-*"]);
  const src = registry.source("src_x")!;
  assert.equal(src.channel, id);
  assert.deepEqual(src.rules?.[0]?.when.channels, [id]);
  assert.deepEqual((await config.rules())[0]?.when.channels, [id]);
  const s = await config.settings();
  assert.deepEqual(s.chatFolders, [{ name: OLD, groups: [id, feed] }]);
  assert.deepEqual(s.chatTags, { 工作: [id] });
  assert.equal(pdata.get("u_owner", TODO_PLUGIN, TODO_COLL, `${OLD}:t1`)?.deleted, true);
  assert.equal((pdata.get("u_owner", TODO_PLUGIN, TODO_COLL, `${id}:t1`)?.body as { channel: string }).channel, id);
  assert.ok(store.floor() > head, "floor 抬到 head 之后, 各端重连整体重拉");
  assert.equal(await migrateGroupIds(core, sql, tx), 0, "只跑一次");
});

test("没有老群时只记一笔, 不动 floor", async () => {
  const { core, sql, store } = chatCore();
  Object.assign(core, { registry: new Registry(sql), pdata: new PDataStore(sql), config: new Config(fakeStorage()) });
  assert.equal(await migrateGroupIds(core, sql, tx), 0);
  assert.equal(store.floor(), 0);
});
