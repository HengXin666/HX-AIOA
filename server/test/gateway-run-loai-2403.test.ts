import assert from "node:assert/strict";
import { test } from "node:test";
import { gatewayRunAt, gatewayRunOf, normalizeProjects } from "@hx-aioa/protocol";

// #2403 回归二: BotArk v1.13.30 (botark#114) Loai /accounts/:id/projects 混合返回: 本进程在途 working, 收齐 idle,
// 发送失败或不是本进程发起的会话 (VPS 重启前的老会话) 不带 status; loai_new_* 别名有状态时单独一行带 aliasOf
const mixed = [
  { id: "s-old" },
  { id: "s-run", status: "working" },
  { id: "s-done", status: "idle" },
  { id: "loai_new_a", status: "working", aliasOf: "s-new" },
  { id: "s-new" },
  { id: "loai_new_b", aliasOf: "s-b" },
  { id: "s-b", status: "idle" },
];

test("协议: Loai 混合列表按会话判, 不按别的会话有没有 status", () => {
  assert.equal(gatewayRunOf(mixed, "s-old", true), "none", "Loai 会话在列表里没 status: 不报状态, 不等 31 分钟兜底");
  assert.equal(gatewayRunOf(mixed, "s-run", true), "working");
  assert.equal(gatewayRunOf(mixed, "s-done", true), "idle");
  assert.equal(gatewayRunOf(mixed, "s-gone", true), "unknown", "列表里缺这一项仍是问不清");
  assert.equal(gatewayRunOf([{ id: "loai_old" }, { id: "s-run", status: "working" }], "loai_old"), "none", "loai_* 会话不用给平台也认得");
  // aliasOf 映射
  assert.equal(gatewayRunOf(mixed, "loai_new_a"), "working", "问别名: 别名行自己的状态");
  assert.equal(gatewayRunOf(mixed, "s-new", true), "working", "问真实会话: 它没状态时看指向它的别名行");
  assert.equal(gatewayRunOf(mixed, "loai_new_b"), "idle", "别名行没状态: 看真实会话");
  assert.equal(gatewayRunOf([{ id: "s-run", status: "working" }], "loai_new_z"), "none", "不在列表的别名");
});

test("协议: Hark 等报状态的网关, 本会话缺 status 仍是 unknown (#2403 场景不变)", () => {
  assert.equal(gatewayRunOf(mixed, "s-old"), "unknown");
  assert.equal(gatewayRunOf(mixed, "s-old", false), "unknown");
  assert.equal(gatewayRunOf([{ id: "p1" }, { id: "p2" }], "p1"), "none", "整表不报照旧");
});

test("normalizeProjects 透传 aliasOf, 没有不加键", () => {
  const out = normalizeProjects({ projects: [{ id: "loai_new_a", status: "Working", aliasOf: "s-new" }, { id: "loai_new_c", status: "working", aliasOf: null }, { id: "s1" }] });
  assert.deepEqual(out.map((p) => [p.id, p.status, p.aliasOf]), [["loai_new_a", "working", "s-new"], ["loai_new_c", "working", undefined], ["s1", undefined, undefined]]);
  assert.equal("aliasOf" in out[1]!, false);
});

test("gatewayRunAt: 问不清时才查账号平台, Loai 判 none, Hark 仍 unknown, 平台查一次就记住", async () => {
  let ws = 0;
  const svc = (platform: string, id: string) => ({
    projects: async () => normalizeProjects({ projects: mixed }),
    workspace: async () => (ws++, { accounts: [{ id, name: id, handle: "", status: "online", platform }] }) as never,
  });
  const loai = svc("meta-mmai", "L1");
  assert.equal((await gatewayRunAt(loai, "gw-u", "L1", "s-run")).run, "working");
  assert.equal(ws, 0, "问得清时不查平台");
  assert.equal((await gatewayRunAt(loai, "gw-u", "L1", "s-old")).run, "none");
  assert.equal((await gatewayRunAt(loai, "gw-u", "L1", "s-old")).run, "none");
  assert.equal(ws, 1, "平台不变, 进程内记住");
  const hark = svc("hark", "H1");
  assert.equal((await gatewayRunAt(hark, "gw-u", "H1", "s-old")).run, "unknown");
  assert.equal(ws, 2);
  const broken = { projects: async () => normalizeProjects({ projects: mixed }), workspace: async () => Promise.reject(new Error("超时")) };
  assert.equal((await gatewayRunAt(broken, "gw-u", "X1", "s-old")).run, "unknown", "查不到平台按原判");
  const down = { projects: async () => Promise.reject(new Error("超时")) };
  assert.deepEqual(await gatewayRunAt(down, "gw-u", "L1", "s-old"), { list: null, run: "unknown" });
  assert.deepEqual(await gatewayRunAt(loai, "gw-u", undefined, "s-old"), { list: null, run: "unknown" });
});
