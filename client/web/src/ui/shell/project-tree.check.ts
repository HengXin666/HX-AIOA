// 侧栏项目树纯逻辑自测: node --import tsx client/web/src/ui/shell/project-tree.check.ts (不进应用包)
import type { ProjectView, WorkspaceView } from "@hx-aioa/protocol";
import { projectActivity, treeSections } from "./project-tree";

let n = 0;
function ok(cond: unknown, what: string): void {
  n++;
  if (!cond) throw new Error(`失败: ${what}`);
}
const ws: WorkspaceView = { id: "w:a", name: "A", builtin: false, ord: 0, member: true, manage: false, create: "no" };
const proj = (id: string, ord: number, joined = true): ProjectView => ({
  id, workspace: ws.id, name: id, access: "workspace", status: "active", createdBy: "u", created: 0, ord,
  ...(joined ? { role: "member" as const } : {}), manage: false, domains: [], chats: [],
});
const ps = [proj("p1", 0), proj("p2", 1), proj("p3", 2), proj("p4", 3), proj("p5", 4, false), proj("p6", 5)];
const nodes = [{ workspace: ws, projects: ps }];
const names = (s: ReturnType<typeof treeSections>) => s[0]!.shown.map((p) => p.id).join();
const NONE = new Set<string>();

const act = projectActivity([{ k: "p6", ts: 50 }, { k: "p4", ts: 30 }, { k: "p6", ts: 90 }, { k: "p5", ts: 99 }], (c) => c.k, (c) => c.ts);
ok(act.get("p6") === 90 && act.get("p4") === 30, "活动时间取名下最新的一条");

let s = treeSections(nodes, NONE, "none", act, NONE);
ok(s[0]!.shown.length === 3, "折叠时只露三个");
ok(names(s) === "p1,p4,p6", "按活跃挑, 按原顺序排; 没加入的 p5 再活跃也不补");
ok(s[0]!.hidden === 3 && s[0]!.total === 6, "其余数进更多");

s = treeSections(nodes, new Set(["p2", "p3", "p5"]), "p1", act, NONE);
ok(names(s) === "p1,p2,p3,p5", "星标与当前总在, 超过三个也不截");

s = treeSections(nodes, NONE, "p3", act, new Set([ws.id]));
ok(names(s) === "p1,p2,p3,p4,p5,p6" && s[0]!.hidden === 0, "展开更多列出全部");

s = treeSections(nodes, NONE, "none", new Map(), NONE);
ok(names(s) === "p1,p2,p3", "都没活动按原顺序补");

console.log(`project-tree: ${n} 项通过`);
