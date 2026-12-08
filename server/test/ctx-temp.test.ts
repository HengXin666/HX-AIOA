import assert from "node:assert/strict";
import { test } from "node:test";
import { AGENT_KINDS, type AgentJoinedFrame, type Project } from "@hx-aioa/protocol";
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
  const said = () => JSON.stringify(t.core.store.groupBefore(G1, Number.MAX_SAFE_INTEGER, 50));
  return { ...t, ctx, frames, issue, ctxReq, said };
}

test("用户触发: 带 listen 也收, 到期按种类表的小时数, 不看 ttlDays", async () => {
  const t = setup();
  const before = Date.now();
  const r = await t.issue({ kind: "cloud-user", ttlDays: 300 });
  assert.deepEqual(r.grant.perms, ["read", "listen", "send"]);
  const hours = AGENT_KINDS["cloud-user"].ttlHours ?? 0;
  assert.ok(hours > 0 && hours <= 24, "临时令牌是几小时");
  assert.ok(r.grant.expires >= before + hours * HOUR && r.grant.expires <= Date.now() + hours * HOUR);
  const local = await t.issue({ kind: "local" });
  assert.ok(local.grant.expires > Date.now() + 30 * 24 * HOUR, "本地 Agent 仍是长期令牌");
});

test("不填名字用种类名, 重名加序号", async () => {
  const t = setup();
  assert.equal((await t.issue({ kind: "local" })).grant.name, "本地 Agent");
  assert.equal((await t.issue({ kind: "local" })).grant.name, "本地 Agent 2");
  assert.equal((await t.issue({ kind: "cloud-user" })).grant.name, "云 Agent");
});

test("第一次用上令牌: 群里说一次 \"已接入\", 给颁发人推 agent_joined; 再用不重复", async () => {
  const t = setup();
  const r = await t.issue({ kind: "cloud-user" });
  assert.equal(t.frames.length, 0, "颁发不算接入");
  assert.ok(await setupGuide(t.core, BASE, r.token, null), "打开网页指引不算接入");
  assert.equal(t.frames.length, 0);
  assert.equal((await t.ctxReq(r.token, "GET", "/me")).status, 200);
  assert.equal(t.frames.length, 1);
  assert.deepEqual(t.frames[0], { uid: ISSUER, frame: { t: "agent_joined", channel: G1, ref: r.grant.id, name: t.frames[0]!.frame.name } });
  assert.ok(t.frames[0]!.frame.name.endsWith("云 Agent"));
  assert.equal(t.said().split("已接入").length - 1, 1);
  await t.ctxReq(r.token, "GET", "/me");
  assert.equal(t.frames.length, 1, "只在第一次");
  assert.equal(t.said().split("已接入").length - 1, 1);
});

test("自行结束: DELETE /ctx/me 吊销自己, 之后令牌与网页指引都失效", async () => {
  const t = setup();
  const r = await t.issue({ kind: "cloud-user" });
  assert.equal((await t.ctxReq(r.token, "DELETE", "/me")).status, 200);
  assert.equal((await t.ctxReq(r.token, "GET", "/me")).status, 401);
  assert.equal(await setupGuide(t.core, BASE, r.token, null), null);
});

test("本地 Agent 不选产品: 网页指引先让它认领产品, ?p= 给对应写法", async () => {
  const t = setup();
  const r = await t.issue({ kind: "local" });
  const page = new URL(`${BASE}/agent-setup/${r.token}`);
  const router = await setupGuide(t.core, BASE, r.token, null, page);
  assert.ok(router?.text.includes(`${page.href}?p=claude`) && router.text.includes("?p=codex"));
  const claude = await setupGuide(t.core, BASE, r.token, null, new URL(`${page.href}?p=claude`));
  assert.ok(claude?.text.includes("CLAUDE.md"));
});
