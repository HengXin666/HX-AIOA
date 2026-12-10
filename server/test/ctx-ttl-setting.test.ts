import assert from "node:assert/strict";
import { test } from "node:test";
import { CTX_SETTING_TTL, CTX_TTL_DEFAULT_DAYS, PATH_SETTINGS, type CtxGrant } from "@hx-aioa/protocol";
import { CONFIG_ROUTES } from "../src/api-config";
import { Config } from "../src/config";
import { CTX_GRANT_ROUTES } from "../src/ctx/grants-api";
import { CtxService } from "../src/ctx/service";
import { call, chatCore, ownerWho } from "./chat-core";

// 外接令牌默认有效期 ctxTtlDays (#472): 写设置时校验, 颁发不带 ttlDays 时用它
const DAY = 86_400_000;
const GRANTS = "/api/v1/ctx-grants";

function fakeStorage() {
  const kv = new Map<string, unknown>();
  return { get: async (k: string) => kv.get(k), put: async (k: string, v: unknown) => void kv.set(k, v), delete: async (k: string) => kv.delete(k) } as unknown as DurableObjectStorage;
}

function setup() {
  const t = chatCore();
  const config = new Config(fakeStorage());
  Object.assign(t.core, { ctx: new CtxService(t.sql, null, () => t.core), config });
  const patch = (body: unknown) => call(t.core, CONFIG_ROUTES, ownerWho, "PATCH", PATH_SETTINGS, body).catch((e) => ({ status: e.status as number, body: {} as Record<string, unknown> }));
  const issue = async (name: string, more: Record<string, unknown> = {}) => {
    const r = await call(t.core, CTX_GRANT_ROUTES, ownerWho, "POST", GRANTS, { kind: "local", name, scope: { kind: "room", channel: "1001" }, perms: ["read"], ...more });
    const g = r.body.grant as CtxGrant;
    return (g.expires - g.created) / DAY;
  };
  return { config, patch, issue };
}

test("ctxTtlDays: 不是 1 到 365 的整数一律 400, 不落库", async () => {
  const t = setup();
  for (const bad of [0, -3, 366, 1.5, "30", true]) {
    const r = await t.patch({ [CTX_SETTING_TTL]: bad });
    assert.equal(r.status, 400, `${String(bad)} 应当被拒`);
  }
  assert.equal(CTX_SETTING_TTL in (await t.config.settings()), false);
});

test("ctxTtlDays: 合法值存下, 颁发不带 ttlDays 时按它算到期, 带了以请求为准; null 恢复默认", async () => {
  const t = setup();
  assert.equal(await t.issue("默认"), CTX_TTL_DEFAULT_DAYS);
  const r = await t.patch({ [CTX_SETTING_TTL]: 30 });
  assert.equal(r.status, 200);
  assert.equal((r.body.settings as Record<string, unknown>)[CTX_SETTING_TTL], 30);
  assert.equal(await t.issue("按设置"), 30);
  assert.equal(await t.issue("自带", { ttlDays: 7 }), 7);
  assert.equal((await t.patch({ [CTX_SETTING_TTL]: 365 })).status, 200);
  assert.equal(await t.issue("上限"), 365);
  assert.equal((await t.patch({ [CTX_SETTING_TTL]: null })).status, 200);
  assert.equal(await t.issue("恢复"), CTX_TTL_DEFAULT_DAYS);
});
