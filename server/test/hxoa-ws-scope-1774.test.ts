import assert from "node:assert/strict";
import { test } from "node:test";
import { BINDS, SPACES, WS, setup } from "./hxoa-logical-setup";

// #1774: 范围是整个工作区 (w:) 的接入, 接入说明按群列了工作区, 令牌却一项没挂上; 新接入当场给登录, 已接入没挂上的查清单时自己补上
const W = { kind: "workspace", id: WS } as const;
const DISPATCH = ["read", "listen", "send", "dispatch"];

test("#1774 w: 范围的派活接入选了工作区: 接入时就签发并直授, 清单当场每项有登录", async () => {
  const t = await setup(SPACES, BINDS);
  const g = await t.issue({ scope: W, perms: DISPATCH });
  assert.equal(g.workspaceReport?.every((w) => w.state === "linked"), true, JSON.stringify(g.workspaceReport));
  const a = (await t.list(g.token)).body;
  assert.equal(a.granted, true);
  assert.deepEqual(a.workspaces.map((w) => w.profile), ["hx-aioa", "hx-home"]);
  for (const w of a.workspaces) assert.match(w.login ?? "", /--login hx_conn_t\d+_/);
});

test("#1774 已接入没挂上的 w: 范围派活令牌: 查清单时按接入同一规则自己补上直授, 当场给登录", async () => {
  const t = await setup(SPACES, BINDS);
  const g = await t.issue({ scope: W, perms: DISPATCH, workspace: false });
  assert.equal(t.hub.grantWs.rows(g.grant.id).length, 0);
  const a = (await t.list(g.token)).body;
  assert.equal(a.granted, true);
  assert.equal(a.workspaces.length, 2);
  for (const w of a.workspaces) assert.match(w.login ?? "", /--login hx_conn_t\d+_/);
});

test("#1774 只读只发的 w: 范围令牌不自补: 仍不给登录 (#1316 规则不变)", async () => {
  const t = await setup(SPACES, BINDS);
  const g = await t.issue({ scope: W, perms: ["read", "send"], workspace: false });
  const a = (await t.list(g.token)).body;
  assert.ok(a.workspaces.every((w) => w.login === undefined));
  assert.equal(t.hub.grantWs.rows(g.grant.id).length, 0);
});

test("#1774 别人颁发的 w: 范围派活令牌: 机器不在颁发人名下, 不补", async () => {
  const t = await setup(SPACES, BINDS);
  const g = await t.issue({ scope: W, perms: DISPATCH, workspace: false }, "u_in");
  const a = (await t.list(g.token)).body;
  assert.ok(a.workspaces.every((w) => w.login === undefined));
  assert.equal(t.hub.grantWs.rows(g.grant.id).length, 0);
});
