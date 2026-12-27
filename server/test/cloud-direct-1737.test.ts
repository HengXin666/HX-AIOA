import assert from "node:assert/strict";
import { test } from "node:test";
import { OWNER } from "./sdk-fixture";
import { memSql } from "./sql";
import { fakeCloud, TOKEN } from "./cloud-agent-fake";

// 主人直连 (#1737 v2 P2 P3): 协议 cloudDirectOps 直调网关, 回的形状与 CF 代理 (server/src/cloud-agent) 对应接口一致
const { ApiFail, cloudDirectFail, cloudDirectOps, directRouteCore, withDirectRotate } = await import("@hx-aioa/protocol");
const { CloudAgentService } = await import("../src/cloud-agent/service");
const { listAccounts, accountQuota } = await import("../src/cloud-agent/account-ops");

const env = { TOKEN_SECRET: "s3cret" } as never;
const BASE = "https://cloud.example.com";

async function setup() {
  const cloud = fakeCloud();
  const s = new CloudAgentService(env, memSql(), "p_hengxin666_cloud_agent_gateway", cloud.fetch, undefined, undefined, OWNER);
  const g = await s.add({ name: "VPS", base: BASE, token: TOKEN }, 1);
  // 客户端那一侧: 同一个假网关, 带管理密钥直调, 错误按协议 cloudDirectFail
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await cloud.fetch(BASE + "/api/v1" + path, { method, headers: { Authorization: `Bearer ${TOKEN}` }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    const text = await res.text();
    const parsed = text ? JSON.parse(text) : null;
    if (!res.ok || !parsed || parsed.ok === false) throw cloudDirectFail(res.status, parsed, text);
    return parsed;
  };
  cloud.calls.length = 0;
  return { cloud, s, id: g.id, ops: cloudDirectOps(call, { gateway: g.id, base: BASE }) };
}

test("读: 工作区, 账号, 会话消息, 回复与 CF 代理同形状", async () => {
  const { s, id, ops } = await setup();
  assert.deepEqual(await ops.workspace(), await s.workspace(id));
  assert.deepEqual(await ops.accounts(), await listAccounts(s, id));
  assert.deepEqual(await ops.agentMessages("bot1", {}), await s.messages(id, "bot1"));
  assert.deepEqual(await ops.reply("bot1", "m1", {}), await s.reply(id, "bot1", "m1"));
});

test("额度: 单账号形状同代理, 网关错误照代理的规矩 (402 原样, 5xx 记 502)", async () => {
  const { s, id, ops } = await setup();
  const direct = await ops.accountQuota("a1").catch((e: unknown) => e);
  const proxied = await accountQuota(s, id, "a1").catch((e: unknown) => e);
  assert.deepEqual(direct instanceof Error ? direct.message : direct, proxied instanceof Error ? proxied.message : proxied);
  const f = cloudDirectFail(402, { ok: false, error: { message: "额度用完", code: "x" } }, "");
  assert.equal(f.status, 402);
  assert.equal(f.code, "cloud_agent");
  assert.equal(cloudDirectFail(503, null, "坏了").status, 502);
  assert.equal(cloudDirectFail(409, { error: { code: "stale_rev", message: "落后" } }, "").code, "stale_rev");
});

test("写: 改账号名经元数据写回, 分组增删与代理同样校验", async () => {
  const { cloud, ops } = await setup();
  const a = await ops.patchAccount("a1", { name: "新名" });
  assert.equal(a.name, "新名");
  assert.ok(cloud.calls.some((c) => c.method === "POST" && c.path === "/workspace/metadata"));
  const g = await ops.addGroup("新分组");
  assert.ok(g.id.startsWith("g_"));
  await assert.rejects(ops.addGroup("新分组"), (e: unknown) => e instanceof ApiFail && e.status === 409);
});

test("切点 cloud-agent.direct.route 的 core: 有地址才直连, 主人用管理密钥", () => {
  assert.deepEqual(directRouteCore({ gateway: "g", role: "owner", method: "GET", path: "/workspace" }, BASE), { base: BASE, auth: "admin" });
  assert.equal(directRouteCore({ gateway: "g", role: "owner", method: "GET", path: "/workspace" }, undefined), null);
});

test("403 自动换 IP: 换一次再发成功; 换满 3 次带说明抛出; 非 403 不换", async () => {
  const wait = async () => undefined;
  let n = 0;
  let rotated = 0;
  const ok = await withDirectRotate(
    async () => (n++ === 0 ? Promise.reject(new ApiFail(403, "cloud_agent", "被拦")) : "好"),
    async () => void rotated++,
    wait,
  );
  assert.equal(ok, "好");
  assert.equal(rotated, 1);
  rotated = 0;
  await assert.rejects(
    withDirectRotate(() => Promise.reject(new ApiFail(403, "cloud_agent", "被拦")), async () => void rotated++, wait),
    (e: unknown) => e instanceof ApiFail && e.status === 403 && /3/.test(e.message),
  );
  assert.equal(rotated, 3);
  rotated = 0;
  await assert.rejects(withDirectRotate(() => Promise.reject(new ApiFail(404, "x", "没有")), async () => void rotated++, wait));
  assert.equal(rotated, 0);
});
