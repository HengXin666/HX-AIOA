import assert from "node:assert/strict";
import { test } from "node:test";
import { METRO_PLUGIN, METRO_VIEW, NOTICE_SOURCE_ID, SYSTEM_CHANNEL, parseEventInput, type EventEnvelope, type RouteInfo } from "@hx-aioa/protocol";
import { metroPlugin } from "../src/metro/plugin";
import { PluginHost } from "../src/plugins/sdk/host";
import { notifyPlugin, unnotifyPlugin, type PluginNotice } from "../src/plugins/sdk/notify";
import { OWNER_UID, chatCore } from "./chat-core";
import { memKv } from "./github-kv";

// #223: 插件实时通知 (原地更新, 进度, 常驻) 与通知按钮
function world() {
  const t = chatCore([]);
  const timers = { set: async () => {}, clear: async () => {} } as never;
  const host = new PluginHost({ [METRO_PLUGIN]: metroPlugin }, { TOKEN_SECRET: "s" } as never, t.sql, memKv().storage, () => t.core, timers);
  Object.assign(t.core, { l2a: host, files: { track: async () => {} } });
  const routes: RouteInfo[] = [];
  const real = t.core.pipeline.fromInput.bind(t.core.pipeline);
  t.core.pipeline.fromInput = (input, origin, fixed) => (fixed && routes.push(fixed), real(input, origin, fixed));
  const send = (n: PluginNotice) => notifyPlugin(t.core, METRO_PLUGIN, OWNER_UID, n);
  const events = async () => await t.core.store.inChannel(SYSTEM_CHANNEL, 0, 100) as EventEnvelope[];
  const unsend = (key: string) => unnotifyPlugin(t.core, METRO_PLUGIN, OWNER_UID, key);
  return { send, unsend, events, routes };
}

const live = { ongoing: true, progress: { value: 1, max: 5 }, until: 1_800_000_000_000 };
const stop = { call: "stop", label: "结束行程", view: METRO_VIEW, style: "danger" as const };

test("实时通知: 同一个 key 原地覆盖, 带 live 与指向插件界面的按钮", async () => {
  const w = world();
  await w.send({ text: "还有 4 站", key: "trip:1", live, actions: [stop] });
  await w.send({ text: "还有 3 站", key: "trip:1", live: { ...live, progress: { value: 2, max: 5 }, silent: true }, actions: [stop] });
  const list = await w.events();
  assert.equal(list.length, 1);
  const ev = list[0]!;
  assert.match(ev.data.title, /: 还有 3 站$/, "来源只作标签, 进主人的收件箱 (#1743)");
  assert.equal(ev.source.id, NOTICE_SOURCE_ID, "发送者统一是 通知");
  assert.deepEqual(ev.data.live?.progress, { value: 2, max: 5 });
  assert.deepEqual(ev.actions, [{ id: "stop", label: "结束行程", style: "danger", act: { plugin: METRO_PLUGIN, view: METRO_VIEW } }]);
  assert.deepEqual(w.routes[0]!.channels, ["ws", "mipush", "wxpusher", "webpush"]);
  assert.deepEqual(w.routes[1]!.channels, ["ws"], "静默更新只走长连, 离线推送不再响");
});

test("实时通知: 宿主拒绝不合法的 live 与按钮", async () => {
  const w = world();
  await assert.rejects(w.send({ text: "x", live }), /要和 key 一起给/);
  await assert.rejects(w.send({ text: "x", key: "k", live: { ongoing: true, progress: { value: 6, max: 5 } } }), /live.progress/);
  await assert.rejects(w.send({ text: "x", key: "k", actions: [{ ...stop, view: "别的界面" }] }), /没有界面 别的界面/);
  await assert.rejects(w.send({ text: "x", actions: [stop, stop, stop, stop] }), /最多 3 个/);
  await assert.rejects(w.send({ text: "x", actions: [{ ...stop, call: "1bad" }] }), /按钮 1bad/);
  assert.equal((await w.events()).length, 0);
});

test("实时通知: 外部写入 /events 不能伪造 live 与按钮的 act", () => {
  const r = parseEventInput({ title: "t", live, actions: [{ id: "stop", label: "x", act: { plugin: METRO_PLUGIN, view: METRO_VIEW } }] });
  assert.ok(r.ok);
  assert.equal((r.value.data as { live?: unknown }).live, undefined);
  assert.deepEqual(r.value.actions, [{ id: "stop", label: "x" }]);
});

test("通知按钮可带输入, 定时本机提醒只走长连, unnotify 换成删除墓碑", async () => {
  const w = world();
  const at = Date.now() + 3_600_000;
  await w.send({ text: "8:30 出发", key: "remind:1", at, actions: [{ ...stop, call: "note", label: "备注", input: "写一句" }] });
  const ev = (await w.events())[0]!;
  assert.deepEqual(ev.data.remind, { at });
  assert.equal(ev.actions![0]!.act!.input, "写一句");
  assert.deepEqual(w.routes[0]!.channels, ["ws"], "定时提醒发出时不走离线推送");
  await assert.rejects(w.send({ text: "x", at: Date.now() + 40 * 86_400_000 }), /30 天内/);
  await assert.rejects(w.send({ text: "x", actions: [{ ...stop, input: "" }] }), /input 提示/);
  assert.equal(await w.unsend("remind:1"), true);
  assert.equal((await w.events())[0]!.deleted?.mode, "delete");
  assert.equal(await w.unsend("remind:1"), false);
  assert.equal(await w.unsend("没有"), false);
});
