import assert from "node:assert/strict";
import { test } from "node:test";

const { CLOUD_AGENT_ROOT_GROUPS, CLOUD_AGENT_UNGROUPED, parseCloudAgentGroup, parseCloudAgentWorkspacePatch } = await import("@hx-aioa/protocol");
const { addGroupPatch, applyPatch, metaBody, removeGroupPatch, renameGroupPatch } = await import("../src/cloud-agent/workspace");
const { migrateGroups, normalizeWorkspace } = await import("@hx-aioa/protocol");
const { normalizeAccounts } = await import("../src/cloud-agent/accounts");
const { ApiFail } = await import("../src/http");

const [AIOA, LOCAL, IDLE] = CLOUD_AGENT_ROOT_GROUPS.map((g) => g.id);
const status = (code: number) => (e: unknown) => e instanceof ApiFail && e.status === code;

/** 线上现在的扁平分组: [工作区] / AIOA / 额度0 加一个认不出的。 */
const flatRaw = () => ({
  workspace: {
    groups: [
      { id: "g_ws", name: "[工作区]", collapsed: true },
      { id: "g_aioa", name: "AIOA" },
      { id: "g_zero", name: "额度0" },
      { id: "g_misc", name: "杂项" },
    ],
    bots: [
      { id: "b1", name: "甲", groupId: "g_ws", activeAccountId: "a1" },
      { id: "b2", name: "乙", groupId: "g_aioa", activeAccountId: "a2" },
      { id: "b3", name: "丙", groupId: "g_zero", activeAccountId: "a3" },
      { id: "b4", name: "丁", groupId: "g_misc", activeAccountId: "a4" },
    ],
    accounts: {
      a1: { id: "a1", handle: "a1@x.com", platform: "hark" },
      a2: { id: "a2", handle: "a2@x.com", platform: "hark" },
      a3: { id: "a3", handle: "a3@x.com" },
      a4: { id: "a4", handle: "a4@x.com", platform: "cloud" },
    },
  },
});

test("迁移: 扁平分组按名挂到三个一级根下, 旧 id 不变, 成员一个不丢", () => {
  const ws = normalizeWorkspace(flatRaw());
  const by = new Map(ws.groups.map((g) => [g.id, g]));
  assert.deepEqual(ws.groups.filter((g) => !g.parentId).map((g) => g.name), ["AIOA使用中", "本地使用中", "未使用"]);
  assert.deepEqual([by.get("g_ws")?.parentId, by.get("g_ws")?.name, by.get("g_ws")?.collapsed], [IDLE, "满额度", true]);
  assert.deepEqual([by.get("g_aioa")?.parentId, by.get("g_aioa")?.name], [AIOA, "待命"]);
  assert.deepEqual([by.get("g_zero")?.parentId, by.get("g_zero")?.name], [IDLE, "额度0"]);
  assert.deepEqual([by.get("g_misc")?.parentId, by.get("g_misc")?.name], [IDLE, "杂项"]);
  assert.deepEqual(ws.agents.map((a) => [a.id, a.groupId]), [["b1", "g_ws"], ["b2", "g_aioa"], ["b3", "g_zero"], ["b4", "g_misc"]]);
  assert.ok(by.has(LOCAL));
});

test("迁移幂等: 已是树原样返回; 远端丢了 parentId 只剩新名时重读仍落回原处", () => {
  const once = normalizeWorkspace(flatRaw()).groups;
  assert.equal(migrateGroups(once), once);
  const lost = once.map(({ parentId: _p, ...g }) => g);
  assert.deepEqual(migrateGroups(lost).map((g) => [g.id, g.parentId ?? "", g.name]), once.map((g) => [g.id, g.parentId ?? "", g.name]));
});

test("迁移后写回远端: metaBody 带 parentId 与 order, Agent 归属不变", () => {
  const ws = normalizeWorkspace(flatRaw());
  const body = metaBody(applyPatch(ws, renameGroupPatch(ws, "g_misc", { order: 5 })));
  assert.equal(body.groups.find((g) => g.id === "g_misc")?.order, 5);
  assert.equal(body.groups.find((g) => g.id === "g_ws")?.parentId, IDLE);
  assert.deepEqual(body.bots.map((b) => [b.matchHandle, b.groupId]), [["a1@x.com", "g_ws"], ["a2@x.com", "g_aioa"], ["a3@x.com", "g_zero"], ["a4@x.com", "g_misc"]]);
});

test("防环: 移到自己或自己的子分组下被拒, 一级根不能移动也不能删", () => {
  let ws = normalizeWorkspace(flatRaw());
  ws = applyPatch(ws, addGroupPatch(ws, "g_hark", "Hark", AIOA));
  ws = applyPatch(ws, renameGroupPatch(ws, "g_aioa", { parentId: "g_hark" }));
  assert.equal(ws.groups.find((g) => g.id === "g_aioa")?.parentId, "g_hark");
  assert.throws(() => applyPatch(ws, renameGroupPatch(ws, "g_hark", { parentId: "g_aioa" })), status(409));
  assert.throws(() => applyPatch(ws, renameGroupPatch(ws, "g_hark", { parentId: "g_hark" })), status(409));
  assert.throws(() => renameGroupPatch(ws, AIOA, { parentId: IDLE }), status(409));
  assert.throws(() => removeGroupPatch(ws, AIOA), status(409));
  assert.throws(() => removeGroupPatch(ws, "g_hark"), status(409));
});

test("树的规矩: 父分组要存在, 最多三级, 同级不重名, 不同级可同名", () => {
  let ws = normalizeWorkspace(flatRaw());
  assert.throws(() => applyPatch(ws, renameGroupPatch(ws, "g_misc", { parentId: "nope" })), status(409));
  ws = applyPatch(ws, addGroupPatch(ws, "g_l2", "云Agent", IDLE));
  ws = applyPatch(ws, addGroupPatch(ws, "g_l3", "额度0", "g_l2"));
  assert.throws(() => applyPatch(ws, addGroupPatch(ws, "g_l4", "太深", "g_l3")), status(409));
  assert.throws(() => addGroupPatch(ws, "g_dup", "满额度", IDLE), status(409));
});

test("Agent 只挂叶子分组: 移进有子分组的组被拒, 给有 Agent 的组加子分组也被拒", () => {
  const ws = normalizeWorkspace(flatRaw());
  assert.throws(() => applyPatch(ws, { agents: [{ id: "b1", groupId: AIOA }] }), status(409));
  assert.throws(() => applyPatch(ws, addGroupPatch(ws, "g_sub", "子", "g_ws")), status(409));
  assert.throws(() => applyPatch(ws, { agents: [{ id: "b1", groupId: LOCAL }] }), status(409), "空的一级根也不直接挂");
  const moved = applyPatch(ws, { agents: [{ id: "b1", groupId: "g_aioa" }] });
  assert.equal(moved.agents.find((a) => a.id === "b1")?.groupId, "g_aioa");
});

test("platform 透传到账号列表; 未分组挂在 未使用 下, 移入非叶子分组的协议解析与校验", () => {
  const ws = normalizeWorkspace(flatRaw());
  assert.equal(ws.accounts.find((a) => a.id === "a1")?.platform, "hark");
  const list = normalizeAccounts({ accounts: [{ id: "a4", handle: "a4@x.com", platform: "cloud" }, { id: "a9", handle: "a9@x.com" }] }, ws);
  assert.equal(list.accounts.find((a) => a.id === "a4")?.platform, "cloud");
  assert.equal(list.accounts.find((a) => a.id === "a1")?.platform, "hark");
  assert.equal(list.accounts.find((a) => a.id === "a9")?.platform, undefined);
  assert.equal(list.groups.find((g) => g.id === CLOUD_AGENT_UNGROUPED)?.parentId, IDLE);
  assert.deepEqual(parseCloudAgentGroup({ parentId: null, order: 2 }), { parentId: null, order: 2 });
  assert.equal(typeof parseCloudAgentGroup({ parentId: "坏 id" }), "string");
  assert.equal(typeof parseCloudAgentGroup({ order: 1.5 }), "string");
  const patch = parseCloudAgentWorkspacePatch({ groups: [{ id: "g1", name: "一", parentId: IDLE, order: 1 }] });
  assert.deepEqual(patch, { groups: [{ id: "g1", name: "一", parentId: IDLE, order: 1 }] });
});

// #906 收尾: BotArk 账号与工作区接口给的是 platformId (src/main/web/restApi.ts accountSummary), 之前只读 platform 全落到 "其他平台"
test("platformId 也认: 工作区与账号列表都读得出平台, 统一小写", () => {
  const ws = normalizeWorkspace({ workspace: { groups: [], bots: [], accounts: { b1: { id: "b1", handle: "b1@x.com", platformId: "Hark" } } } });
  assert.equal(ws.accounts.find((a) => a.id === "b1")?.platform, "hark");
  const list = normalizeAccounts({ accounts: [{ id: "b2", handle: "b2@x.com", platformId: "meta-muse" }, { id: "b3", handle: "b3@x.com" }] }, ws);
  assert.equal(list.accounts.find((a) => a.id === "b2")?.platform, "meta-muse");
  assert.equal(list.accounts.find((a) => a.id === "b1")?.platform, "hark", "账号列表没给的从工作区补");
  assert.equal(list.accounts.find((a) => a.id === "b3")?.platform, undefined);
});

test("空分组回收 (#1098): 空叶子与变空父组不提交, 一级根与有 Agent 的组保留, removeEmptyGroups=true", async () => {
  const { accountMetaBody } = await import("../src/cloud-agent/accounts");
  let ws = normalizeWorkspace(flatRaw());
  ws = applyPatch(ws, addGroupPatch(ws, "g_parent", "父", IDLE));
  ws = applyPatch(ws, addGroupPatch(ws, "g_leaf", "空叶", "g_parent"));
  ws = applyPatch(ws, addGroupPatch(ws, "g_empty", "空组", IDLE));
  const body = metaBody(ws);
  const ids = body.groups.map((g) => g.id);
  assert.equal(body.removeEmptyGroups, true);
  assert.ok(!ids.includes("g_leaf") && !ids.includes("g_parent") && !ids.includes("g_empty"), "空壳回收");
  assert.ok(ids.includes(AIOA) && ids.includes(LOCAL) && ids.includes(IDLE), "一级根保留");
  assert.ok(ids.includes("g_ws") && ids.includes("g_aioa") && ids.includes("g_misc"), "有 Agent 的组保留");
  const list = normalizeAccounts({ accounts: [{ id: "a1", handle: "a1@x.com" }] }, ws);
  const ab = accountMetaBody(list, "a1", { name: "甲" });
  assert.equal(ab.removeEmptyGroups, true);
  assert.ok(!ab.groups.some((g) => g.id === "g_empty"), "账号侧同样回收");
});

test("空分组回收 (#1098): 本次新建的空分组在该次同步保留", () => {
  let ws = normalizeWorkspace(flatRaw());
  ws = applyPatch(ws, addGroupPatch(ws, "g_new", "新组", IDLE));
  assert.ok(metaBody(ws, ["g_new"]).groups.some((g) => g.id === "g_new"));
  assert.ok(!metaBody(ws).groups.some((g) => g.id === "g_new"), "下次同步没成员就回收");
});
