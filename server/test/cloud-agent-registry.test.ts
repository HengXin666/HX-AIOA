import assert from "node:assert/strict";
import { test } from "node:test";
import { hub, OWNER, row } from "./sdk-fixture";
import { fakeCloud, TOKEN } from "./cloud-agent-fake";

// #1737 P1: 登记清单只回答 "我有哪些网关"; 客户端缓存 24 小时, 过期带 If-None-Match 验, 没变 304, 接入增删改名后 rev 变
const subtle = crypto.subtle as SubtleCrypto & { timingSafeEqual?: (a: ArrayBufferView, b: ArrayBufferView) => boolean };
subtle.timingSafeEqual ??= (a, b) => Buffer.compare(Buffer.from(a.buffer, a.byteOffset, a.byteLength), Buffer.from(b.buffer, b.byteOffset, b.byteLength)) === 0;

const { CLOUD_AGENT_PLUGIN, PATH_CLOUD_AGENT_GATEWAYS, PATH_CLOUD_AGENT_REGISTRY, CA_REGISTRY_TTL_MS, CA_REGISTRY_TTL_S, caRegistryDecide, caRegistryEtag, caRegistryKey, parseCaRegistry } = await import("@hx-aioa/protocol");
const { cloudAgentPlugin } = await import("../src/cloud-agent/plugin");

const BASE = "https://cloud.example.com";

function hosted() {
  const h = hub({ [CLOUD_AGENT_PLUGIN]: cloudAgentPlugin }, [row(CLOUD_AGENT_PLUGIN, { permissions: ["net:*"] })], { [OWNER]: [CLOUD_AGENT_PLUGIN] });
  const routes = h.host.routesOf(CLOUD_AGENT_PLUGIN);
  return async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}, who: unknown = { owner: true }) => {
    const url = new URL(`https://aioa.test${path}`);
    for (const r of routes) {
      const m = r.method === method ? r.re.exec(url.pathname) : null;
      if (!m) continue;
      const req = new Request(url, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
      return r.handler({ req, url, params: m.slice(1), who: who as never, core: h.core as never });
    }
    throw new Error(`没有路由 ${method} ${path}`);
  };
}

test("缓存判定 (切点 cloud-agent.registry.cache 的 core): 没缓存取, 24 小时内命中, 过期验", () => {
  const now = 10 * CA_REGISTRY_TTL_MS;
  assert.equal(caRegistryDecide({ uid: "u1", now }), "fetch");
  assert.equal(caRegistryDecide({ uid: "", cached: { rev: "a", at: now }, now }), "fetch", "没账号不读缓存");
  assert.equal(caRegistryDecide({ uid: "u1", cached: { rev: "a", at: now - 1000 }, now }), "hit");
  assert.equal(caRegistryDecide({ uid: "u1", cached: { rev: "a", at: now - CA_REGISTRY_TTL_MS + 1 }, now }), "hit");
  assert.equal(caRegistryDecide({ uid: "u1", cached: { rev: "a", at: now - CA_REGISTRY_TTL_MS }, now }), "revalidate");
  assert.equal(caRegistryDecide({ uid: "u1", cached: { rev: "a", at: now + 60_000 }, now }), "revalidate", "时钟倒拨当过期");
  assert.equal(caRegistryDecide({ uid: "u1", cached: { rev: "a", at: now - 120_000, ttl: 60 }, now }), "revalidate", "按服务端给的 ttl");
  assert.equal(caRegistryKey("u1"), "ca.registry.u1");
  assert.equal(parseCaRegistry({ gateways: [] }), null, "没 rev 当没缓存");
  assert.deepEqual(parseCaRegistry({ rev: "r", gateways: [{ id: "g", base: BASE, role: "owner", token: "x" }, { id: "h", base: BASE, role: "boss" }] })?.gateways, [{ id: "g", name: "g", base: BASE, role: "owner" }]);
});

test("登记清单: 不带令牌, 不打网关; 同 rev 回 304; 改名, 新增, 删除后 rev 变", async () => {
  const cloud = fakeCloud();
  const real = globalThis.fetch;
  globalThis.fetch = cloud.fetch;
  try {
    const call = hosted();
    const { id } = (await (await call("POST", PATH_CLOUD_AGENT_GATEWAYS, { name: "VPS", base: BASE, token: TOKEN })).json()) as { id: string };
    const n = cloud.calls.length;
    const res = await call("GET", PATH_CLOUD_AGENT_REGISTRY);
    assert.equal(res.status, 200);
    const text = await res.text();
    assert.ok(!text.includes(TOKEN), "清单里没有令牌");
    const reg = parseCaRegistry(JSON.parse(text))!;
    assert.deepEqual(reg.gateways.map((g) => [g.id, g.name, g.base, g.role, g.notify]), [[id, "VPS", BASE, "owner", true]], "新增时已注册回调");
    assert.equal(reg.ttl, CA_REGISTRY_TTL_S);
    assert.equal(res.headers.get("ETag"), caRegistryEtag(reg.rev));
    assert.equal(cloud.calls.length, n, "清单不探健康, 回调都订上了不补注册");
    const same = await call("GET", PATH_CLOUD_AGENT_REGISTRY, undefined, { "If-None-Match": caRegistryEtag(reg.rev) });
    assert.equal(same.status, 304);
    assert.equal(await same.text(), "");
    const revAfter = async () => parseCaRegistry(await (await call("GET", PATH_CLOUD_AGENT_REGISTRY)).json())!.rev;
    await call("PATCH", `${PATH_CLOUD_AGENT_GATEWAYS}/${id}`, { name: "办公室" });
    const renamed = await revAfter();
    assert.notEqual(renamed, reg.rev, "改名后 rev 变");
    assert.equal((await call("GET", PATH_CLOUD_AGENT_REGISTRY, undefined, { "If-None-Match": caRegistryEtag(reg.rev) })).status, 200, "旧 rev 拿到新清单");
    const two = (await (await call("POST", PATH_CLOUD_AGENT_GATEWAYS, { name: "家里", base: BASE, token: TOKEN })).json()) as { id: string };
    const added = await revAfter();
    assert.notEqual(added, renamed, "新增后 rev 变");
    await call("DELETE", `${PATH_CLOUD_AGENT_GATEWAYS}/${two.id}`);
    assert.equal(await revAfter(), renamed, "删回去 rev 回到删前的内容");
    const key = { owner: false, key: { id: "k-agent", userId: OWNER, scopes: [], channels: [] } };
    assert.equal((await call("GET", PATH_CLOUD_AGENT_REGISTRY, undefined, {}, key)).status, 403, "Agent 的 key 拿不到清单");
  } finally {
    globalThis.fetch = real;
  }
});
