import assert from "node:assert/strict";
import { test } from "node:test";
import { HookFetchCache } from "../src/cloud-agent/hook-worker";

// #23241 首条不陪等: 会话地址存同机房边缘, 运行事件落在实例 A 学到的地址, 首条落在实例 B 也能先取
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
const f = { url: "https://gw.test/api/accounts/acc/projects/p1/messages?limit=50", token: "t1", ms: 5000 };
const flush = () => new Promise((r) => setTimeout(r, 0));

test("实例 A 记下的地址, 实例 B 内存没有也从边缘取到并回填; 过了时限不认", async () => {
  const edge = new FakeEdge();
  const a = new HookFetchCache(512, () => edge as never);
  const b = new HookFetchCache(512, () => edge as never);
  const now = 1_000_000;
  assert.equal(await b.find("gw", "acc", "p1", now), undefined, "谁都没记着");
  a.set("gw", { accountId: "acc", projectId: "p1", f }, now);
  await flush();
  assert.equal(b.get("gw", "acc", "p1", now + 1), undefined, "B 的内存没有");
  assert.deepEqual(await b.find("gw", "acc", "p1", now + 1), f, "B 从边缘取到");
  assert.deepEqual(b.get("gw", "acc", "p1", now + 2), f, "回填 B 的内存");
  const c = new HookFetchCache(512, () => edge as never);
  assert.equal(await c.find("gw", "acc", "p1", now + 3_600_000), undefined, "过了一小时不认");
  assert.equal(await c.find("gw", "acc", "p2", now + 1), undefined, "别的会话不串");
});

test("drop 两层都丢; 没有 caches (node) 只用内存", async () => {
  const edge = new FakeEdge();
  const a = new HookFetchCache(512, () => edge as never);
  a.set("gw", { accountId: "acc", projectId: "p1", f }, 1);
  await flush();
  a.drop("gw", "acc", "p1");
  await flush();
  assert.equal(edge.m.size, 0);
  assert.equal(await new HookFetchCache(512, () => edge as never).find("gw", "acc", "p1", 2), undefined);
  const plain = new HookFetchCache(512, () => null);
  plain.set("gw", { accountId: "acc", projectId: "p1", f }, 1);
  assert.deepEqual(await plain.find("gw", "acc", "p1", 2), f);
});
