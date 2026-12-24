import assert from "node:assert/strict";
import { test } from "node:test";
import { CLOUD_AGENT_MEDIA_TIMEOUT_MS } from "@hx-aioa/protocol";
import { SESSION_SEND_ASPECTS } from "../src/cloud-agent/session-send";

// #691: 切点 agent.session.send 的 media 转成网关发消息的 media 字段, 带图时放宽超时; 不带图时请求体与以前一样
function hubOf() {
  const calls: unknown[][] = [];
  const svc = {
    send: async (...a: unknown[]) => (calls.push(["send", ...a]), { accepted: true, accountId: "acc", projectId: "p9", messageId: "m1" }),
    sendToProject: async (...a: unknown[]) => (calls.push(["project", ...a]), { accepted: true, projectId: String(a[2]), messageId: "m2" }),
  };
  return { calls, hub: { ownerOf: () => "u1", of: () => svc } as never };
}

test("网关发消息带图 (#691): media 原样进请求体, 超时放宽; 没图不加字段", async () => {
  const { calls, hub } = hubOf();
  const send = SESSION_SEND_ASPECTS["agent.session.send"]!;
  const media = [{ name: "a.png", mimeType: "image/png", data: "QUFB" }];
  const base = { uid: "u1", gateway: "gw", agentId: "bot1", title: "Hark", text: "看图" };
  const next = async () => ({});
  await send(hub, { point: "agent.session.send", input: { ...base, accountId: "acc", projectId: "p1", media } }, next, {} as never);
  await send(hub, { point: "agent.session.send", input: { ...base, media } }, next, {} as never);
  await send(hub, { point: "agent.session.send", input: base }, next, {} as never);
  assert.deepEqual(calls[0], ["project", "gw", "acc", "p1", "看图", { media }, CLOUD_AGENT_MEDIA_TIMEOUT_MS, true]);
  assert.deepEqual(calls[1], ["send", "gw", "bot1", "看图", undefined, { media }, CLOUD_AGENT_MEDIA_TIMEOUT_MS, true]);
  assert.deepEqual(calls[2], ["send", "gw", "bot1", "看图", undefined, {}, undefined, true]);
});
