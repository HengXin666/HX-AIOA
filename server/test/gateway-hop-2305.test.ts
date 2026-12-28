import assert from "node:assert/strict";
import { test } from "node:test";
import { bridgeFailReason, cloudTimeoutText, dispatchFailOf, gatewayHopOf, GATEWAY_HOP_LABEL, MENTION_REASON, type CloudMessage } from "@hx-aioa/protocol";
import { hopRetry, landedIn } from "../src/cloud-agent/session-send";

// #2305: 网关没送到的原因不截断, 网关一跳分类, 额度用完单列; 超时先核对话再重来一次
const POST_TIMEOUT = cloudTimeoutText("POST", "/accounts/acc_hark_tmphkpro13nhtpgf0_vking_cc/projects/1bd3c0d9-af76-4362-9d1e-0c4f5a6b7c8d/messages", 20_000);
const GET_TIMEOUT = cloudTimeoutText("GET", "/workspace", 20_000);
const timeoutErr = (m: string) => Object.assign(new Error(m), { timedOut: true });

test("原因保留整句, 不在路径中间截断", () => {
  const r = bridgeFailReason("sendFail", POST_TIMEOUT);
  assert.ok(r.includes(POST_TIMEOUT), r);
  assert.ok(r.includes("20 秒没回"), "看得到是超时");
});

test("网关一跳四类", () => {
  assert.equal(gatewayHopOf(GET_TIMEOUT), "pre_send_timeout");
  assert.equal(gatewayHopOf(POST_TIMEOUT), "send_timeout");
  assert.equal(gatewayHopOf("云端接口返回 502"), "upstream_status");
  assert.equal(gatewayHopOf("连不上云端: fetch failed"), "unreachable");
  assert.equal(gatewayHopOf("网关离线"), undefined);
  assert.equal(bridgeFailReason("sendFail", GET_TIMEOUT), `网关没送到 [${GATEWAY_HOP_LABEL.pre_send_timeout}] (${GET_TIMEOUT}), 请接入它的人看下网关后再 @`);
  assert.equal(bridgeFailReason("sendFail", "网关离线"), "网关没送到 (网关离线), 请接入它的人看下网关后再 @", "认不出不贴类别, 老写法不变");
  assert.equal(bridgeFailReason("sendFail"), MENTION_REASON.sendFail);
});

test("额度用完单独一句, 派活统计仍归没额度", () => {
  const r = bridgeFailReason("quota", "You've reached your plan's usage limit.");
  assert.ok(r.startsWith("额度用完 ("), r);
  assert.ok(!r.includes("网关没送到"));
  assert.equal(dispatchFailOf({ reason: r }), "no_quota");
});

test("发之前读超时: 不看对话, 直接重来一次", async () => {
  let n = 0;
  const out = await hopRetry(async () => (++n === 1 ? Promise.reject(timeoutErr(GET_TIMEOUT)) : "ok"), undefined, 1);
  assert.equal(out, "ok");
  assert.equal(n, 2);
});

test("发消息超时: 对话里已有这条就当已送达, 不重发", async () => {
  let n = 0;
  const out = await hopRetry(async () => { n++; throw timeoutErr(POST_TIMEOUT); }, async () => "landed", 1);
  assert.equal(out, "landed");
  assert.equal(n, 1, "没有重发");
});

test("发消息超时且对话里没有: 重来一次, 第二次还失败原样抛", async () => {
  let n = 0;
  await assert.rejects(hopRetry(async () => { n++; throw timeoutErr(POST_TIMEOUT); }, async () => undefined, 1), /20 秒没回/);
  assert.equal(n, 2);
});

test("不是超时不重来", async () => {
  let n = 0;
  await assert.rejects(hopRetry(async () => { n++; throw new Error("云端接口返回 500"); }, undefined, 1));
  assert.equal(n, 1);
});

test("landedIn 只认发起之后的同文用户消息", () => {
  const m = (id: string, role: CloudMessage["role"], text: string, createdAt: number): CloudMessage => ({ id, role, text, blocks: [], createdAt });
  const list = [m("a", "user", "做 #1", 50), m("b", "assistant", "做 #1", 200), m("c", "user", "做 #1 ", 200)];
  assert.equal(landedIn(list, "做 #1", 100)?.id, "c");
  assert.equal(landedIn(list, "别的", 0), undefined);
});
