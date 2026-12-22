import assert from "node:assert/strict";
import { test } from "node:test";
import { AGENT_KIND_IDS, AGENT_KINDS, CLOUD_MODES, agentSetupLine, agentSetupUrl, cloudKind, kindTitle, permsAllowed, tokenPrompt } from "@hx-aioa/protocol";
import { CtxStore } from "../src/ctx/store";
import { memSql } from "./sql";

// 三种 Agent (#534): 协议里一个有限类型 + 注册表, 两端同源; 旧令牌一次迁成本地 Agent
test("种类注册表: 三种, 云 Agent 两种模式, 每种一句短说明, 凭据与权限上限", () => {
  assert.deepEqual([...AGENT_KIND_IDS], ["local", "cloud-user", "cloud-poll"]);
  assert.deepEqual(CLOUD_MODES.map(cloudKind), ["cloud-user", "cloud-poll"]);
  for (const k of AGENT_KIND_IDS) assert.ok([...AGENT_KINDS[k].line].length <= 18, `${k} 的说明要短`);
  assert.equal(kindTitle("cloud-user"), "云 Agent · 用户触发");
  assert.equal(kindTitle("local"), "本地 Agent");
  assert.ok(permsAllowed("local", ["read", "listen", "send"]));
  assert.ok(permsAllowed("cloud-user", ["read", "listen", "send"]) && !permsAllowed("cloud-user", []));
  assert.ok(!permsAllowed("cloud-poll", ["listen"]));
  assert.equal(tokenPrompt("cloud-user", "claude"), "cloud-user");
  assert.equal(tokenPrompt("local", "claude"), "ctx-connect-claude");
});

test("一句话接入: 地址里只有凭据, 句子固定", () => {
  const url = agentSetupUrl("https://a.test", "hxc_x/y");
  assert.equal(url, "https://a.test/agent-setup/hxc_x%2Fy");
  assert.equal(agentSetupLine(url), "帮我按照 https://a.test/agent-setup/hxc_x%2Fy 严格操作");
});

test("迁移: 之前颁发的令牌没有种类, 开库时一次补成本地 Agent, 已有种类的不动", () => {
  const sql = memSql();
  sql.exec("CREATE TABLE ctx_grant (id TEXT PRIMARY KEY, hash TEXT NOT NULL UNIQUE, uid TEXT NOT NULL, body TEXT NOT NULL)");
  const row = (id: string, body: object) => sql.exec("INSERT INTO ctx_grant (id, hash, uid, body) VALUES (?, ?, ?, ?)", id, `h_${id}`, "u", JSON.stringify({ id, uid: "u", ...body }));
  row("old", { name: "旧" });
  row("cu", { name: "云", kind: "cloud-user" });
  const store = new CtxStore(sql);
  assert.equal(store.grant("old")?.kind, "local");
  assert.equal(store.grant("cu")?.kind, "cloud-user");
  assert.equal(sql.exec(`UPDATE ctx_grant SET body = json_set(body, '$.kind', 'local') WHERE json_extract(body, '$.kind') IS NULL`).rowsWritten, 0, "重跑不再写");
});
