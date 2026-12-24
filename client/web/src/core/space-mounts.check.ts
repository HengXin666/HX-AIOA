// 插件空间整页与页头动作走注册表 (#1359): node --import tsx client/web/src/core/space-mounts.check.ts (不进应用包)
import ca from "../../../../server/src/cloud-agent/manifest.json";
import { spaceActionsOf, spacePageOf } from "./space-mounts";

let n = 0;
function ok(cond: unknown, what: string): void {
  n++;
  if (!cond) throw new Error(`失败: ${what}`);
}
type M = Parameters<typeof spacePageOf>[1][number] & { title: string };
const MOUNTS: M[] = (ca.contributes.mounts as Omit<M, "plugin">[]).map((m) => ({ ...m, plugin: ca.id }));
const SPACE = `widgets:${ca.id}`;
const only = (slot: string) => MOUNTS.filter((m) => m.slot === slot);

ok(spacePageOf(SPACE, MOUNTS)?.host === "cloud-agent.space", "云 Agent 空间有 space.page 挂载: 整页画云 Agent");
ok(spacePageOf(SPACE, only("space.action")) === undefined, "没有 space.page 挂载: 照常画面板网格");
ok(spacePageOf("widgets:hengxin666.todo", MOUNTS) === undefined, "别的插件的空间不吃云 Agent 的整页");
const acts = spaceActionsOf(SPACE, MOUNTS);
ok(acts.map((m) => m.host).join() === "dispatch.stats,dispatch.fails,receipt.stats", "有 space.action 挂载: 调度统计, 派活没接成, 回执监听三个按钮, 顺序同改前");
ok(acts.map((m) => m.title).join() === "调度统计,派活没接成,回执监听", "按钮文字同改前");
ok(spaceActionsOf(SPACE, only("space.page")).length === 0, "没有 space.action 挂载: 页头没有统计按钮与弹窗");
ok(spaceActionsOf(SPACE, [...MOUNTS, { ...acts[0]!, id: "x.dup", order: 99 }]).length === 3, "同一原生页挂两次只出一个按钮");
ok(spaceActionsOf(SPACE, [{ id: "x.bad", slot: "space.action", host: "res.hosts", plugin: ca.id } as M]).length === 0, "插槽对不上的原生页不认");
console.log(`space-mounts: ${n} 项通过`);
