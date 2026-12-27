import assert from "node:assert/strict";
import { test } from "node:test";
import { GwNextCache, type GwNext } from "../src/ctx/agents-next";

// #23241 第四刀: 人员池的下一次清单存同机房边缘, 前一次落在实例 A, 这次落在实例 B 也一拍代取, 不先进 Hub 问清单
class FakeEdge {
  readonly m = new Map<string, string>();
  async match(u: RequestInfo | URL): Promise<Response | undefined> {
    const v = this.m.get(String(u));
    return v === undefined ? undefined : new Response(v);
  }
  async put(u: RequestInfo | URL, r: Response): Promise<void> {
    this.m.set(String(u), await r.text());
  }
  async delete(u: RequestInfo | URL): Promise<boolean> {
    return this.m.delete(String(u));
  }
}
const n: GwNext = { key: "k1", ws: [{ url: "https://gw.test/api/plugins/cloud-agent/workspace", token: "gw-secret-token", ms: 8000 }], quota: [{ url: "https://gw.test/api/plugins/cloud-agent/quota", token: "gw-secret-token", ms: 30000, until: 5 }] };

test("实例 A 记下的清单, 实例 B 内存没有也从边缘取到并回填; 过了 10 分钟不认; 别的令牌不串", async () => {
  const store = new FakeEdge();
  const edge = { store, secret: "server-secret" };
  const a = new GwNextCache();
  const b = new GwNextCache();
  const now = 1_000_000;
  assert.equal(await b.find("who1", edge, now), null, "谁都没记着");
  await a.save("who1", n, edge, now);
  assert.equal(b.get("who1", now + 1), null, "B 的内存没有");
  assert.deepEqual(await b.find("who1", edge, now + 1), n, "B 从边缘取到");
  assert.deepEqual(b.get("who1", now + 2), n, "回填 B 的内存");
  assert.equal(await new GwNextCache().find("who1", edge, now + 10 * 60_000 + 1), null, "过了 10 分钟不认");
  assert.equal(await new GwNextCache().find("who2", edge, now + 1), null, "别的令牌没有");
  // 把 who1 的密文挪到 who2 的键下也解不开
  const [k, v] = [...store.m.entries()][0]!;
  store.m.set(k.replace("who1", "who2"), v);
  assert.equal(await new GwNextCache().find("who2", edge, now + 1), null, "别的令牌那条密文解不开");
  assert.ok(!v.includes("gw-secret-token"), "边缘只存密文");
  assert.equal(await new GwNextCache().find("who1", { store, secret: "other" }, now + 1), null, "换了服务端密钥解不开");
});

test("存空两处都删; 没有边缘 (node 或没密钥) 只用内存", async () => {
  const store = new FakeEdge();
  const edge = { store, secret: "s" };
  const a = new GwNextCache();
  await a.save("who1", n, edge, 1);
  await a.save("who1", null, edge, 2);
  assert.equal(store.m.size, 0);
  assert.equal(await new GwNextCache().find("who1", edge, 3), null);
  const plain = new GwNextCache();
  await plain.save("who1", n, null, 1);
  assert.deepEqual(await plain.find("who1", null, 2), n);
});
