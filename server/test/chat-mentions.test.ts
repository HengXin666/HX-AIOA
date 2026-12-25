import assert from "node:assert/strict";
import { test } from "node:test";
import { agentSourceMentions, roomMentions } from "../src/chat";

// #661: 按 mentions 投递时只认本群里的人, 群外成员丢掉, 重复的只留一个
const inRoom = (uid: string) => uid === "u_in" || uid === "u_owner";

test("群外成员不进 mentions", () => {
  assert.deepEqual(roomMentions(["u_in", "u_out"], inRoom), ["u_in"]);
});

test("重复成员只出现一次, 全体与 Agent 记号照留", () => {
  assert.deepEqual(roomMentions(["u_in", "all", "u_in", "agent:k1", "ctx:g1", "ctx:g1", "u_owner"], inRoom), ["u_in", "all", "agent:k1", "ctx:g1", "u_owner"]);
});

// #1382: 成员拿不到 keyId, 用 agentsrc:<sourceId> @ 群密钥 Agent; 服务端按本群 Agent 名单换成 agent:<keyId>, 不在本群的丢掉
const agents = [{ keyId: "k1", sourceId: "agent:src1" }, { keyId: "k2", sourceId: "agent:src2" }];

test("agentsrc 按本群名单换成 agent:<keyId>, 其它记号原样", () => {
  assert.deepEqual(agentSourceMentions(["u_in", "agentsrc:agent:src2", "all", "ctx:g1", "agent:k1"], agents), ["u_in", "agent:k2", "all", "ctx:g1", "agent:k1"]);
});

test("不在本群的 sourceId 丢掉, 没有 Agent 名单时全丢", () => {
  assert.deepEqual(agentSourceMentions(["agentsrc:agent:other", "u_in"], agents), ["u_in"]);
  assert.deepEqual(agentSourceMentions(["agentsrc:agent:src1"], []), []);
});
