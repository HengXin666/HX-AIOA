import {
  PATH_CONVERGE_MIGRATE,
  PATH_CONVERGE_MIGRATE_ROLLBACK,
  domainMigrationLine,
  domainMigrationPlan,
  migrateDomainCore,
  migrationRunView,
  type ChatPlace,
  type Domain,
  type DomainMigrationRun,
  type DomainMigrationView,
} from "@hx-aioa/protocol";
import { MOCK_NOW, MOCK_PROJECTS } from "../../core/projects-mock";

// 截图 harness 的假服务端 (#2541): 计划用协议真函数按假项目数据算 (域 6 个); &converge=applied|failed|rolled 预置一条记录, 执行 / 回滚只改内存
const real = MOCK_PROJECTS.projects.filter((p) => !p.builtin);
const domains: Domain[] = real.flatMap((p) => p.domains.map((d) => ({ id: d.id, project: p.id, name: d.name, ord: d.ord })));
const places: ChatPlace[] = real.flatMap((p) => p.chats.map((c) => ({ channel: c.channel, project: p.id, ord: c.ord, ...(c.domain ? { domain: c.domain } : {}) })));
const notifies = real.flatMap((p) => p.domains.flatMap((d) => (d.notify ? [{ uid: "u_hx", target: `d:${d.id}`, mode: d.notify }] : [])));
const plan = domainMigrationPlan({
  moves: migrateDomainCore({ mode: "project", domains, places }).moves,
  domains,
  places,
  notifies,
  stars: [{ uid: "u_hx", star: { k: "domain", id: "d_fe" } }],
  workspaceOf: (id) => real.find((p) => p.id === id)?.workspace ?? null,
});
const HOUR = 3_600_000;
const run = (state: DomainMigrationRun["state"]): DomainMigrationRun => ({
  id: `mr_${state}`,
  at: MOCK_NOW - HOUR,
  by: "u_hx",
  state,
  counts: plan.counts,
  total: plan.steps.length,
  applied: state === "failed" ? 7 : plan.steps.length,
  rolledBack: state === "applied" ? 0 : state === "failed" ? 7 : plan.steps.length,
  undo: state === "applied" ? plan.rollback : [],
  ...(state === "failed" ? { error: "KV 写挂了" } : {}),
  ...(state === "rolled_back" ? { undoneAt: MOCK_NOW } : {}),
});
const PRESET: Record<string, DomainMigrationRun["state"]> = { applied: "applied", failed: "failed", rolled: "rolled_back" };
const preset = PRESET[new URLSearchParams(location.search).get("converge") ?? ""];
let runs: DomainMigrationRun[] = preset ? [run(preset)] : [];

export function convergeRoute(path: string, init?: RequestInit): unknown {
  if (path === PATH_CONVERGE_MIGRATE && init?.method === "POST") {
    runs = [run("applied"), ...runs];
    return { run: migrationRunView(runs[0]!) };
  }
  if (path === PATH_CONVERGE_MIGRATE) {
    const applied = runs[0]?.state === "applied";
    const now = applied ? { ...plan, steps: [], rollback: [], byDomain: [], counts: { domains: 0, projects: 0, chats: 0, notifies: 0, stars: 0 } } : plan;
    return { plan: now, line: domainMigrationLine(now), runs: runs.map(migrationRunView) } satisfies DomainMigrationView;
  }
  if (path === PATH_CONVERGE_MIGRATE_ROLLBACK) {
    runs = runs.map((r, i) => (i === 0 ? { ...r, state: "rolled_back", rolledBack: r.undo.length, undo: [], undoneAt: MOCK_NOW } : r));
    return { run: migrationRunView(runs[0]!) };
  }
  return undefined;
}
