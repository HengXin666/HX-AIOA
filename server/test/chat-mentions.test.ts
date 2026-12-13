import assert from "node:assert/strict";
import { test } from "node:test";
import { roomMentions } from "../src/chat";

// #661: 按 mentions 投递时只认本群里的人, 群外成员丢掉, 重复的只留一个
const inRoom = (uid: string) => uid === "u_in" || uid === "u_owner";

test("群外成员不进 mentions", () => {
  assert.deepEqual(roomMentions(["u_in", "u_out"], inRoom), ["u_in"]);
});

test("重复成员只出现一次, 全体与 Agent 记号照留", () => {
  assert.deepEqual(roomMentions(["u_in", "all", "u_in", "agent:k1", "ctx:g1", "ctx:g1", "u_owner"], inRoom), ["u_in", "all", "agent:k1", "ctx:g1", "u_owner"]);
});
