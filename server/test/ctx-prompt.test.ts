import assert from "node:assert/strict";
import { test } from "node:test";
import { CLI_VERSION, type Project } from "@hx-aioa/protocol";
import { CTX_GRANT_ROUTES } from "../src/ctx/grants-api";
import { CtxService } from "../src/ctx/service";
import { OWNER_UID, call, chatCore, memberWho } from "./chat-core";

// #321 E2: 接入语钉 CLI 版本并给校验 sha256 的安装命令, 按权限生成
const WS = "w:team";
const ISSUER = "u_in";
const proj = (id: string): Project => ({ id, workspace: WS, name: id, access: "workspace", status: "active", createdBy: OWNER_UID, created: 1, ord: 0 });

async function issue(perms: string[], name: string): Promise<string> {
  const t = chatCore([ISSUER]);
  Object.assign(t.core, { ctx: new CtxService(t.sql, null, () => t.core), config: { settings: async () => ({}) } });
  t.projects.ensureWorkspace({ id: WS, name: "团队", createProject: "anyone", builtin: false, ord: 1 });
  t.projects.joinWorkspace(WS, ISSUER, "member");
  t.projects.ensureProject(proj("j:a"));
  const r = await call(t.core, CTX_GRANT_ROUTES, memberWho(ISSUER), "POST", "/api/v1/ctx-grants", { name, scope: { kind: "project", id: "j:a" }, perms });
  return r.body.prompt as string;
}

test("接入语: 钉版本的安装命令带 sha256 校验; 没有 send 不提回帖, 没有 listen 不提监听", async () => {
  const full = await issue(["read", "listen", "send"], "全权");
  assert.ok(full.includes(`hxaioa ${CLI_VERSION}`));
  assert.ok(full.includes("sha256sum -c"));
  assert.ok(full.includes("hxaioa ctx login "));
  assert.ok(full.includes("hxaioa ctx send"));
  assert.ok(full.includes("hxaioa ctx listen"));
  const ro = await issue(["read"], "只读");
  assert.ok(ro.includes(`hxaioa ${CLI_VERSION}`));
  assert.ok(!ro.includes("send"));
  assert.ok(!ro.includes("listen"));
  assert.ok(ro.includes("hxaioa ctx search"));
});
