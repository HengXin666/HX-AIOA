import assert from "node:assert/strict";
import { test } from "node:test";
import { memSql } from "./sql";

const { parseManifest } = await import("@hx-aioa/protocol");
const { AllowStore } = await import("../src/plugins/allow-store");
const { PluginKernel } = await import("../src/plugins/kernel");
const { applyDefaultOn } = await import("../src/plugins/default-on");

// 新账号/成员默认启用: 只给没表过态的成员账号补上, 主人与点过停用的不动, 按账号各自独立
const ID = "hengxin666.demo";
const OWNER = "u-owner";
const BOB = "u-bob";
const AMY = "u-amy";
const NEW = "u-new";

function row(id: string, version = "1.0.0") {
  const m = parseManifest({ id, name: id, summary: "s", version, readme: "README.md", prompt: "prompt.md", group: { title: id }, api: "2", engines: { aioa: "^2" }, tenancy: { audience: "all", data: "own" } });
  if (typeof m === "string") throw new Error(m);
  return { meta: { id, version, name: id, by: OWNER, at: 1 }, manifest: m, prompt: "p" };
}

function setup() {
  const sql = memSql();
  const kernel = new PluginKernel(new AllowStore(sql));
  kernel.put(row(ID));
  const pushed: string[] = [];
  const core = {
    kernel,
    users: { ownerId: () => OWNER },
    l2a: { unmet: () => [], changed: (_id: string, uid: string) => void pushed.push(uid) },
    sockets: { clients: () => [], chatSockets: () => [], toV1Clients: () => undefined },
    spaces: { remove: async () => false, get: async () => null },
  };
  return { sql, kernel, core: core as never, pushed };
}

test("打开默认启用: 只给没表过态的成员启用, 主人和点过停用的不动", () => {
  const { kernel, core, pushed } = setup();
  // BOB 自己停用过 (表过态), AMY 从没碰过
  kernel.markPicked(BOB, ID);
  assert.equal(applyDefaultOn(core, [OWNER, BOB, AMY], ID), 0, "没打开时什么都不做");
  assert.ok(kernel.setDefaultOn(ID, true));
  assert.equal(applyDefaultOn(core, [OWNER, BOB, AMY], ID), 1);
  assert.ok(kernel.isEnabled(AMY, ID));
  assert.ok(!kernel.isEnabled(BOB, ID));
  assert.ok(!kernel.isEnabled(OWNER, ID), "主人自己决定, 不替他开");
  assert.deepEqual(pushed, [AMY]);
  // 再跑一次不重复
  assert.equal(applyDefaultOn(core, [OWNER, BOB, AMY]), 0);
});

test("新账号注册时补上; 自己停用后不再被开回来", () => {
  const { kernel, core } = setup();
  kernel.setDefaultOn(ID, true);
  assert.equal(applyDefaultOn(core, [NEW]), 1);
  assert.ok(kernel.isEnabled(NEW, ID));
  kernel.markPicked(NEW, ID);
  kernel.setEnabled(NEW, ID, false);
  assert.equal(applyDefaultOn(core, [NEW]), 0);
  assert.ok(!kernel.isEnabled(NEW, ID));
});

test("标记随换版本保留, 撤销放行清掉; 关掉不动已启用的; 唤醒后从库里恢复", () => {
  const { sql, kernel, core } = setup();
  kernel.setDefaultOn(ID, true);
  kernel.put(row(ID, "1.1.0"));
  assert.equal(kernel.get(ID)?.meta.defaultOn, true, "换版本保留");
  assert.equal(new PluginKernel(new AllowStore(sql)).get(ID)?.meta.defaultOn, true);
  applyDefaultOn(core, [AMY]);
  kernel.setDefaultOn(ID, false);
  assert.equal(kernel.get(ID)?.meta.defaultOn, undefined);
  assert.ok(kernel.isEnabled(AMY, ID), "关掉只影响以后");
  kernel.markPicked(BOB, ID);
  kernel.revoke(ID);
  kernel.put(row(ID));
  assert.equal(kernel.get(ID)?.meta.defaultOn, undefined, "撤销后重新放行要重新打开");
  kernel.setDefaultOn(ID, true);
  assert.equal(applyDefaultOn(core, [BOB]), 1, "撤销时表态记录一起清掉");
  assert.equal(kernel.setDefaultOn("hengxin666.none", true), false);
});
