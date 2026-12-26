import assert from "node:assert/strict";
import { test } from "node:test";
import { NOTICE_SOURCE_ID, SYSTEM_CHANNEL, type EventEnvelope, type RouteInfo } from "@hx-aioa/protocol";
import { emitNotice } from "../src/notice/emit";
import { OWNER_UID, chatCore } from "./chat-core";

// #1743: 系统提醒三档, 只有要我处理的才推送; 执行日志不生成消息; 发送者只有一个
function world() {
  const t = chatCore([]);
  Object.assign(t.core, { files: { track: async () => {} } });
  const routes: RouteInfo[] = [];
  const real = t.core.pipeline.fromInput.bind(t.core.pipeline);
  t.core.pipeline.fromInput = (input, origin, fixed) => (fixed && routes.push(fixed), real(input, origin, fixed));
  const inbox = async () => (await t.core.store.inChannel(SYSTEM_CHANNEL, 0, 100)) as EventEnvelope[];
  return { core: t.core, routes, inbox };
}
const via = { id: "system:hengxin666.hxoa", name: "hxoa" };

test("log 档不生成任何消息 (定了计划, 在验证, 要交付)", async () => {
  const w = world();
  for (const text of ["hark 定了新计划", "hark 在验证", "hark 要交付"]) assert.deepEqual(await emitNotice(w.core, { uid: OWNER_UID, via, kind: "x", level: "log", text }), { posted: false });
  assert.equal((await w.inbox()).length, 0);
  assert.equal(w.routes.length, 0);
});

test("need_me 进收件箱并全通道推送, 发送者统一是 通知, 来源只作标签; 撤掉换成删除墓碑", async () => {
  const w = world();
  await emitNotice(w.core, { uid: OWNER_UID, via, kind: "hengxin666.hxoa", level: "need_me", key: "down:a", title: "家里 连不上了", text: "已经 10 分钟连不上" });
  const [ev] = await w.inbox();
  assert.equal(ev!.source.id, NOTICE_SOURCE_ID);
  assert.equal(ev!.data.title, "hxoa: 家里 连不上了");
  assert.equal(ev!.priority, "need_me");
  assert.deepEqual(w.routes[0]!.channels, ["ws", "mipush", "wxpusher", "webpush"]);
  assert.deepEqual(await emitNotice(w.core, { uid: OWNER_UID, via, kind: "hengxin666.hxoa", level: "need_me", key: "down:a", text: "", retract: true }), { posted: true, id: ev!.id });
  assert.equal((await w.inbox())[0]!.deleted?.mode, "delete");
  assert.equal(w.routes.length, 1, "撤掉不推送");
});

test("result 档静默进所属群, 不进收件箱", async () => {
  const w = world();
  await emitNotice(w.core, { uid: OWNER_UID, via, kind: "x", level: "result", room: "g1", text: "PR 合了" });
  assert.equal((await w.inbox()).length, 0);
  assert.equal(w.routes[0]!.action, "silent");
  assert.deepEqual(w.routes[0]!.channels, ["ws"]);
});
