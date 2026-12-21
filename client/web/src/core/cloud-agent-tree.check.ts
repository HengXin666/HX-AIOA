// #906 Web 分组树自测: 同级顺序, 全路径, 叶子, 移动目标 (防环, 限三级, 有直属账号的不收子组), 侧栏账号顺序与画出来一致
// node --import tsx client/web/src/core/cloud-agent-tree.check.ts (不进应用包)
import type { CloudAccount, CloudAgentGroup } from "@hx-aioa/protocol";
import { accountListOf, groupKids, groupPathName, groupSubtree, leafGroups, moveTargets } from "./cloud-agent";
import { sidebarOrder } from "../ui/cloudagent/AccountList";

let n = 0;
function ok(cond: unknown, what: string): void {
  n++;
  if (!cond) throw new Error(`失败: ${what}`);
}
const eq = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

const G: CloudAgentGroup[] = [
  { id: "g_hark", name: "Hark", parentId: "g_root_aioa" },
  { id: "g_root_idle", name: "未使用", order: 2 },
  { id: "g_root_aioa", name: "AIOA使用中", order: 0 },
  { id: "g_root_local", name: "本地使用中", order: 1 },
  { id: "g_dispatch", name: "调度中", parentId: "g_hark" },
  { id: "g_wait", name: "待命", parentId: "g_root_aioa" },
  { id: "g_full", name: "满额度", parentId: "g_root_idle" },
];
const A = [{ id: "a1", groupId: "g_dispatch" }, { id: "a2", groupId: "g_wait" }, { id: "a3", groupId: "g_full" }] as CloudAccount[];

ok(eq(groupKids(G).map((g) => g.name), ["AIOA使用中", "本地使用中", "未使用"]), "一级按 order");
ok(eq(groupKids(G, "g_root_aioa").map((g) => g.name), ["Hark", "待命"]), "同级 order 相同按原顺序");
ok(groupPathName(G, "g_dispatch") === "AIOA使用中/Hark/调度中", "全路径");
ok(eq([...groupSubtree(G, "g_root_aioa")].sort(), ["g_dispatch", "g_hark", "g_root_aioa", "g_wait"]), "子孙");
ok(eq(leafGroups(G).map((g) => g.id).sort(), ["g_dispatch", "g_full", "g_wait"]), "叶子不含一级根与有子分组的");
ok(eq(leafGroups([{ id: "g1", name: "工作" }, { id: "g2", name: "备用" }]).map((g) => g.id), ["g1", "g2"]), "扁平分组都是叶子");
const t = (id: string) => moveTargets(G, A, G.find((g) => g.id === id)!).map((g) => g.id).sort();
ok(!t("g_hark").includes("g_dispatch") && !t("g_hark").includes("g_hark"), "不能移到自己或子孙下");
ok(!t("g_hark").includes("g_wait"), "有直属账号的分组不收子组");
ok(eq(t("g_hark"), ["g_root_aioa", "g_root_idle", "g_root_local"]), "两级高的分组只能挂一级下 (限三级)");
ok(t("g_full").includes("g_hark") && !t("g_full").includes("g_dispatch"), "一级高的可挂到二级下, 不能挂到有账号的叶子下");
const list = accountListOf({ groups: G, accounts: A.map((a) => ({ ...a, email: "", name: a.id })) });
ok(list.groups.find((g) => g.id === "g_hark")?.parentId === "g_root_aioa", "接口里的 parentId 保留");
ok(list.groups.find((g) => g.id === "g_root_idle")?.order === 2, "order 保留");
ok(eq(sidebarOrder(list), ["a1", "a2", "a3"]), "侧栏账号顺序按树先序");
console.log(`分组树自测通过: ${n} 项`);
