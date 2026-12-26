import assert from "node:assert/strict";
import { test } from "node:test";
import type { CtxAgents, CtxGrant } from "@hx-aioa/protocol";
import { resetAccountQuotaCache } from "../src/cloud-agent/account-ops";
import { knownQuota, rememberQuota, resetKnownQuota } from "../src/cloud-agent/quota-known";
import { CloudAgentService } from "../src/cloud-agent/service";
import { agents } from "../src/ctx/agents-route";
import { CtxStore } from "../src/ctx/store";
import { memSql } from "./sql";

// #1810: 网关整份 /quota 准时回来, 但挂住的账号带 quota_timeout; 这些账号用最近可信读数, 不因一次超时退回 额度未知
const env = { TOKEN_SECRET: "s3cret" } as never;
const ISSUER = "u_1810";
const GROUPS = [{ id: "g_root_idle", name: "未使用" }, { id: "g3", name: "空闲", parentId: "g_root_idle" }];

async function setup() {
  resetKnownQuota();
  resetAccountQuotaCache();
  const ws = {
    groups: GROUPS,
    bots: [0, 1].map((i) => ({ id: `bot${i}`, name: `人${i}`, groupId: "g3", activeAccountId: `a${i}` })),
    accounts: Object.fromEntries([0, 1].map((i) => [`a${i}`, { id: `a${i}`, handle: `${i}@x.com`, platform: "hark" }])),
  };
  const fetch = (async (input: RequestInfo | URL) => {
    const path = new URL(String(input)).pathname.replace("/api/v1", "");
    if (path === "/health") return Response.json({ ok: true });
    if (path === "/workspace") return Response.json({ ok: true, workspace: ws });
    if (path === "/quota") return Response.json({ ok: true, quotas: [{ accountId: "a0", platform: "hark", quota: { dailyUsed: 20, dailyLimit: 100 } }, { accountId: "a1", error: { code: "quota_timeout", message: "额度查询超过 5000 ms" } }] });
    return Response.json({ ok: false }, { status: 404 });
  }) as typeof globalThis.fetch;
  const svc = new CloudAgentService(env, memSql(), "t_gateway", fetch, "t_sent", "t_delivery", ISSUER);
  const added = await svc.add({ name: "VPS", base: "https://gw.example.com", token: "tok" }, 1);
  const hub = { of: () => svc, ownerOf: () => ISSUER };
  const core = { l2a: { on: () => true, get: () => hub, aspects: () => [] }, ctx: { store: new CtxStore(memSql()) } } as never;
  const grant: CtxGrant = { id: "ctx_1810", name: "调度", uid: ISSUER, kind: "local", scope: { kind: "room", channel: "1" }, perms: ["read", "dispatch"], triggers: ["mention"], prefix: "", created: 1, expires: 9e15 };
  const list = async (q: string) => {
    const url = new URL(`https://aioa.example.com/api/v1/ctx/agents?${q}`);
    return (await (await agents({ core, grant, url, params: [], req: new Request(url) } as never)).json()) as CtxAgents;
  };
  return { gw: added.id, list };
}

test("#1810 整份 /quota 里单个账号 quota_timeout: 用它最近可信读数, 读到的记成最近读数", async () => {
  const t = await setup();
  rememberQuota(ISSUER, t.gw, [{ accountId: "a1", meters: [{ id: "d", label: "日", used: 40, limit: 100, unit: "count" }] }]);
  const r = await t.list("quota=1");
  const by = new Map(r.agents.map((a) => [a.agentId, a]));
  assert.equal(by.get("bot0")?.quotaLeft, 80);
  assert.equal(by.get("bot1")?.quotaLeft, 60, "超时的账号回落到最近读数");
  assert.equal(by.get("bot1")?.quotaError, undefined, "有可信读数时不再标错");
  assert.equal(knownQuota(ISSUER, t.gw, "a0")?.accountId, "a0", "整份里读到的记下");
});

test("#1810 超时的账号没有最近读数: 照旧带错, 不编额度", async () => {
  const t = await setup();
  const r = await t.list("quota=1");
  const a1 = r.agents.find((a) => a.agentId === "bot1");
  assert.equal(a1?.quotaLeft, undefined);
  assert.match(a1?.quotaError ?? "", /5000 ms/);
});
