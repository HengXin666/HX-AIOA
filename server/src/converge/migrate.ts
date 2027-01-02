import {
  DOMAIN_TARGET_PREFIX,
  MIGRATE_RUNS_MAX,
  domainMigrationLine,
  domainMigrationPlan,
  migrationRunView,
  runDomainMigration,
  runSteps,
  type DomainMigrationPlan,
  type DomainMigrationRun,
  type DomainMigrationView,
  type MigrateStep,
  type StarRef,
} from "@hx-aioa/protocol";
import { syncMine } from "../chat-sync";
import type { Core } from "../core";
import { newId } from "../projects/access";
import { PROJECT_ID_PREFIX } from "../projects/constants";
import { chatsMoved, membersOf } from "../projects/sync";
import { refreshChatRepo } from "../repo/points";
import { migrateApply, migrateDomain } from "./points";

// 域迁成项目的写库 (#2541, 接 #2515 的计划): 计划读全部人的提醒与相关人的星标; 写库逐步经 ProjectStore / 星标, 记录进 DO KV 供回滚
export const MIGRATE_RUNS_KEY = "converge_migrate_runs";
type Kv = { get<T>(key: string): Promise<T | undefined>; put<T>(key: string, value: T): Promise<void> };
const kvOf = (core: Core): Kv => core.config.storage as unknown as Kv;

export async function migrationRuns(core: Core): Promise<DomainMigrationRun[]> {
  return (await kvOf(core).get<DomainMigrationRun[]>(MIGRATE_RUNS_KEY)) ?? [];
}

async function saveRun(core: Core, run: DomainMigrationRun): Promise<void> {
  const rest = (await migrationRuns(core)).filter((r) => r.id !== run.id);
  await kvOf(core).put(MIGRATE_RUNS_KEY, [run, ...rest].slice(0, MIGRATE_RUNS_MAX));
}

const sameStar = (a: StarRef, b: StarRef) => a.k === b.k && a.id === b.id;

/** dry-run 计划: 域, 群位置, 这些域与其中的群上所有人的提醒, 可能给域打过星标的人 (主人, 相关工作区与项目成员, 设过提醒的人) 的星标。 */
export async function planDomainMigration(core: Core, uid: string, id: (domain: string) => string = () => newId(PROJECT_ID_PREFIX)): Promise<DomainMigrationPlan> {
  const store = core.projects;
  const pids = store.projects().map((p) => p.id);
  const domains = store.domains(pids);
  const places = store.places(pids);
  const inDomains = places.filter((p) => p.domain);
  const notifies = store.notifyRows([...domains.map((d) => `${DOMAIN_TARGET_PREFIX}${d.id}`), ...inDomains.map((p) => p.channel)]);
  const users = new Set([core.users.ownerId(), uid, ...notifies.map((n) => n.uid)]);
  for (const pid of new Set(domains.map((d) => d.project))) {
    store.projectMembers(pid).forEach((m) => users.add(m.member));
    const ws = store.project(pid)?.workspace;
    if (ws) store.workspaceMembers(ws).forEach((m) => users.add(m.member));
  }
  const stars: { uid: string; star: StarRef }[] = [];
  for (const u of users) for (const star of await core.projectFeed.stars(u)) if (star.k === "domain") stars.push({ uid: u, star });
  const moves = migrateDomain(core, { uid, mode: "project", domains, places }).moves;
  return domainMigrationPlan({ moves, domains, places, notifies, stars, workspaceOf: (p) => store.project(p)?.workspace ?? null, newId: id });
}

export async function migrationView(core: Core, uid: string): Promise<DomainMigrationView> {
  const plan = await planDomainMigration(core, uid);
  return { plan, line: domainMigrationLine(plan), runs: (await migrationRuns(core)).map(migrationRunView) };
}

/** 一步写库; 反向步骤 (回滚) 也走这里, 所以每步都按 "设成 to" 写, 重复执行结果一样。 */
export function stepWriter(core: Core, now = Date.now()): (s: MigrateStep) => Promise<void> {
  const store = core.projects;
  const feed = core.projectFeed;
  return async (s) => {
    switch (s.op) {
      case "project.create": {
        const src = store.project(s.source);
        if (!src) throw new Error(`原项目 ${s.source} 不在`);
        feed.change({ projects: [s.id] }, () => {
          store.ensureProject({ id: s.id, workspace: s.workspace, name: s.name, access: src.access, status: "active", createdBy: src.createdBy, created: now, ord: store.nextOrd("project", "workspace = ?", s.workspace) + 1 });
          for (const m of store.projectMembers(src.id)) store.setProjectMember(s.id, m.member, m.role, m.joined);
          if (s.icon) store.patchProject(s.id, { icon: s.icon });
        });
        if (!store.project(s.id)) throw new Error(`项目 ${s.name} 没建成`);
        return;
      }
      case "project.delete": {
        const before = membersOf(core, store.places([s.id]).map((p) => p.channel));
        feed.change({ projects: [s.id] }, () => store.deleteProject(s.id));
        chatsMoved(core, before);
        return;
      }
      case "place.move": {
        if (!store.project(s.to.project)) throw new Error(`目标项目 ${s.to.project} 不在`);
        if (s.to.domain && !store.domain(s.to.domain)) throw new Error(`目标域 ${s.to.domain} 不在`);
        const before = membersOf(core, [s.channel]);
        feed.change({ projects: [s.from.project, s.to.project] }, () => store.setPlace({ channel: s.channel, project: s.to.project, ...(s.to.domain ? { domain: s.to.domain } : {}), ord: s.to.ord }));
        chatsMoved(core, before);
        await refreshChatRepo(core, s.channel);
        return;
      }
      case "notify.set": {
        if (!s.target.startsWith(DOMAIN_TARGET_PREFIX)) {
          if (store.setNotify(s.uid, s.target, s.to)) syncMine(core, s.target, s.uid);
          return;
        }
        const d = store.domain(s.target.slice(DOMAIN_TARGET_PREFIX.length));
        feed.change({ projects: [d?.project], users: [s.uid] }, () => store.setNotify(s.uid, s.target, s.to));
        return;
      }
      case "star.retarget": {
        const cur = await feed.stars(s.uid);
        const next = cur.map((v) => (sameStar(v, s.from) ? s.to : v)).filter((v, i, all) => all.findIndex((w) => sameStar(w, v)) === i);
        if (JSON.stringify(next) !== JSON.stringify(cur)) await feed.setStars(s.uid, next);
        return;
      }
      case "domain.delete":
        feed.change({ projects: [s.domain.project] }, () => store.deleteDomain(s.domain.id));
        return;
      case "domain.restore": {
        const d = s.domain;
        if (store.domain(d.id)) return;
        if (!store.project(d.project)) throw new Error(`域 ${d.name} 的原项目不在`);
        feed.change({ projects: [d.project] }, () => {
          store.createDomain({ id: d.id, project: d.project, name: d.name });
          store.patchDomain(d.id, { ord: d.ord, icon: d.icon ?? null });
        });
        return;
      }
    }
  }
}

// 同一实例里一次只跑一个迁移或回滚 (写库中间有 await 星标)
let busy = false;

async function exclusive<T>(fn: () => Promise<T>): Promise<T | "busy"> {
  if (busy) return "busy";
  busy = true;
  try {
    return await fn();
  } finally {
    busy = false;
  }
}

export type ApplyOut = { run: DomainMigrationRun } | { deny: string } | "busy";

/** 执行: 先记一条 applying (带整份回滚, 实例中途回收也能回滚), 经切点 migrate.domain.apply 放行后逐步写, 失败自动回滚, 最后落结果。 */
export async function applyDomainMigration(core: Core, uid: string, plan: DomainMigrationPlan, now = Date.now()): Promise<ApplyOut> {
  return exclusive(async () => {
    const gate = migrateApply(core, { uid, steps: plan.steps });
    if (gate.deny) return { deny: gate.deny };
    const steps = gate.steps;
    const run: DomainMigrationRun = { id: `mr_${now.toString(36)}`, at: now, by: uid, state: "applying", counts: plan.counts, total: steps.length, applied: 0, rolledBack: 0, undo: plan.rollback };
    await saveRun(core, run);
    const r = await runDomainMigration({ steps }, { apply: true, write: stepWriter(core, now) });
    const done: DomainMigrationRun = { ...run, state: r.error ? "failed" : "applied", applied: r.applied, rolledBack: r.rolledBack, undo: r.undo, ...(r.error ? { error: r.rollbackError ? `${r.error}; 回滚也停在: ${r.rollbackError}` : r.error } : {}) };
    await saveRun(core, done);
    return { run: done };
  });
}

/** 回滚最近一次还有回滚步骤的记录 (已迁, 或写库中途实例没了); 回滚某步失败就停, 剩下的留在记录里可再点一次。 */
export async function rollbackDomainMigration(core: Core, now = Date.now()): Promise<{ run: DomainMigrationRun } | "none" | "busy"> {
  return exclusive(async () => {
    const run = (await migrationRuns(core)).find((r) => r.undo.length > 0);
    if (!run) return "none";
    const r = await runSteps(run.undo, stepWriter(core, now));
    const out: DomainMigrationRun = { ...run, state: "rolled_back", rolledBack: run.rolledBack + r.done, undo: run.undo.slice(r.done), undoneAt: now, ...(r.error ? { error: r.error } : {}) };
    if (!r.error && run.state === "rolled_back") delete out.error;
    await saveRun(core, out);
    return { run: out };
  });
}
