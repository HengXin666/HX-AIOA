import assert from "node:assert/strict";
import { test } from "node:test";
import { PATH_CTX_GRANT_RESET, type CtxGrant, type CtxGrantTarget, type CtxPerm } from "@hx-aioa/protocol";
import { CTX_GRANT_ROUTES } from "../src/ctx/grants-api";
import { CtxService } from "../src/ctx/service";
import { call, chatCore, memberWho } from "./chat-core";

// #811: 桥接 Agent 重置 = 同一网关账号新开对话重发接入语, 令牌换新, 每群对话清掉; 只有接入人, 只有桥接, 送不到什么都不改
const G1 = "1001";
const ISSUER = "u_in";
const PEER = "u_two";
const TARGET: CtxGrantTarget = { gateway: "gw", agentId: "a1", accountId: "acc", projectId: "p1" };
type Sent = { uid: string; gateway: string; accountId?: string; projectId?: string; title: string; text: string };

function setup(fail = false) {
  const t = chatCore([ISSUER, PEER]);
  const ctx = new CtxService(t.sql, null, () => t.core);
  const sent: Sent[] = [];
  const gateway = {
    plugin: "test",
    run: async (x: Sent) => {
      if (fail) throw new Error("网关离线");
      sent.push(x);
      return { accountId: x.accountId, projectId: x.projectId ?? "p2" };
    },
  };
  Object.assign(t.core, { ctx, config: { settings: async () => ({}) }, l2a: { aspects: (p: string) => (p === "agent.session.send" ? [gateway] : []) } });
  const grant = async (perms: CtxPerm[], target?: CtxGrantTarget) => {
    const r = await ctx.store.issue(ISSUER, { kind: "cloud-user", name: "Hark", product: "hark", scope: { kind: "room", channel: G1 }, perms, mention: { mode: "all" }, ttlMs: 86_400_000 });
    if (target) ctx.store.update({ ...ctx.store.grant(r.grant.id)!, target });
    return { id: r.grant.id, token: r.token };
  };
  const reset = (who: string, id: string) => call(t.core, CTX_GRANT_ROUTES, memberWho(who), "POST", PATH_CTX_GRANT_RESET.replace("{id}", id));
  return { ctx, sent, grant, reset };
}

test("重置: 同一账号新开对话发整段接入语 (带新令牌), 对话记成新的, 旧令牌作废, 每群对话清掉; 名字与 id 不变", async () => {
  const t = setup();
  const g = await t.grant(["read"], TARGET);
  t.ctx.store.saveSession(g.id, G1, { accountId: "acc", projectId: "p_room" });
  const r = await t.reset(ISSUER, g.id);
  assert.equal(r.status, 200);
  const next = (r.body as { grant: CtxGrant }).grant;
  assert.equal(t.sent.length, 1);
  const s = t.sent[0]!;
  assert.equal(s.uid, ISSUER);
  assert.equal(s.accountId, "acc", "同一网关账号");
  assert.equal(s.projectId, undefined, "不进旧对话, 新开");
  assert.match(s.title, /Hark/);
  const token = s.text.match(/hxc_[A-Za-z0-9_-]+/)?.[0];
  assert.ok(token && token !== g.token, "接入语里是新令牌");
  assert.deepEqual(next.target, { ...TARGET, projectId: "p2" }, "之后发到新对话");
  assert.equal(next.id, g.id);
  assert.equal(next.name, "Hark");
  assert.equal(await t.ctx.store.bySecret(g.token, null), null, "旧令牌读不了群");
  assert.equal((await t.ctx.store.bySecret(token!, null))?.id, g.id, "新令牌能用");
  assert.equal(t.ctx.store.session(g.id, G1), null, "每群对话清掉, 下一句 @ 重新开");
});

test("重置: 不是接入人 403, 不是桥接 409, 网关送不到 502 且令牌与对话都不变", async () => {
  const t = setup();
  const g = await t.grant(["read"], TARGET);
  assert.equal((await t.reset(PEER, g.id).catch((e: { status: number }) => e)).status, 403);
  const plain = await t.grant(["read", "listen", "send"]);
  assert.equal((await t.reset(ISSUER, plain.id).catch((e: { status: number }) => e)).status, 409);
  const noAcc = await t.grant(["read"], { gateway: "gw", agentId: "a1" });
  assert.equal((await t.reset(ISSUER, noAcc.id).catch((e: { status: number }) => e)).status, 409, "没记网关账号不重置");
  assert.equal(t.sent.length, 0);
  const down = setup(true);
  const d = await down.grant(["read"], TARGET);
  down.ctx.store.saveSession(d.id, G1, { accountId: "acc", projectId: "p_room" });
  const e = await down.reset(ISSUER, d.id).catch((x: { status: number; message: string }) => x);
  assert.equal(e.status, 502);
  assert.deepEqual(down.ctx.store.grant(d.id)!.target, TARGET, "对话没变");
  assert.equal((await down.ctx.store.bySecret(d.token, null))?.id, d.id, "旧令牌还能用");
  assert.deepEqual({ ...down.ctx.store.session(d.id, G1) }, { accountId: "acc", projectId: "p_room" }, "每群对话还在");
});
