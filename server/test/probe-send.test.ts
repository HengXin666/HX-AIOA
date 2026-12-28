import assert from "node:assert/strict";
import { test } from "node:test";
import { API_SEND_PATH } from "@hx-aioa/protocol";
import { handleHttp } from "../src/api";
import type { Core } from "../src/core";
import { Pipeline } from "../src/pipeline";
import { Registry } from "../src/registry";
import { BASE, chatCore } from "./chat-core";

// 探针告警 (tools/probe.mjs) 用探针自己的 key 走 /api/send 发给母号, 请求体与探针一致
function hub() {
  const t = chatCore();
  const registry = new Registry(t.sql);
  const config = { rules: async () => [], settings: async () => ({}), tz: async () => "Asia/Shanghai" };
  const pipeline = new Pipeline({} as never, {} as never, t.store, config as never, {} as never, t.core.sockets, {} as never);
  Object.assign(t.core, { registry, config, pipeline, env: { AUTH_TOKEN: "owner-secret" }, l2a: { aspects: () => [], routes: () => [] } });
  const send = async (key: string, text: string) => {
    const body = JSON.stringify({ src: "probe-vps", body: { kind: "text", text } });
    const res = await handleHttp(t.core as Core, new Request(BASE + API_SEND_PATH, { method: "POST", headers: { Authorization: `Bearer ${key}` }, body }));
    return { status: res.status, body: (await res.json()) as { seq?: number } };
  };
  return { registry, send };
}

test("探针 key 发告警到 /api/send: 200, 有 seq", async () => {
  const h = hub();
  const { key } = await h.registry.createKey({ name: "探针 vps", scopes: ["probe"], subject: "vps" });
  const r = await h.send(key, "主机 vps 占用高, 连续 3 分钟超限: CPU 97.9% (阈值 90%)");
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.ok((r.body.seq ?? 0) > 0);
});

test("既没有 messages:send 也不是探针的 key 仍然 403", async () => {
  const h = hub();
  const { key } = await h.registry.createKey({ name: "只读", scopes: ["events:read"] });
  assert.equal((await h.send(key, "x")).status, 403);
});
