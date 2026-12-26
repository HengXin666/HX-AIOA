import assert from "node:assert/strict";
import { test } from "node:test";
import { AGENT_KINDS, ctxSourceId, type AgentJoinedFrame, type Project } from "@hx-aioa/protocol";
import { isHuman, pendingOf } from "../src/agent-cursor";
import { setupGuide } from "../src/agent-setup-page";
import { CTX_GRANT_ROUTES } from "../src/ctx/grants-api";
import { handleCtx } from "../src/ctx/route";
import { CtxService } from "../src/ctx/service";
import { BASE, OWNER_UID, call, chatCore, memberWho } from "./chat-core";

// #534 第二轮: 用户触发的云 Agent 拿临时令牌 (带 listen, 几小时到期, 可自行结束); 接入弹窗不问名字; 第一次用上时群里说 "已接入" 并推帧
const WS = "w:team";
const G1 = "1001";
const ISSUER = "u_in";
const HOUR = 3_600_000;
const proj: Project = { id: "j:a", workspace: WS, name: "产品组", access: "workspace", status: "active", createdBy: OWNER_UID, created: 1, ord: 0 };

function setup() {
  const t = chatCore([ISSUER]);
  const ctx = new CtxService(t.sql, null, () => t.core);
  Object.assign(t.core, { ctx, config: { settings: async () => ({}) } });
  t.projects.ensureWorkspace({ id: WS, name: "团队", createProject: "anyone", builtin: false, ord: 1 });
  t.projects.joinWorkspace(WS, ISSUER, "member");
  t.projects.ensureProject(proj);
  t.projects.place(G1, "j:a", 0);
  const frames: { uid: string; frame: AgentJoinedFrame }[] = [];
  t.core.sockets.toUser = (uid: string, _o: string, frame: unknown) => void frames.push({ uid, frame: frame as AgentJoinedFrame });
  const issue = async (body: Record<string, unknown>) => (await call(t.core, CTX_GRANT_ROUTES, memberWho(ISSUER), "POST", "/api/v1/ctx-grants", { scope: { kind: "room", channel: G1 }, perms: ["read", "listen", "send"], ...body })).body;
  const ctxReq = async (token: string, method: string, path: string) => {
    const url = new URL(`${BASE}/api/v1/ctx${path}`);
    return handleCtx(t.core, new Request(url, { method, headers: { Authorization: `Bearer ${token}` } }), url);
  };
  const said = async () => JSON.stringify(await t.core.store.groupBefore(G1, Number.MAX_SAFE_INTEGER, 50));
  const joinedEv = async () => (await t.core.store.groupBefore(G1, Number.MAX_SAFE_INTEGER, 50)).find((ev) => JSON.stringify(ev.data).includes("已接入"));
  return { ...t, ctx, frames, issue, ctxReq, said, joinedEv };
}

test("用户触发: 带 listen 也收, 有效期和本地 Agent 一样按设置天数", async () => {
  const t = setup();
  const r = await t.issue({ kind: "cloud-user" });
  assert.deepEqual(r.grant.perms, ["read", "listen", "send"]);
  const local = await t.issue({ kind: "local" });
  assert.ok(r.grant.expires > Date.now() + 30 * 24 * HOUR, "用户触发也是按设置的长期令牌");
  assert.ok(Math.abs(r.grant.expires - local.grant.expires) < 60_000, "两种同一套有效期");
});

test("不填名字用种类名, 与已接入的重名加序号", async () => {
  const t = setup();
  const first = (await t.issue({ kind: "local" })).grant;
  assert.equal(first.name, "本地 Agent");
  assert.equal((await t.issue({ kind: "local" })).grant.name, "本地 Agent", "没接入的不占名 (#661)");
  t.ctx.store.join(t.ctx.store.grant(first.id)!);
  assert.equal((await t.issue({ kind: "local" })).grant.name, "本地 Agent 2");
  assert.equal((await t.issue({ kind: "cloud-user" })).grant.name, "云 Agent");
});

test("第一次用上令牌: 群里说一次 \"已接入\", 给颁发人推 agent_joined; 再用不重复", async () => {
  const t = setup();
  const r = await t.issue({ kind: "cloud-user" });
  assert.equal(t.frames.length, 0, "颁发不算接入");
  assert.ok(await setupGuide(t.core, BASE, r.token, null), "打开网页指引不算接入");
  assert.ok(await setupGuide(t.core, BASE, r.token, null));
  // 第一次打开只给颁发人推一帧接入进度 (#1169, 接入窗口据此重读授权), 再打开不推
  assert.deepEqual(t.frames.splice(0), [{ uid: ISSUER, frame: { t: "ctx_grant", id: r.grant.id } }]);
  assert.equal((await t.ctxReq(r.token, "GET", "/me")).status, 200);
  assert.equal(t.frames.length, 1);
  assert.deepEqual(t.frames[0], { uid: ISSUER, frame: { t: "agent_joined", channel: G1, ref: r.grant.id, name: t.frames[0]!.frame.name } });
  assert.ok(t.frames[0]!.frame.name.endsWith("云 Agent"));
  assert.equal((await t.said()).split("已接入").length - 1, 1);
  const ev = (await t.joinedEv())!;
  assert.equal(ev.source.id, ctxSourceId(r.grant.id), "以机器人自己的来源发");
  assert.equal(ev.source.name, t.frames[0]!.frame.name);
  assert.equal(isHuman(ev), false, "不是人的消息");
  assert.ok(!(await pendingOf(t.core, G1, { handled: 0, handledSet: [] })).some((x) => x.id === ev.id), "不进待处理");
  await t.ctxReq(r.token, "GET", "/me");
  assert.equal(t.frames.length, 1, "只在第一次");
  assert.equal((await t.said()).split("已接入").length - 1, 1);
});

test("自行结束: DELETE /ctx/me 吊销自己, 之后令牌与网页指引都失效", async () => {
  const t = setup();
  const r = await t.issue({ kind: "cloud-user" });
  assert.equal((await t.ctxReq(r.token, "DELETE", "/me")).status, 200);
  assert.equal((await t.ctxReq(r.token, "GET", "/me")).status, 401);
  assert.equal(await setupGuide(t.core, BASE, r.token, null), null);
});

test("网页指引不让 Agent 自己挑产品 (#571): 按主人选的产品出写法, 没存产品的旧令牌走通用写法", async () => {
  const t = setup();
  const old = await setupGuide(t.core, BASE, (await t.issue({ kind: "local" })).token, null);
  assert.ok(old && !old.text.includes("?p=") && old.text.startsWith("你是外接机器人"));
  const claude = await setupGuide(t.core, BASE, (await t.issue({ kind: "local", product: "claude" })).token, null);
  assert.ok(claude?.text.includes("CLAUDE.md"));
});
