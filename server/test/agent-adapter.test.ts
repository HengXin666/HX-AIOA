import assert from "node:assert/strict";
import { test } from "node:test";
import { agentAdapterOf, BASE_AGENT_ADAPTER, BaseAgentAdapter, bareMessageId, HarkAgentAdapter, ipRefusedText, manualProducts, type AgentAdapter, type AgentProduct } from "@hx-aioa/protocol";
import { adapterFor, grantScope } from "../src/ctx/grant-points";

// #1167 按产品多态的 Agent 适配器: 非特例产品用 Base, Hark 用 HarkAgentAdapter; 服务端经切点 agent.adapter.resolve 选, 插件可认领或包住
type Out = { adapter: AgentAdapter };
type Advice = { plugin: string; run: (x: { product?: AgentProduct }, next: (y?: { product?: AgentProduct }) => Promise<Out>) => Promise<Out> };
const coreWith = (advices: Record<string, Advice[]>) => ({ l2a: { aspects: (p: string) => advices[p] ?? [] } }) as never;

class MuseAdapter extends BaseAgentAdapter {
  override readonly product: AgentProduct = "muse";
  override guide(): string {
    return "muse 自己的指南";
  }
}
class GrokAdapter extends BaseAgentAdapter {
  override readonly product: AgentProduct = "grok";
  override manualSession(): boolean {
    return true;
  }
}
// 插件认领自己的产品: p === mine ? 我的 : next()
const claim = (plugin: string, a: AgentAdapter): Advice => ({ plugin, run: async (x, next) => (x.product === a.product ? { adapter: a } : next()) });

test("内置: Hark 走手动贴 (没接网关账号时), 其余产品用 Base 走网关; 只有 Hark 算只在自己对话里派活", () => {
  assert.equal(agentAdapterOf("hark").sessionVia(), "manual");
  assert.equal(agentAdapterOf("hark").sessionVia({ gateway: "g", agentId: "a" }), "gateway", "选了网关账号 (#640) 就走网关");
  assert.equal(agentAdapterOf("muse"), BASE_AGENT_ADAPTER);
  assert.equal(agentAdapterOf(undefined).sessionVia(), "gateway");
  assert.deepEqual(manualProducts(), ["hark"]);
  assert.equal(bareMessageId("hark_m1"), "m1");
  assert.equal(bareMessageId("m1"), "m1");
  assert.equal(ipRefusedText("403 hark_forbidden"), true);
  assert.equal(ipRefusedText("upstream 403"), true, "Base 认 403");
  assert.equal(ipRefusedText("timeout"), false);
});

test("切点 agent.adapter.resolve: 没有插件时同内置表", async () => {
  const core = coreWith({});
  assert.ok((await adapterFor(core, "hark")) instanceof HarkAgentAdapter);
  assert.equal(await adapterFor(core, "grok"), BASE_AGENT_ADAPTER);
});

test("两个插件各认领一个产品, 同时启用互不覆盖; Hark 与其余照旧", async () => {
  const muse = new MuseAdapter();
  const grok = new GrokAdapter();
  const core = coreWith({ "agent.adapter.resolve": [claim("p.muse", muse), claim("p.grok", grok)] });
  assert.equal(await adapterFor(core, "muse"), muse);
  assert.equal(await adapterFor(core, "grok"), grok);
  assert.ok((await adapterFor(core, "hark")) instanceof HarkAgentAdapter);
  assert.equal(await adapterFor(core, "other"), BASE_AGENT_ADAPTER);
  assert.equal((await adapterFor(core, "muse")).guide(() => "通用"), "muse 自己的指南");
  assert.equal((await adapterFor(core, "grok")).sessionVia(), "manual", "grok 插件把会话改成手动贴");
});

test("插件包住 HarkAdapter 只改一项: 改的那项生效, 其余仍是 Hark 的", async () => {
  const wrap: Advice = {
    plugin: "p.hark-guide",
    run: async (x, next) => {
      const { adapter } = await next();
      if (x.product !== "hark") return { adapter };
      return { adapter: Object.assign(Object.create(adapter) as AgentAdapter, { guide: () => "给 Hark 也带指南" }) };
    },
  };
  const core = coreWith({ "agent.adapter.resolve": [wrap] });
  const a = await adapterFor(core, "hark");
  assert.equal(a.guide(() => "x"), "给 Hark 也带指南");
  assert.equal(a.sessionVia(), "manual", "别的仍是 Hark 的");
  assert.equal(a.bareMessageId("hark_1"), "1");
  assert.equal((await adapterFor(core, "muse")).guide(() => "通用"), "通用", "别的产品不受影响");
});

test("agent.grant.scope 的 core 走适配器: Hark 手动贴只留读与发且只有我能 @, 接了网关账号只读群里都能 @; 其他产品原样", async () => {
  const core = coreWith({});
  const base = { uid: "u", kind: "cloud-user" as const, perms: ["read", "listen", "send", "dispatch"] as never, workspace: false };
  assert.deepEqual(await grantScope(core, { ...base, product: "hark" }), { perms: ["read", "send"], mention: { mode: "self" } });
  assert.deepEqual(await grantScope(core, { ...base, product: "hark", target: { gateway: "g", agentId: "a" } }), { perms: ["read"], mention: { mode: "all" } });
  assert.deepEqual(await grantScope(core, { ...base, product: "muse", mention: { mode: "all" } }), { perms: ["read", "listen", "send", "dispatch"], mention: { mode: "all" } });
});
