import assert from "node:assert/strict";
import { test } from "node:test";
import { PATH_CTX_GRANT_REPLACE, REPLACE_GRACE_MS, REPLACE_HANDOFF_TURNS, REPLACE_JOIN_TIMEOUT_MS, ctxMention, type CtxGrant, type CtxGrantTarget, type CtxReplaced, type EventInput } from "@hx-aioa/protocol";
import { messageInput } from "../src/api-events";
import { ApiFail } from "../src/http";
import { CTX_REPLACE_ROUTES } from "../src/ctx/replace";
import { handoffForPrompt } from "../src/ctx/register";
import { shadowGate, tick as replaceTick } from "../src/ctx/replace";
import { CtxService } from "../src/ctx/service";
import { OWNER_UID, call, chatCore, memberWho } from "./chat-core";

// #2153 无损替换七步: 新的接上并确认之前旧的一点不动; 切换只有一步; 宽限 10 分钟可撤回; 第 1 到 5 步任一失败旧的照常
const G1 = "1001";
const ISSUER = "u_in";
const PEER = "u_two";
const ROUTE_ROOM = { action: "push", channels: ["ws"], reason: "测试" } as const;
const OLD: CtxGrantTarget = { gateway: "gw", agentId: "a1", accountId: "acc", projectId: "p1" };
const NEW: CtxGrantTarget = { gateway: "gw", agentId: "b2", accountId: "acc2" };
type Sent = { uid: string; gateway: string; agentId: string; accountId?: string; projectId?: string; title: string; text: string };
const wait = () => new Promise((r) => setTimeout(r, 20));

function setup(opt: { down?: boolean } = {}) {
  const t = chatCore([ISSUER, PEER]);
  const ctx = new CtxService(t.sql, null, () => t.core);
  const sent: Sent[] = [];
  let n = 0;
  const gateway = {
    plugin: "test",
    run: async (x: Sent) => {
      if (opt.down && x.agentId === NEW.agentId) throw new Error("网关离线");
      sent.push(x);
      return { accountId: x.accountId, projectId: x.projectId ?? `p_new${++n}`, messageId: `m${++n}` };
    },
  };
  const svc = { list: async () => [{ id: "gw" }], workspace: async () => ({ agents: [{ id: "a1", accountId: "acc" }, { id: "b2", accountId: "acc2" }] }) };
  Object.assign(t.core, { ctx, config: { settings: async () => ({}) }, l2a: { aspects: (p: string) => (p === "agent.session.send" ? [gateway] : []), on: () => true, get: () => ({ of: () => svc }) } });
  t.core.pipeline.onSaved = (ev) => ctx.onSaved(ev);
  t.projects.ensureWorkspace({ id: "w:team", name: "团队", createProject: "anyone", builtin: false, ord: 1 });
  for (const u of [ISSUER, PEER]) t.projects.joinWorkspace("w:team", u, "member");
  t.projects.ensureProject({ id: "j:a", workspace: "w:team", name: "j:a", access: "workspace", status: "active", createdBy: OWNER_UID, created: 1, ord: 0 });
  t.projects.place(G1, "j:a", 0);
  const grant = async () => {
    const r = await ctx.store.issue(ISSUER, { kind: "cloud-user", name: "Hark", product: "hark", scope: { kind: "room", channel: G1 }, perms: ["read"], mention: { mode: "all" }, ttlMs: 86_400_000 });
    ctx.store.update({ ...ctx.store.grant(r.grant.id)!, target: OLD, delivered: 1 });
    ctx.store.join(ctx.store.grant(r.grant.id)!);
    ctx.store.saveSession(r.grant.id, G1, { accountId: "acc", projectId: "p_room" });
    return { id: r.grant.id, token: r.token };
  };
  const replace = (who: string, id: string, b: Record<string, unknown>) => call(t.core, CTX_REPLACE_ROUTES, memberWho(who), "POST", PATH_CTX_GRANT_REPLACE.replace("{id}", id), b);
  const start = (id: string, more: Record<string, unknown> = {}) => replace(ISSUER, id, { action: "start", target: NEW, ...more });
  const say = async (id: string, text: string) => {
    const input = messageInput({ text }) as EventInput;
    Object.assign(input, { channel: G1, mentions: [ctxMention(id)] });
    const ev = await t.core.pipeline.fromInput(input, { source: { id: `user:${PEER}`, name: PEER, type: "user" }, by: PEER } as never, ROUTE_ROOM);
    await wait();
    return (ev as { seq: number }).seq;
  };
  const newToken = () => sent.at(-1)!.text.match(/hxc_[A-Za-z0-9_-]+/)![0];
  const owner = (token: string) => ctx.store.bySecret(token, null).then((g) => g?.id ?? null);
  /** 新令牌第一次用 (= 报到): 经 route.ts 同一道门 */
  const join = async (token: string, now = Date.now()) => shadowGate(t.core, (await ctx.store.bySecret(token, null))!, now);
  const shadows = () => ctx.store.grants(ISSUER).filter((g) => g.shadowOf);
  return { ...t, ctx, sent, grant, replace, start, say, newToken, owner, join, shadows };
}

const failOf = (p: Promise<unknown>) => p.then(() => ({ status: 0, message: "" }), (e: { status: number; message: string }) => e);

test("成功路径: 预检 → 影子颁发 → 新账号新对话送接入语与续接摘要 → 报到 → 一步切换 → 宽限 10 分钟 → 收尾吊销旧令牌; 授权 id 与名字不变", async () => {
  const t = setup();
  const g = await t.grant();
  const r1 = await t.start(g.id, { wait: "now" });
  assert.equal(r1.status, 200);
  const st = (r1.body as CtxReplaced).replace!;
  assert.equal(st.phase, "joining");
  assert.equal(st.step, 4);
  assert.equal(st.deadline - st.at, REPLACE_JOIN_TIMEOUT_MS, "等报到 3 分钟");
  const s = t.sent.at(-1)!;
  assert.equal(s.agentId, NEW.agentId, "送到新账号");
  assert.equal(s.projectId, undefined, "新开对话");
  assert.match(s.text, /替换后的新对话/);
  const tok = t.newToken();
  assert.notEqual(tok, g.token);
  assert.equal(t.shadows().length, 1, "影子行在, 不进群名单 (范围是空群)");
  assert.equal(t.shadows()[0]!.scope.kind === "room" && t.shadows()[0]!.scope.channel, "");
  assert.equal(await t.owner(g.token), g.id, "报到前旧令牌照常");
  assert.deepEqual(t.ctx.store.grant(g.id)!.target, OLD, "报到前旧的一点不动");
  const now = Date.now();
  const joined = await t.join(tok, now);
  assert.ok(!(joined instanceof ApiFail));
  assert.equal((joined as CtxGrant).id, g.id, "切换后这次请求按原授权跑");
  const o = t.ctx.store.grant(g.id)!;
  assert.equal(o.name, "Hark");
  assert.equal(o.target?.agentId, NEW.agentId);
  assert.equal(o.replace?.phase, "grace");
  assert.equal(o.replace!.deadline - o.replace!.switched!, REPLACE_GRACE_MS, "宽限 10 分钟");
  assert.equal(await t.owner(tok), g.id, "新令牌认成原授权");
  assert.notEqual(await t.owner(g.token), g.id, "旧令牌不再是原授权");
  assert.equal(t.ctx.store.session(g.id, G1), null, "各群对话清掉, 下一句 @ 进新的");
  const old = await t.join(g.token, now + 1);
  assert.ok(old instanceof ApiFail && old.status === 401, "宽限内旧令牌不收 @");
  const done = await replaceTick(t.core, t.ctx.store.grant(g.id)!, now + REPLACE_GRACE_MS);
  assert.equal(done.replace?.phase, "done");
  assert.equal(done.replace?.step, 7);
  assert.equal(await t.owner(g.token), null, "收尾吊销旧令牌");
  assert.equal(t.shadows().length, 0);
  assert.equal(await t.owner(tok), g.id);
});

test("第 1 步预检失败什么都不动: 非接入人 403, 跨种类 400, 同一个账号 409, 不在网关里的账号 400", async () => {
  const t = setup();
  const g = await t.grant();
  assert.equal((await failOf(t.replace(PEER, g.id, { action: "start", target: NEW }))).status, 403);
  assert.equal((await failOf(t.start(g.id, { product: "aider" }))).status, 400, "云 Agent 不能换成本地 Agent 的产品");
  assert.equal((await failOf(t.start(g.id, { target: OLD }))).status, 409);
  assert.equal((await failOf(t.start(g.id, { target: { gateway: "gw", agentId: "zz" } }))).status, 400);
  assert.equal(t.sent.length, 0);
  assert.equal(t.shadows().length, 0);
  assert.equal(await t.owner(g.token), g.id);
  assert.equal(t.ctx.store.grant(g.id)!.replace, undefined);
});

test("第 2 到 3 步失败 (网关送不到): 502 带服务端原话, 影子令牌吊销, 旧的照常", async () => {
  const t = setup({ down: true });
  const g = await t.grant();
  const e = await failOf(t.start(g.id));
  assert.equal(e.status, 502);
  assert.match(e.message, /网关/);
  assert.equal(t.shadows().length, 0, "影子令牌收回");
  assert.equal(await t.owner(g.token), g.id);
  assert.deepEqual(t.ctx.store.grant(g.id)!.target, OLD);
  assert.deepEqual({ ...t.ctx.store.session(g.id, G1) }, { accountId: "acc", projectId: "p_room" });
});

test("第 4 步失败 (3 分钟没报到): 回滚, 新令牌作废, 旧的照常; 超时后才来报到也不切", async () => {
  const t = setup();
  const g = await t.grant();
  const st = ((await t.start(g.id)).body as CtxReplaced).replace!;
  const tok = t.newToken();
  const r = await replaceTick(t.core, t.ctx.store.grant(g.id)!, st.deadline + 1);
  assert.equal(r.replace?.phase, "failed");
  assert.match(r.replace?.error ?? "", /没报到/);
  assert.equal(await t.owner(tok), null);
  assert.equal(await t.owner(g.token), g.id);
  assert.deepEqual(t.ctx.store.grant(g.id)!.target, OLD);
  const t2 = setup();
  const g2 = await t2.grant();
  const s2 = ((await t2.start(g2.id)).body as CtxReplaced).replace!;
  const late = await t2.join(t2.newToken(), s2.deadline + 1);
  assert.ok(late instanceof ApiFail);
  assert.equal(await t2.owner(g2.token), g2.id);
});

test("第 5 步失败 (切换前影子行没了): 记失败, 旧的照常; 正在跑一回合时默认等它结束, 期间新令牌 409, 来的 @ 排在原授权上", async () => {
  const t = setup();
  const g = await t.grant();
  await t.say(g.id, "@Hark 正在跑的一回合");
  assert.ok(t.ctx.store.busyRooms(g.id).length > 0, "旧的正在跑");
  await t.start(g.id);
  const tok = t.newToken();
  const held = await t.join(tok);
  assert.ok(held instanceof ApiFail && held.status === 409, "等这一回合结束");
  assert.equal(t.ctx.store.grant(g.id)!.replace?.phase, "holding");
  assert.equal(await t.owner(g.token), g.id, "等的时候旧的照常");
  const later = await t.say(g.id, "@Hark 等的时候来的");
  assert.ok(t.ctx.store.bridgeOf(g.id, later), "切换前来的 @ 记在原授权上, 切换后由新的接着收");
  const s = t.shadows()[0]!;
  t.ctx.store.revoke(ISSUER, s.id);
  for (const b of t.ctx.store.sql.exec<{ seq: number }>("SELECT seq FROM ctx_bridge WHERE gid = ?", g.id).toArray()) t.ctx.store.bridgeDone(t.ctx.store.bridgeOf(g.id, b.seq)!, "replied", "");
  const r = await replaceTick(t.core, t.ctx.store.grant(g.id)!, Date.now());
  assert.equal(r.replace?.phase, "failed");
  assert.equal(await t.owner(g.token), g.id);
  assert.deepEqual(t.ctx.store.grant(g.id)!.target, OLD);
});

test("第 6 步撤回: 宽限内反向切换, 旧令牌, 旧账号, 各群旧对话放回, 新令牌吊销; 过了宽限不能撤回", async () => {
  const t = setup();
  const g = await t.grant();
  await t.start(g.id, { wait: "now" });
  const tok = t.newToken();
  await t.join(tok);
  const u = await t.replace(ISSUER, g.id, { action: "undo" });
  assert.equal(u.status, 200);
  assert.equal((u.body as CtxReplaced).replace?.phase, "undone");
  assert.equal(await t.owner(g.token), g.id, "旧令牌恢复收 @");
  assert.equal(await t.owner(tok), null, "新令牌吊销");
  assert.deepEqual(t.ctx.store.grant(g.id)!.target, OLD);
  assert.deepEqual({ ...t.ctx.store.session(g.id, G1) }, { accountId: "acc", projectId: "p_room" });
  assert.equal(t.shadows().length, 0);
  const t2 = setup();
  const g2 = await t2.grant();
  await t2.start(g2.id, { wait: "now" });
  await t2.join(t2.newToken());
  const o = t2.ctx.store.grant(g2.id)!;
  await replaceTick(t2.core, o, o.replace!.deadline);
  assert.equal((await failOf(t2.replace(ISSUER, g2.id, { action: "undo" }))).status, 409);
});

test("续接摘要: 常量在协议 (宽限 10 分钟, 5 回合); 替换的接入语带最近 5 回合要点, 多的不带", async () => {
  assert.equal(REPLACE_GRACE_MS, 10 * 60_000);
  assert.equal(REPLACE_HANDOFF_TURNS, 5);
  const t = setup();
  const g = await t.grant();
  for (let i = 1; i <= 7; i++) {
    const seq = await t.say(g.id, `@Hark 第${i}件事`);
    const b = t.ctx.store.bridgeOf(g.id, seq);
    if (b) t.ctx.store.bridgeDone(b, "replied", "");
  }
  const text = await handoffForPrompt(t.core, t.ctx.store.grant(g.id)!, "replace");
  const lines = text.split("\n").filter((l) => l.startsWith("- "));
  assert.equal(lines.length, REPLACE_HANDOFF_TURNS);
  assert.ok(text.includes("第7件事") && text.includes("第3件事") && !text.includes("第2件事"), "最近 5 回合");
  assert.equal(await handoffForPrompt(t.core, t.ctx.store.grant(g.id)!, "reset"), "", "别的时机不带");
});
