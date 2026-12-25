import assert from "node:assert/strict";
import { test } from "node:test";
import { CLOUD_AGENT_PLUGIN, GH_PLUGIN_ID as GH_PLUGIN, GITHUB_PLUGIN, HXOA_PLUGIN, TODO_PLUGIN, pluginChannel, selfChannel, selfOwnerOf, type ChatMeta } from "@hx-aioa/protocol";
import { CHAT_META_ROUTES } from "../src/api-chat-meta";
import { CHAT_ROUTES } from "../src/api-chats";
import { messageInput } from "../src/api-events";
import { Pipeline } from "../src/pipeline";
import { ROOM_ROUTES } from "../src/api-rooms";
import { cloudAgentPlugin } from "../src/cloud-agent/plugin";
import { ghPlugin } from "../src/gh/plugin";
import { githubPlugin } from "../src/github/plugin";
import { hxoaPlugin } from "../src/hxoa/plugin";
import { AllowStore } from "../src/plugins/allow-store";
import { forgetAccount } from "../src/plugins/forget";
import { PluginKernel } from "../src/plugins/kernel";
import { PDataStore } from "../src/plugins/pdata";
import { PluginHost } from "../src/plugins/sdk/host";
import { PluginSettings } from "../src/plugins/settings";
import { ShareStore } from "../src/plugins/share-store";
import { OWNER_UID, call, chatCore, memberWho, ownerWho } from "./chat-core";
import { memKv } from "./github-kv";
import { row } from "./sdk-fixture";

// #200: 插件按账号独享, 删号时这个账号在每个插件下的数据, 启用与它自己的通知群一起删
const BOB = "u_bob";
const IDLE = "u_idle";
const L2A = [GITHUB_PLUGIN, GH_PLUGIN, HXOA_PLUGIN, CLOUD_AGENT_PLUGIN];

function world() {
  const t = chatCore([BOB, IDLE]);
  const kv = memKv();
  const kernel = new PluginKernel(new AllowStore(t.sql));
  for (const id of [...L2A, TODO_PLUGIN]) kernel.put(row(id));
  const timers = { set: async () => {}, clear: async () => {} } as never;
  const host = new PluginHost({ [GITHUB_PLUGIN]: githubPlugin, [GH_PLUGIN]: ghPlugin, [HXOA_PLUGIN]: hxoaPlugin, [CLOUD_AGENT_PLUGIN]: cloudAgentPlugin }, { TOKEN_SECRET: "s" } as never, t.sql, kv.storage, () => t.core, timers);
  Object.assign(t.core, {
    kernel,
    l2a: host,
    pdata: new PDataStore(t.sql),
    psettings: new PluginSettings(t.sql),
    shares: new ShareStore(t.sql),
    registry: { sources: () => [] },
    plugins: { list: () => [] },
    files: { dropGroup: async () => {} },
    spaces: { remove: async () => false },
  });
  return { ...t, kv, kernel, host };
}

const count = (sql: SqlStorage, q: string, ...args: unknown[]) => Number(sql.exec<{ n: number }>(`SELECT COUNT(*) AS n FROM ${q}`, ...args).one().n);
const tables = (sql: SqlStorage, like: string) => sql.exec<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE ?", like).toArray().map((r) => r.name);

test("删号: 子号在每个插件下的数据, 启用, 改选与它自己的通知群都删掉; 主人与别的账号不动", async () => {
  const w = world();
  const { sql, kernel, host } = w;
  for (const uid of [OWNER_UID, BOB]) for (const id of [...L2A, TODO_PLUGIN]) kernel.setEnabled(uid, id, true);
  // GitHub 接入: 子号带后缀的表与 KV; 主人的原表
  const gh = host.get(GITHUB_PLUGIN) as never as { of(uid: string): { setTracked(r: string[]): Promise<void> } };
  await gh.of(OWNER_UID).setTracked(["o/main"]);
  await gh.of(BOB).setTracked(["b/one"]);
  assert.ok(tables(sql, `gh_repo_${BOB}`).length === 1 && w.kv.map.has(`githubPicks_${BOB}`));
  // GitHub 授权 (gh_u), hxoa 与云 Agent (u 列)
  host.get(GH_PLUGIN);
  for (const uid of [OWNER_UID, BOB]) sql.exec("INSERT INTO gh_u (u, k, v) VALUES (?, 'auth', '{}')", uid);
  (host.get(HXOA_PLUGIN) as never as { of(uid: string): unknown }).of(BOB);
  for (const uid of [OWNER_UID, BOB]) sql.exec("INSERT INTO p_hengxin666_hxoa_conn (id, name, base, token, at, u) VALUES (?, 'n', 'https://x', 't', 1, ?)", `h_${uid}`, uid);
  (host.get(CLOUD_AGENT_PLUGIN) as never as { of(uid: string): unknown }).of(BOB);
  const [gw] = tables(sql, "p_%cloud_agent_gateway");
  for (const uid of [OWNER_UID, BOB]) sql.exec(`INSERT INTO ${gw} (id, name, base, token, at, u) VALUES (?, 'n', 'https://x', 't', 1, ?)`, `g_${uid}`, uid);
  // pdata 与插件设置
  for (const uid of [OWNER_UID, BOB]) sql.exec("INSERT INTO pdata (acct, plugin, coll, id, ver, rev, updated, deleted, body) VALUES (?, ?, 'items', 'a', 1, 1, 1, 0, '{}')", uid, TODO_PLUGIN);
  const decl = [{ id: "x.limit", title: "条数", type: "number" as const, default: 3 }];
  for (const uid of [OWNER_UID, BOB]) assert.equal(w.core.psettings.put(uid, TODO_PLUGIN, decl, { "x.limit": 5 }), null);
  // 子号自己的通知群
  const self = selfChannel(BOB, "plugin-x");
  w.chats.patchChat(self, { title: "云 Agent" });
  w.rooms.add(self, BOB, "member");

  const n = await forgetAccount(w.core, BOB);
  assert.equal(n, 5, "pdata, 设置, gh_u, hxoa, 云 Agent 各一行 (GitHub 只有 KV)");
  assert.deepEqual(tables(sql, `%_${BOB}`), [], "子号带后缀的 GitHub 表全删");
  assert.ok(![...w.kv.map.keys()].some((k) => k.endsWith(`_${BOB}`)), "子号的 GitHub KV 键全删");
  assert.ok(w.kv.map.has("githubPicks") && tables(sql, "gh_repo").length === 1, "主人的 GitHub 表与键不动");
  for (const [q, label] of [["gh_u WHERE u = ?", "gh_u"], ["p_hengxin666_hxoa_conn WHERE u = ?", "hxoa"], [`${gw} WHERE u = ?`, "云 Agent"], ["pdata WHERE acct = ?", "pdata"], ["plugin_setting WHERE acct = ?", "设置"], ["plugin_enable WHERE uid = ?", "启用"]] as const) {
    assert.equal(count(sql, q, BOB), 0, `${label}: 子号的删了`);
    assert.equal(count(sql, q, OWNER_UID), label === "启用" ? L2A.length + 1 : 1, `${label}: 主人的还在`);
  }
  assert.deepEqual(kernel.enabledOf(BOB), []);
  assert.ok(w.chats.chat(self)?.deleted, "子号的通知群删掉 (留墓碑)");
});

test("删号: 从没用过插件的账号不建表, 不写 KV (CF 读写不因删号增加)", async () => {
  const w = world();
  const before = tables(w.sql, "%");
  const writes = w.kv.writes();
  await forgetAccount(w.core, IDLE);
  assert.deepEqual(tables(w.sql, `%_${IDLE}`), [], "没建 GitHub 表");
  assert.ok(tables(w.sql, "%").every((t) => before.includes(t) || !t.startsWith("gh_repo")), "没为空账号建 GitHub 表");
  assert.equal(w.kv.writes(), writes);
  assert.equal(await forgetAccount(w.core, OWNER_UID), 0, "主人的账号不清");
});

test("停用并清除: 没建过 GitHub 表的子号不建表", async () => {
  const w = world();
  w.kernel.setEnabled(BOB, GITHUB_PLUGIN, true);
  assert.equal(await w.host.purge(BOB, GITHUB_PLUGIN), 0);
  assert.deepEqual(tables(w.sql, `%_${BOB}`), []);
});

test("子号的通知群: 只有它自己看得到, 主人的群列表与推送里都没有, 不能加人与接 Agent (#200)", async () => {
  const w = world();
  const owner = w.connect({ uid: OWNER_UID });
  const bob = w.connect({ uid: BOB, member: true });
  const { notifyPluginGroup } = await import("../src/cloud-agent/notify");
  let routed: unknown;
  const real = w.core.pipeline.fromInput.bind(w.core.pipeline);
  w.core.pipeline.fromInput = (input, origin, fixed) => ((routed = fixed), real(input, origin, fixed));
  await notifyPluginGroup(w.core, BOB, "回完了");
  const ch = selfChannel(BOB, pluginChannel(CLOUD_AGENT_PLUGIN));
  assert.equal(selfOwnerOf(ch), BOB);
  assert.equal(selfOwnerOf("self:"), null);
  assert.deepEqual((routed as { channels: string[] }).channels, ["ws"], "子号只走长连, 不发主人设备的厂商推送");
  assert.equal(owner.frames.filter((f) => f.t === "ev").length, 0, "主人的连接收不到");
  assert.equal(bob.frames.filter((f) => f.t === "ev").length, 1);
  const mine = await call(w.core, CHAT_META_ROUTES, memberWho(BOB), "GET", "/api/v1/chats");
  assert.ok((mine.body.chats as ChatMeta[]).some((c) => c.channel === ch));
  const all = await call(w.core, CHAT_META_ROUTES, ownerWho, "GET", "/api/v1/chats");
  assert.ok(!(all.body.chats as ChatMeta[]).some((c) => c.channel === ch), "主人的群列表里没有");
  const routes = [...CHAT_ROUTES, ...ROOM_ROUTES];
  for (const [path, body] of [[`/api/v1/chats/${encodeURIComponent(ch)}/agents`, { name: "x" }], [`/api/v1/chats/${encodeURIComponent(ch)}/invites`, {}], [`/api/v1/chats/${encodeURIComponent(ch)}/members`, { user: IDLE }]] as const) {
    // 母号看不到这个群, 写入当群不存在 (#487)
    await assert.rejects(call(w.core, routes, ownerWho, "POST", path, body), { status: 404 }, path);
  }
  await notifyPluginGroup(w.core, OWNER_UID, "主人的");
  const again = (await call(w.core, CHAT_META_ROUTES, ownerWho, "GET", "/api/v1/chats")).body.chats as ChatMeta[];
  assert.ok(again.some((c) => c.channel === pluginChannel(CLOUD_AGENT_PLUGIN)), "主人自己的通知群照旧");
});

test("兜底推送只为主人看得到的群排: 子号的通知群不排 (厂商推送与 Web Push 只到主人的设备)", async () => {
  const t = chatCore([BOB]);
  // 兜底改在内存 (安卓没连着就立刻推): 数插件通道收到的推送
  const armed: number[] = [];
  const timers = { set: async () => {} } as never;
  const storage = { put: async () => {}, get: async () => undefined, delete: async () => true } as never;
  const p = new Pipeline({ MIPUSH_APP_SECRET: "s" } as never, storage, t.store, { rules: async () => [] } as never, {} as never, t.core.sockets, timers);
  p.ext = { before: (ev) => ev, route: () => undefined, saved() {}, transport: async (job) => (armed.push(job.seq), true), hasTransport: () => true };
  const route = { action: "push" as const, channels: ["ws" as const, "mipush" as const], reason: "t" };
  const input = messageInput({ text: "hi" });
  if (typeof input === "string") throw new Error(input);
  await p.fromInput({ ...input, channel: selfChannel(BOB, "plugin-x") }, { source: { id: "system:x", name: "x" } }, route);
  assert.deepEqual(armed, [], "子号的通知群不排兜底");
  await p.fromInput({ ...input, channel: "plugin-x" }, { source: { id: "system:x", name: "x" } }, route);
  assert.equal(armed.length, 1, "主人的群照旧排兜底");
});
