// 项目数据层纯逻辑自测: node --import tsx client/web/src/core/projects.check.ts (不进应用包)
import { DM_PROJECT_ID, dmChannel, type ProjectView, type ProjectsView } from "@hx-aioa/protocol";
import { applyProjects, domainOfChat, parseProjectsFrame, projectBadges, projectKeyOf, resolveCurrent, starredProjects, workspaceTree } from "./projects-model";
import { UNSORTED_PROJECT } from "./projects-const";
import { MOCK_CHATS, MOCK_PROJECTS } from "./projects-mock";

let n = 0;
function ok(cond: unknown, what: string): void {
  n++;
  if (!cond) throw new Error(`失败: ${what}`);
}
const frame = (raw: Record<string, unknown>) => {
  const f = parseProjectsFrame({ t: "projects", ...raw });
  if (!f) throw new Error("帧解析失败");
  return f;
};
const EMPTY: ProjectsView = { workspaces: [], projects: [], stars: [] };
const ids = (v: ProjectsView) => v.projects.map((p) => p.id).join();
const dev = MOCK_PROJECTS.projects.find((p) => p.id === "j:dev") as ProjectView;

const full = applyProjects(EMPTY, frame({ full: MOCK_PROJECTS }));
ok(ids(full) === ids(MOCK_PROJECTS) && full.workspaces.length === 2 && full.stars.length === 1, "full 整份替换");
ok(parseProjectsFrame({ t: "chat_sync" }) === null && parseProjectsFrame({ t: "projects", full: { workspaces: 1 } }) === null, "不是 projects 帧或整份形状不对返回 null");
const dirty = parseProjectsFrame({ t: "projects", full: { workspaces: [{ id: "w:a", name: "A" }, { name: "坏" }], projects: [{ id: "j:x" }], stars: "坏" } });
ok(dirty?.full?.workspaces.length === 1 && dirty.full.projects.length === 0 && dirty.full.stars.length === 0, "坏条目丢掉");

const renamed = { ...dev, name: "研发组" };
const fresh: ProjectView = { ...dev, id: "j:new", name: "新项目", chats: [] };
const up = applyProjects(full, frame({ upsert: { projects: [renamed, fresh], workspaces: [{ ...MOCK_PROJECTS.workspaces[1], name: "HX" }] } }));
ok(up.projects.find((p) => p.id === "j:dev")?.name === "研发组" && up.projects.findIndex((p) => p.id === "j:dev") === full.projects.findIndex((p) => p.id === "j:dev"), "upsert 按 id 整条替换, 位置不变");
ok(up.projects[up.projects.length - 1]?.id === "j:new" && up.workspaces[1]?.name === "HX" && up.stars === full.stars, "新项目排在后面, 工作区也换, 没给 stars 不动");

const rm = applyProjects(up, frame({ remove: { projects: ["j:new", "j:qa"], workspaces: ["w:hxoa"] } }));
ok(!rm.projects.some((p) => p.id === "j:new" || p.id === "j:qa") && rm.workspaces.length === 1, "remove 删掉项目与工作区");
const st = applyProjects(rm, frame({ stars: [{ k: "project", id: "j:product" }] }));
ok([...starredProjects(st)].join() === "j:product", "stars 整份替换");

ok(projectKeyOf(full, "1103") === "j:dev" && domainOfChat(full, "1103") === "d_be", "域内群: 项目与域");
ok(projectKeyOf(full, "1004") === "j:product" && domainOfChat(full, "1004") === undefined, "平铺在项目下的群没有域");
ok(projectKeyOf(full, dmChannel("u_hx", "u_xm")) === DM_PROJECT_ID, "dm: 归私聊");
ok(projectKeyOf(full, "1401") === UNSORTED_PROJECT, "不在任何 chats 里 = 未归类");
const dropped = applyProjects(full, frame({ upsert: { projects: [{ ...dev, chats: dev.chats.filter((c) => c.channel !== "1105") }] } }));
ok(projectKeyOf(dropped, "1105") === UNSORTED_PROJECT && projectKeyOf(full, "1105") === "j:dev", "删群后项目重发, 群从状态消失");

ok(resolveCurrent(full, "j:dev") === "j:dev" && resolveCurrent(rm, "j:qa") === DM_PROJECT_ID && resolveCurrent(full, null) === DM_PROJECT_ID, "当前项目没了退回私聊");
ok(resolveCurrent(full, UNSORTED_PROJECT) === DM_PROJECT_ID, "未归类不能进入, 退回私聊");
const tree = workspaceTree(full);
ok(tree.map((t) => t.workspace.name).join() === "新手村,HX-OA" && tree[1]?.projects.map((p) => p.name).join() === "产品组,开发组,测试组,运营组", "工作区 → 项目按 ord, 私聊不在树里");

const one = { unread: 1, alerts: 1 };
const badges = projectBadges(full, [...MOCK_CHATS, { channel: "1201" }], () => one);
ok(badges.get("j:dev")?.unread === 5 && badges.get(DM_PROJECT_ID)?.alerts === 2 && badges.get(UNSORTED_PROJECT)?.unread === 1, "角标按项目节点累加");
ok(!badges.has("j:qa"), "未加入的项目不计角标");
console.log(`projects.check: ${n} 项通过`);
