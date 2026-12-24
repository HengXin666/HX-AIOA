import assert from "node:assert/strict";
import { test } from "node:test";
import type { PresenceEntry, PresenceFrame } from "@hx-aioa/protocol";
import { Presence, type WorkSource } from "../src/presence";

// 新连上的客户端补在线状态 (#1315): 子号只补自己所在的群, 与之后推帧 (sockets.toChannel) 的范围一致
const IN = "我在的群";
const OUT = "别人的群";
const working = (id: string): PresenceEntry => ({ id, name: id, work: { state: "working" } });

function presence(): Presence {
  const chats = { chats: () => [{ channel: IN }, { channel: OUT }], chat: () => undefined };
  const sockets = { listeners: () => [], toChannel: () => undefined };
  const rooms = { members: () => [] };
  const work: WorkSource = { workRooms: () => [IN, OUT], workEntries: (ch) => [working(`ctx:${ch}`)] };
  return new Presence(sockets as never, chats as never, rooms as never, () => work);
}

test("补帧: 主人补全部有人的群", () => {
  const got: PresenceFrame[] = [];
  presence().snapshot((f) => got.push(f));
  assert.deepEqual(got.map((f) => f.channel).sort(), [IN, OUT].sort());
});

test("补帧: 子号只补自己所在的群, 群外的工作状态不下发 (之后也收不到它的更新)", () => {
  const got: PresenceFrame[] = [];
  presence().snapshot((f) => got.push(f), (ch) => ch === IN);
  assert.deepEqual(got.map((f) => f.channel), [IN]);
  assert.equal(got[0]?.typing[0]?.id, `ctx:${IN}`);
});
