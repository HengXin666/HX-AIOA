import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { CTX_REACH_FRESH_MS, CTX_REACH_PUSH_MS, REACH_REASON, reachDueAt, type CtxReachFrame, ctxOnlineOf, reachOf, type CtxChatBots, type Project, type CtxGrantTarget, type CtxOnline, type CtxReach, type CtxWork } from "@hx-aioa/protocol";
import { GATEWAY_ONLINE_ASPECTS, GatewayReach } from "../src/cloud-agent/reach";
import type { CloudAgentHub } from "../src/cloud-agent/plugin";
import { CTX_GRANT_ROUTES } from "../src/ctx/grants-api";
import { CtxService } from "../src/ctx/service";
import { pushReach } from "../src/ctx/mention";
import { OWNER_UID, call, chatCore, memberWho } from "./chat-core";

// #861: 网关接入的云 Agent 能连上网关就是在线 · 待命, 工作中另标, 上游不通才离线并带原因
type Case = { name: string; in: { typing?: { work?: CtxWork }; listening?: boolean; reach?: CtxReach; ws?: string; relink?: string }; out: CtxOnline };
const FX = JSON.parse(readFileSync(new URL("../../protocol/fixtures/gateway-online/cases.json", import.meta.url), "utf8")) as { now: number; cases: Case[] };

test("在线判定 (协议 ctxOnlineOf): 共用用例 连通未工作 = 在线待命, 工作中 = 工作中, 上游不通 = 离线带原因", () => {
  for (const c of FX.cases) assert.deepEqual(ctxOnlineOf(c.in, FX.now), c.out, c.name);
});

test("连通结论 (reachOf): 没回应 / 401 / 403 / 5xx 不通带原因, 4xx 其余与 2xx 算连得上", () => {
  assert.deepEqual(reachOf(200, 1), { ok: true, at: 1 });
  assert.deepEqual(reachOf(404, 1), { ok: true, at: 1 }, "接口不认也说明连上了");
  assert.deepEqual(reachOf(429, 1), { ok: true, at: 1 }, "被限流也连上了");
  assert.deepEqual(reachOf(null, 1, "fetch failed"), { ok: false, at: 1, reason: `${REACH_REASON.net} (fetch failed)` });
  assert.deepEqual(reachOf(403, 1).reason, `${REACH_REASON.blocked} (403)`);
  assert.deepEqual(reachOf(401, 1).reason, `${REACH_REASON.auth} (401)`);
  assert.deepEqual(reachOf(502, 1).reason, `${REACH_REASON.down} (502)`);
});

test("GatewayReach: 出网请求顺手记连通, 新鲜时不探, 过半新鲜期探一次 /health (并发合并), 账号路径 403 只记在账号上", async () => {
  let now = 1_000_000;
  const r = new GatewayReach(() => now);
  const status = new Map<string, number>();
  let down = false;
  const net = r.wrap((async (url: string) => {
    if (down) throw new Error("connect timeout");
    return new Response("{}", { status: status.get(url) ?? 200 });
  }) as unknown as typeof fetch);
  const B = "https://gw.example";
  let probes = 0;
  const probe = async () => {
    probes++;
    await net(`${B}/api/v1/health`);
  };
  await net(`${B}/api/v1/agents/a1/messages`);
  assert.deepEqual(await r.check(B, undefined, probe), { ok: true, at: now }, "刚转发成功: 连得上");
  assert.equal(probes, 0, "新鲜的不探");
  now += CTX_REACH_FRESH_MS / 2;
  const both = await Promise.all([r.check(B, undefined, probe), r.check(B, undefined, probe)]);
  assert.equal(probes, 1, "同时查两次只探一次");
  assert.deepEqual(both[0], { ok: true, at: now });
  status.set(`${B}/api/v1/accounts/acc/quota`, 403);
  await net(`${B}/api/v1/accounts/acc/quota`);
  assert.equal((await r.check(B, "acc", probe)).reason, `${REACH_REASON.blocked} (403)`, "这个账号出口被拦");
  assert.equal((await r.check(B, "other", probe)).ok, true, "别的账号不受影响");
  status.delete(`${B}/api/v1/accounts/acc/quota`);
  await net(`${B}/api/v1/accounts/acc/quota`);
  assert.equal((await r.check(B, "acc", probe)).ok, true, "换了出口再成功就恢复");
  down = true;
  now += CTX_REACH_FRESH_MS;
  const off = await r.check(B, "acc", probe);
  assert.equal(off.ok, false);
  assert.equal(off.reason, `${REACH_REASON.net} (connect timeout)`, "探测连不上带原因");
});

test("切点 agent.gateway.online: 群在读列表给桥接 Agent 带 reach, 插件只答归颁发人的网关, 别的交给下一层", async () => {
  const G1 = "1001";
  const ISSUER = "u_in";
  const t = chatCore([ISSUER]);
  const ctx = new CtxService(t.sql, null, () => t.core);
  const reach: CtxReach = { ok: true, at: Date.now() };
  const hub = {
    ownerOf: (gw: string) => (gw === "gw" ? ISSUER : null),
    gateway: (gw: string) => (gw === "gw" ? { u: ISSUER, base: "https://gw.example" } : null),
    of: () => ({ list: async () => [{ id: "gw", base: "https://gw.example" }], health: async () => ({ ok: true }) }),
    reach: { check: async () => reach },
  } as unknown as CloudAgentHub;
  const asked: string[] = [];
  const layer = { plugin: "cloud-agent", run: (x: never, next: () => Promise<unknown>) => GATEWAY_ONLINE_ASPECTS["agent.gateway.online"]!(hub, { point: "agent.gateway.online", input: x }, next as never, {} as never) };
  const spy = { plugin: "spy", run: async (x: { grant: { name: string } }, next: () => Promise<unknown>) => (asked.push(x.grant.name), next()) };
  Object.assign(t.core, { ctx, config: { settings: async () => ({}) }, l2a: { aspects: (p: string) => (p === "agent.gateway.online" ? [spy, layer] : []) } });
  const WS = "w:team";
  const proj: Project = { id: "j:a", workspace: WS, name: "j:a", access: "workspace", status: "active", createdBy: OWNER_UID, created: 1, ord: 0 };
  t.projects.ensureWorkspace({ id: WS, name: "团队", createProject: "anyone", builtin: false, ord: 1 });
  t.projects.joinWorkspace(WS, ISSUER, "member");
  t.projects.ensureProject(proj);
  t.projects.place(G1, "j:a", 0);
  const grant = async (name: string, target?: CtxGrantTarget) => {
    const r = await ctx.store.issue(ISSUER, { kind: "cloud-user", name, product: "hark", scope: { kind: "room", channel: G1 }, perms: ["read"], mention: { mode: "all" }, ttlMs: 86_400_000 });
    const g = ctx.store.grant(r.grant.id)!;
    if (target) ctx.store.update({ ...g, target });
    ctx.store.join(ctx.store.grant(g.id)!);
  };
  await grant("Hark", { gateway: "gw", agentId: "a1", accountId: "acc" });
  await grant("别人的网关", { gateway: "gw2", agentId: "a1" });
  await grant("读报");
  const res = (await call(t.core, CTX_GRANT_ROUTES, memberWho(ISSUER), "GET", `/api/v1/chats/${G1}/ctx`)).body as CtxChatBots;
  const by = Object.fromEntries(res.bots.map((b) => [b.name, b.reach]));
  assert.deepEqual(by.Hark, reach, "归颁发人的网关给连通");
  assert.equal(by["别人的网关"], undefined, "插件不认识的网关交给 core: 空");
  assert.equal(by["读报"], undefined, "没接网关的不问");
  assert.deepEqual(asked.sort(), ["Hark", "别人的网关"].sort(), "只问接了网关的");
  assert.equal(ctxOnlineOf({ reach: by.Hark }, Date.now()).state, "standby", "右栏显示在线 · 待命");

  // #1719 第三刀: 连通变了推 ctx_reach 给看得到这个群的人, 走同一个切点, 只推接了网关且归插件的
  const sent: { members: string[]; frame: CtxReachFrame }[] = [];
  Object.assign(t.core.sockets, { toChannel: (m: Set<string>, frame: CtxReachFrame) => sent.push({ members: [...m], frame }) });
  const ids = new Set(ctx.store.live().map((g) => g.id));
  await pushReach(t.core, ids);
  const hark = ctx.store.live().find((g) => g.name === "Hark")!;
  assert.deepEqual(sent.map((x) => x.frame), [{ t: "ctx_reach", channel: G1, bot: `ctx:${hark.id}`, reach }], "只推归插件网关的那把, 带群与 bot id");
  assert.deepEqual(sent[0]!.members, t.core.rooms.members(G1).map((m) => m.member), "收的人同 presence: 本群成员 (主人的连接 toChannel 自带)");
});

test("GatewayReach.onChange: 通断或原因变了马上推, 同样的结论过半个新鲜期才再推", async () => {
  let now = 1_000_000;
  const r = new GatewayReach(() => now);
  const bases: string[] = [];
  r.onChange = (b) => bases.push(b);
  let code = 200;
  const net = r.wrap((async () => new Response("{}", { status: code })) as unknown as typeof fetch);
  const B = "https://gw.example";
  await net(`${B}/api/v1/agents`);
  assert.equal(bases.length, 1, "第一次有结论就推");
  now += 1_000;
  await net(`${B}/api/v1/agents`);
  assert.equal(bases.length, 1, "结论没变, 不到半个新鲜期不推");
  code = 502;
  await net(`${B}/api/v1/agents`);
  assert.equal(bases.length, 2, "不通了马上推");
  code = 200;
  await net(`${B}/api/v1/agents`);
  assert.equal(bases.length, 3, "恢复马上推");
  now += CTX_REACH_PUSH_MS;
  await net(`${B}/api/v1/agents`);
  assert.equal(bases.length, 4, "过了半个新鲜期推一次新的 at, 右栏不会显示很久没连上");
  code = 403;
  await net(`${B}/api/v1/accounts/acc/messages`);
  assert.equal(bases.length, 5, "账号出口被拦也推");
  assert.deepEqual([...new Set(bases)], [B]);
});

test("reachDueAt: 右栏只在最早一个结论过半个新鲜期时重读, 没有结论不空转", () => {
  assert.equal(reachDueAt([]), null);
  assert.equal(reachDueAt([undefined]), null);
  assert.equal(reachDueAt([{ ok: true, at: 10 }, undefined, { ok: false, at: 5, reason: "x" }]), 5 + CTX_REACH_PUSH_MS);
});
