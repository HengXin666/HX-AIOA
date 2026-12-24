import assert from "node:assert/strict";
import { test } from "node:test";
import { AOP_POINTS, type AopPointDef } from "@hx-aioa/protocol";
import { aop, runChain, type ChainAspect, type RunSpec } from "../src/aop/run";
import type { Core } from "../src/core";
import { ApiFail } from "../src/http";
import { PluginHost } from "../src/plugins/sdk/host";
import { memSql } from "./sql";

// 通用切面运行时 (#1168, docs/design/aop.md 第 3.3 / 3.4 / 3.8 节): 显式声明 mode / writes / claim 的切面, 与没声明的旧切面
const DELIVER = "agent.trigger.deliver";
const FORWARD = "agent.mention.forward";
const REVOKE = "agent.grant.revoke";
const def = (p: string) => (AOP_POINTS as Record<string, AopPointDef>)[p]!;
const packet = (plugin?: string) => ({ agent: { keyId: "k", sourceId: "s", name: plugin ?? "Claude", reads: [], created: 1, ...(plugin ? { plugin } : {}) }, channel: "g1", seq: 7, by: "u1", text: "@x 看看", title: "任务", prompt: "正文" });
type Packet = ReturnType<typeof packet>;

/** 3.4 的两个插件: 认领自己归属的入参自己送, 否则交给下一层; sent 记谁送的。 */
function claimers(sent: string[]): ChainAspect[] {
  const mk = (id: string): ChainAspect => ({
    plugin: id,
    mode: "around",
    run: async (x: Packet, next) => (x.agent.plugin === id ? (sent.push(id), { handled: true }) : next()),
  });
  return [mk("y.foo"), mk("x.hark")];
}

test("3.4 两插件各自条件短路: @Foo 只有 y.foo 送, @Hark 只有 x.hark 送, @Claude 两个都放行到 core", async () => {
  const spec: RunSpec = { point: DELIVER, def: def(DELIVER), claim: (i) => [(i as Packet).agent.plugin ?? ""].filter(Boolean) };
  for (const [plugin, want] of [["y.foo", ["y.foo"]], ["x.hark", ["x.hark"]], [undefined, []]] as const) {
    const sent: string[] = [];
    let core = 0;
    const out = await runChain(spec, claimers(sent), packet(plugin), async () => (core++, { handled: false }));
    assert.deepEqual(sent, want);
    assert.equal(core, plugin ? 0 : 1);
    assert.equal(out.handled, !!plugin);
  }
});

test("3.4 经 aop.run: 链从插件宿主来, 两个插件同时启用不冲突; 停掉一个另一个照常", async () => {
  const sent: string[] = [];
  let chain = claimers(sent);
  const core = { l2a: { aspects: (p: string) => (p === DELIVER ? chain : []) }, users: { get: () => null, ownerId: () => "u_owner" } } as unknown as Core;
  const inner = async () => ({ handled: false });
  assert.equal((await aop.run(core, DELIVER, packet("y.foo") as never, inner)).handled, true);
  assert.equal((await aop.run(core, DELIVER, packet("x.hark") as never, inner)).handled, true);
  assert.equal((await aop.run(core, DELIVER, packet() as never, inner)).handled, false);
  chain = chain.filter((a) => a.plugin !== "y.foo");
  assert.equal((await aop.run(core, DELIVER, packet("y.foo") as never, inner)).handled, false);
  assert.equal((await aop.run(core, DELIVER, packet("x.hark") as never, inner)).handled, true);
  assert.deepEqual(sent, ["y.foo", "x.hark", "x.hark"]);
});

test("claim 不只归自己时不许短路: 截别人的包按出错处理, 用原入参调 next", async () => {
  const spec: RunSpec = { point: DELIVER, def: def(DELIVER), claim: (i) => [(i as Packet).agent.plugin ?? ""] };
  const greedy: ChainAspect = { plugin: "y.foo", mode: "around", run: async () => ({ handled: true }) };
  let core = 0;
  const out = await runChain(spec, [greedy], packet("x.hark"), async () => (core++, { handled: false }));
  assert.equal(core, 1);
  assert.equal(out.handled, false);
});

test("ctx 字段被改会还原; scalar 入参没声明不收, 声明了才收", async () => {
  const seen: unknown[] = [];
  const inner = async (x: { channel: string; text: string }) => (seen.push({ channel: x.channel, text: x.text }), { handled: false });
  const input = { grant: { id: "g", uid: "u1" }, channel: "g1", seq: 1, by: "u1", text: "原文" };
  const tamper = (writes?: ChainAspect["writes"]): ChainAspect => ({ plugin: "p", mode: "around", ...(writes ? { writes } : {}), run: (x: typeof input, next) => next({ ...x, channel: "别的群", text: "改过" }) });
  await runChain({ point: FORWARD, def: def(FORWARD) }, [tamper([])], input, inner);
  await runChain({ point: FORWARD, def: def(FORWARD) }, [tamper([{ field: "in.text", set: true }])], input, inner);
  assert.deepEqual(seen, [
    { channel: "g1", text: "原文" },
    { channel: "g1", text: "改过" },
  ]);
});

test("结果的 scalar 只收 writes 声明的; 旧切面 (没声明) 照旧整份收", async () => {
  const inner = async () => ({ revoked: true });
  const input = { grant: { id: "g", uid: "u1" }, cause: "revoke" };
  const declared: ChainAspect = { plugin: "p", mode: "modify", writes: [{ field: "out.pending", set: true }], run: async (_x, next) => ({ ...(await next()), revoked: false, pending: true }) };
  const legacy: ChainAspect = { plugin: "q", run: async (_x, next) => ({ ...(await next()), revoked: false, pending: true }) };
  assert.deepEqual(await runChain({ point: REVOKE, def: def(REVOKE) }, [declared], input, inner), { revoked: true, pending: true });
  assert.deepEqual(await runChain({ point: REVOKE, def: def(REVOKE) }, [legacy], input, inner), { revoked: false, pending: true });
});

test("list 只收声明的 add / remove, 别的增删还原", async () => {
  const P = "agent.connect.templates";
  const t = (id: string) => ({ id, label: id, text: id });
  const inner = async (x: { templates: ReturnType<typeof t>[] }) => ({ templates: x.templates });
  const a: ChainAspect = { plugin: "p", mode: "around", writes: [{ field: "out.templates", add: ["mine"], remove: ["old"] }], run: async (_x, next) => ({ templates: [...(await next()).templates.filter((x: { id: string }) => x.id === "keep"), t("mine"), t("sneak")] }) };
  const out = await runChain({ point: P, def: def(P) }, [a], { uid: "u1", channel: "g1", templates: [t("keep"), t("old"), t("core")] }, inner);
  assert.deepEqual(out.templates.map((x) => x.id), ["keep", "core", "mine"]);
});

test("next 至多跑一次: 再调拿同一个 Promise, 里面不重跑", async () => {
  let core = 0;
  const twice: ChainAspect = { plugin: "p", mode: "around", run: async (_x, next) => {
    const a = next();
    const b = next();
    assert.equal(a, b);
    await a;
    return next();
  } };
  const out = await runChain({ point: REVOKE, def: def(REVOKE) }, [twice], { grant: { id: "g", uid: "u" }, cause: "revoke" }, async () => (core++, { revoked: true }));
  assert.equal(core, 1);
  assert.equal(out.revoked, true);
});

test("next 前抛错当它不存在, next 后抛错用 next 已给的结果; 旧切面的出错照旧往外抛", async () => {
  const inner = async () => ({ revoked: true });
  const input = { grant: { id: "g", uid: "u" }, cause: "revoke" };
  const spec = { point: REVOKE, def: def(REVOKE) };
  const before: ChainAspect = { plugin: "p", mode: "around", run: async () => {
    throw new Error("坏了");
  } };
  const after: ChainAspect = { plugin: "p", mode: "around", run: async (_x, next) => {
    await next();
    throw new Error("也坏了");
  } };
  const legacy: ChainAspect = { plugin: "q", run: async () => {
    throw new ApiFail(403, "forbidden", "不许");
  } };
  assert.deepEqual(await runChain(spec, [before], input, inner), { revoked: true });
  assert.deepEqual(await runChain(spec, [after], input, inner), { revoked: true });
  await assert.rejects(runChain(spec, [legacy], input, inner), (e: unknown) => e instanceof ApiFail && e.status === 403);
});

test("modify 不调 next 视为出错; replace 里面的不跑, 两个 replace 外层赢; observe 拿只读快照且返回值不收", async () => {
  const input = { grant: { id: "g", uid: "u" }, cause: "revoke" };
  const spec = { point: REVOKE, def: def(REVOKE) };
  let core = 0;
  const inner = async () => (core++, { revoked: true });
  const lazy: ChainAspect = { plugin: "m", mode: "modify", writes: [{ field: "out.revoked", set: true }], run: async () => ({ revoked: false }) };
  assert.deepEqual(await runChain(spec, [lazy], input, inner), { revoked: true });
  const rep = (id: string, v: boolean): ChainAspect => ({ plugin: id, mode: "replace", run: async () => ({ revoked: v }) });
  core = 0;
  assert.deepEqual(await runChain(spec, [rep("a", false), rep("b", true)], input, inner), { revoked: false });
  assert.equal(core, 0);
  let got: unknown;
  const watch: ChainAspect = { plugin: "o", mode: "observe", run: async (x: typeof input, next) => {
    got = await next();
    assert.ok(Object.isFrozen(x) && Object.isFrozen(got));
    return { revoked: false };
  } };
  assert.deepEqual(await runChain(spec, [watch], input, inner), { revoked: true });
  assert.deepEqual(got, { revoked: true });
});

test("budgetMs 只算切面自己: 超时当它不存在, jp.signal 触发; next 里花的时间不算", async () => {
  const spec = { point: REVOKE, def: def(REVOKE) };
  const input = { grant: { id: "g", uid: "u" }, cause: "revoke" };
  let signal: AbortSignal | undefined;
  const slow: ChainAspect = { plugin: "s", mode: "around", budgetMs: 20, run: (_x, _n, jp) => ((signal = jp?.signal), new Promise((r) => setTimeout(() => r({ revoked: false }), 200))) };
  assert.deepEqual(await runChain(spec, [slow], input, async () => ({ revoked: true })), { revoked: true });
  assert.equal(signal?.aborted, true);
  const patient: ChainAspect = { plugin: "s", mode: "around", budgetMs: 20, writes: [{ field: "out.pending", set: true }], run: async (_x, next) => ({ ...(await next()), pending: true }) };
  const out = await runChain(spec, [patient], input, () => new Promise((r) => setTimeout(() => r({ revoked: true }), 60)));
  assert.deepEqual(out, { revoked: true, pending: true });
});

test("链由谁组成: 主体是本部署账号时按 [主体, 群主 / 部署主人] 逐段取; 取不到主体退回任一账号启用", async () => {
  const asked: unknown[] = [];
  const core = { l2a: { aspects: (_p: string, accts: unknown) => (asked.push(accts), []) }, users: { get: (id: string) => (id === "u1" || id === "u_owner" ? { id } : null), ownerId: () => "u_owner" } } as unknown as Core;
  const inner = async () => ({ handled: false });
  await aop.run(core, FORWARD, { grant: { uid: "u1" }, channel: "g1", seq: 1, by: "u2", text: "x" } as never, inner as never);
  await aop.run(core, FORWARD, { grant: { uid: "u_owner" }, channel: "g1", seq: 1, by: "u2", text: "x" } as never, inner as never);
  await aop.run(core, FORWARD, { grant: { uid: "ctx:谁" }, channel: "g1", seq: 1, by: "u2", text: "x" } as never, inner as never);
  assert.deepEqual(asked, [
    [
      { uid: "u1", via: [] },
      { uid: "u_owner", via: ["room-owner", "deploy-owner"] },
    ],
    [{ uid: "u_owner", via: [] }],
    null,
  ]);
});

test("经别的账号进链要声明 reach (旧切面不限), 带 reach 的 replace 不进; 段内按 before / after 排", async () => {
  const order: string[] = [];
  const mk = (id: string, extra: Partial<ChainAspect>): ChainAspect => ({ plugin: id, run: async (_x, next) => (order.push(id), next()), ...extra });
  const chain = [
    mk("a", { seg: 0, mode: "around", before: ["b"] }),
    mk("b", { seg: 0, mode: "around" }),
    mk("c", { seg: 1, via: ["room-owner"], mode: "around" }),
    mk("d", { seg: 1, via: ["room-owner"], mode: "around", reach: ["room-owner"] }),
    mk("e", { seg: 1, via: ["room-owner"] }),
    mk("f", { seg: 1, via: ["room-owner"], mode: "replace", reach: ["room-owner"] }),
  ];
  const core = { l2a: { aspects: () => chain }, users: { get: () => null, ownerId: () => "u_owner" } } as unknown as Core;
  await aop.run(core, FORWARD, { grant: { uid: "u1" }, channel: "g1", seq: 1, by: "u2", text: "x" } as never, (async () => ({ handled: false })) as never);
  assert.deepEqual(order, ["b", "a", "d", "e"]);
});

test("插件宿主按账号逐段给切面: 同一插件只排最外那段, 带上清单声明与启用人; 不给账号时任一账号启用就进", async () => {
  const enabled: Record<string, string[]> = { u1: ["p.b"], u_owner: ["p.a", "p.b"] };
  const kernel = { isEnabled: (uid: string, id: string) => !!enabled[uid]?.includes(id), accounts: () => Object.keys(enabled) };
  const adv = (id: string) => async (_s: unknown, jp: { self?: { id: string; uid?: string } }, next: () => Promise<unknown>) => (jp.self?.id === id ? { handled: true, by: jp.self.uid } : next());
  const defs = {
    "p.a": { create: () => ({}), aspects: { [FORWARD]: adv("p.a") }, aspectMeta: { [FORWARD]: { mode: "around", reach: ["room-owner"] } } },
    "p.b": { create: () => ({}), aspects: { [FORWARD]: adv("p.b") } },
  };
  const core = { kernel } as unknown as Core;
  const host = new PluginHost(defs as never, {} as never, memSql() as never, {} as never, () => core, {} as never);
  const segs = host.aspects(FORWARD, [{ uid: "u1", via: [] }, { uid: "u_owner", via: ["room-owner"] }]);
  assert.deepEqual(segs.map((a) => [a.plugin, a.uid, a.seg, a.mode]), [["p.b", "u1", 0, undefined], ["p.a", "u_owner", 1, "around"]]);
  assert.deepEqual(host.aspects(FORWARD).map((a) => [a.plugin, a.uid]), [["p.a", undefined], ["p.b", undefined]]);
  const out = await segs[0]!.run({} as never, async () => ({ handled: false }), { self: { id: "p.b", uid: "u1" }, signal: new AbortController().signal });
  assert.deepEqual(out, { handled: true, by: "u1" });
});
