import assert from "node:assert/strict";
import { test } from "node:test";
import { OWNER } from "./sdk-fixture";
import { memSql } from "./sql";

// #1158: 网关回 402 (额度用完) 原样带回, 不再记成 502 让调度方白重试; 送接入说明失败时 402 / 429 保留状态码, 其余仍 502
const P = await import("@hx-aioa/protocol");
const { CloudAgentService } = await import("../src/cloud-agent/service");
const { deliverFail } = await import("../src/ctx/grant-points");
const { ApiFail } = await import("../src/http");

const env = { TOKEN_SECRET: "s3cret" } as never;

async function setup(status: number) {
  const fetch = (async (input: RequestInfo | URL) => {
    const k = new URL(String(input)).pathname.replace("/ba/api/v1", "");
    if (!k.startsWith("/bots/")) return Response.json({ ok: true, workspace: { groups: [], bots: [], accounts: {} } });
    return Response.json({ ok: false, error: { message: "账号额度用完, 08:00 恢复" } }, { status });
  }) as typeof globalThis.fetch;
  const s = new CloudAgentService(env, memSql(), "p_ca_gw", fetch, "p_ca_sent", "p_ca_dl", OWNER);
  const g = await s.add({ name: "VPS", base: "https://cloud.example.com/ba", token: "t_1" }, 1);
  return { s, id: g.id };
}

test("上游 402 原样带回状态码与原话; 500 仍记 502", async () => {
  const q = await setup(402);
  await assert.rejects(q.s.call(q.id, "POST", "/bots/b1/messages", { text: "x" }), (e: unknown) => e instanceof ApiFail && e.status === 402 && e.message === "账号额度用完, 08:00 恢复");
  const bad = await setup(500);
  await assert.rejects(bad.s.call(bad.id, "POST", "/bots/b1/messages", { text: "x" }), (e: unknown) => e instanceof ApiFail && e.status === 502);
});

test("deliverFail: 402 / 429 保留, 其余 (含 409, 普通异常) 记 502, 原话带上", () => {
  for (const s of P.QUOTA_STATUSES) assert.equal(deliverFail(new ApiFail(s, "cloud_agent", "额度用完")).status, s);
  assert.equal(deliverFail(new ApiFail(409, "cloud_agent", "忙")).status, 502);
  const plain = deliverFail(new Error("连不上"));
  assert.equal(plain.status, 502);
  assert.match(plain.message, /连不上$/);
});

test("操作状态原因: 402 归 no_quota", () => {
  assert.equal(P.ctxOpReasonOf({ status: 402, message: "Payment Required" }), "no_quota");
});
