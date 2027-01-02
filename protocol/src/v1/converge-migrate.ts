import { API_V1 } from "./constants";
import type { DomainMove } from "./converge";
import type { ChatPlace, Domain, NotifyMode, StarRef } from "./projects";
import { DOMAIN_TARGET_PREFIX } from "./projects";

// 域迁成项目的计划与回滚 (#2426 L7, 主人 2027-01-01 03:26 选 A): 每个域 → 同工作区新项目 (访问方式与成员同原项目), 群搬过去,
// 提醒目标 d:<域> 下放到群 (提醒没有项目一级), 星标 domain 改指项目, 最后删掉空域。这里只算计划; 写库只经 runDomainMigration 且必须显式 apply (#2541)
export const PATH_CONVERGE_MIGRATE = `${API_V1}/converge/migrate`;
export const PATH_CONVERGE_MIGRATE_ROLLBACK = `${API_V1}/converge/migrate/rollback`;
// 两端 "域迁成项目" 页的界面切点 (插件可整页盖住或加一块)
export const POINT_UI_SETTINGS_CONVERGE = "ui.settings.converge";

type Spot = { project: string; domain?: string; ord: number };

// 一步写库操作; 回滚是同样的步骤, 方向反过来
export type MigrateStep =
  | { op: "project.create"; id: string; workspace: string; name: string; from: string; source: string; icon?: string }
  | { op: "project.delete"; id: string }
  | { op: "place.move"; channel: string; from: Spot; to: Spot }
  | { op: "notify.set"; uid: string; target: string; from: NotifyMode | null; to: NotifyMode | null }
  | { op: "star.retarget"; uid: string; from: StarRef; to: StarRef }
  | { op: "domain.delete"; domain: Domain }
  | { op: "domain.restore"; domain: Domain };

export type DomainMigrationPlan = {
  steps: MigrateStep[];
  rollback: MigrateStep[];
  counts: { domains: number; projects: number; chats: number; notifies: number; stars: number };
  // 每个要迁的域一行, 给两端列出 "域 → 新项目"
  byDomain: { domain: string; name: string; project: string; workspace: string; chats: number; notifies: number; stars: number }[];
  // 跳过的域 (原项目不在, 拿不到工作区) 与原因
  skipped: { domain: string; why: string }[];
};

export type DomainMigrationIn = {
  moves: readonly DomainMove[];
  domains: readonly Domain[];
  // 域所在项目的工作区: 项目 id → 工作区 id
  workspaceOf: (project: string) => string | null;
  places: readonly ChatPlace[];
  // 每个人的提醒目标与星标
  notifies: readonly { uid: string; target: string; mode: NotifyMode }[];
  stars: readonly { uid: string; star: StarRef }[];
  // 新项目 id; 默认用切点给的占位 new:<域>, 写库端可换成真正生成的 id
  newId?: (domain: string) => string;
};

/** 迁移计划 (dry-run): 只认 mode=project 的步, 出写库步骤与倒序回滚; 不碰任何存储。 */
export function domainMigrationPlan(x: DomainMigrationIn): DomainMigrationPlan {
  const steps: MigrateStep[] = [];
  const skipped: DomainMigrationPlan["skipped"] = [];
  const byDomain: DomainMigrationPlan["byDomain"] = [];
  const counts = { domains: 0, projects: 0, chats: 0, notifies: 0, stars: 0 };
  for (const m of x.moves) {
    if (m.mode !== "project") {
      skipped.push({ domain: m.domain, why: `方式是 ${m.mode}, 本计划只迁成项目` });
      continue;
    }
    const d = x.domains.find((v) => v.id === m.domain);
    const ws = d ? x.workspaceOf(d.project) : null;
    if (!d || !ws) {
      skipped.push({ domain: m.domain, why: d ? `原项目 ${d.project} 不在, 拿不到工作区` : "域不在" });
      continue;
    }
    const id = x.newId?.(d.id) ?? m.project;
    const row = { domain: d.id, name: d.name, project: d.project, workspace: ws, chats: 0, notifies: 0, stars: 0 };
    steps.push({ op: "project.create", id, workspace: ws, name: d.name, from: d.id, source: d.project, ...(d.icon ? { icon: d.icon } : {}) });
    const inside = x.places.filter((v) => v.domain === d.id);
    inside.forEach((p, i) => steps.push({ op: "place.move", channel: p.channel, from: { project: p.project, domain: d.id, ord: p.ord }, to: { project: id, ord: i } }));
    row.chats = inside.length;
    const target = `${DOMAIN_TARGET_PREFIX}${d.id}`;
    // 提醒没有项目一级 (群 > 域 > 全局): 域的设置下放到搬走的每个群 (群自己设过的不盖), 再删掉 d:<域>
    for (const n of x.notifies.filter((v) => v.target === target)) {
      for (const p of inside) {
        if (x.notifies.some((v) => v.uid === n.uid && v.target === p.channel)) continue;
        steps.push({ op: "notify.set", uid: n.uid, target: p.channel, from: null, to: n.mode });
      }
      steps.push({ op: "notify.set", uid: n.uid, target, from: n.mode, to: null });
      row.notifies++;
    }
    for (const s of x.stars.filter((v) => v.star.k === "domain" && v.star.id === d.id)) {
      steps.push({ op: "star.retarget", uid: s.uid, from: s.star, to: { k: "project", id } });
      row.stars++;
    }
    steps.push({ op: "domain.delete", domain: d });
    byDomain.push(row);
    counts.domains++;
    counts.projects++;
    counts.chats += row.chats;
    counts.notifies += row.notifies;
    counts.stars += row.stars;
  }
  return { steps, rollback: rollbackOf(steps), counts, byDomain, skipped };
}

/** 回滚: 倒序, 每步反向; 建项目的反向是删项目 (群已先搬回), 删域的反向是按原样建回 (群搬回前先建)。 */
export function rollbackOf(steps: readonly MigrateStep[]): MigrateStep[] {
  return [...steps].reverse().map((s): MigrateStep => {
    switch (s.op) {
      case "project.create":
        return { op: "project.delete", id: s.id };
      case "project.delete":
        return s;
      case "domain.delete":
        return { op: "domain.restore", domain: s.domain };
      case "domain.restore":
        return { op: "domain.delete", domain: s.domain };
      case "place.move":
      case "notify.set":
      case "star.retarget":
        return { ...s, from: s.to, to: s.from } as MigrateStep;
    }
  });
}

/** 计划的一句话, 给主人看数量再点头。 */
export const domainMigrationLine = (p: DomainMigrationPlan): string =>
  `域 ${p.counts.domains} 个 → 新项目 ${p.counts.projects} 个, 搬群 ${p.counts.chats} 个, 提醒目标 ${p.counts.notifies} 个, 星标 ${p.counts.stars} 个; 写库 ${p.steps.length} 步, 回滚 ${p.rollback.length} 步, 跳过 ${p.skipped.length} 个域`;

export type MigrationResult = { applied: number; rolledBack: number; error?: string; rollbackError?: string; undo: MigrateStep[] };
type Write = (s: MigrateStep) => Promise<void> | void;

/** 按顺序执行, 某步失败就停; 返回做完几步与没做完的 (回滚用它执行, 失败不再反向)。 */
export async function runSteps(steps: readonly MigrateStep[], write: Write): Promise<{ done: number; error?: string }> {
  let done = 0;
  try {
    for (const s of steps) {
      await write(s);
      done++;
    }
    return { done };
  } catch (e) {
    return { done, error: e instanceof Error ? e.message : String(e) };
  }
}

/** 执行入口: 默认 dry-run 只回计划; apply 必须显式为 true 才逐步交给 write, 某步失败就按已做的步骤回滚; undo 是仍要回滚的步骤 (成功时是整份回滚)。 */
export async function runDomainMigration(plan: Pick<DomainMigrationPlan, "steps">, opt: { apply?: boolean; write?: Write } = {}): Promise<MigrationResult> {
  if (opt.apply !== true) return { applied: 0, rolledBack: 0, undo: [] };
  if (!opt.write) throw new Error("apply 需要写库函数");
  const run = await runSteps(plan.steps, opt.write);
  const done = plan.steps.slice(0, run.done);
  if (!run.error) return { applied: run.done, rolledBack: 0, undo: rollbackOf(done) };
  const back = rollbackOf(done);
  const rb = await runSteps(back, opt.write);
  return { applied: run.done, rolledBack: rb.done, error: run.error, undo: back.slice(rb.done), ...(rb.error ? { rollbackError: rb.error } : {}) };
}

/** 切点 migrate.domain.apply 的 core: 执行前最后一关, 原样放行计划的步骤; 插件可删步 (某些域先留着) 或回 deny 拦下。 */
export function migrateApplyCore(x: { uid: string; steps: MigrateStep[] }): { steps: MigrateStep[]; deny?: string } {
  return { steps: x.steps };
}

/** 命令行参数: 只有出现 --apply 才写库, 默认 dry-run。 */
export const migrateApplyFlag = (argv: readonly string[]): boolean => argv.includes("--apply");

// 执行记录 (存服务端, 最近几次): applying 写库中 (实例中途回收时据此回滚), applied 已迁, failed 中途失败 (已自动回滚), rolled_back 已手动回滚
export const MIGRATE_RUN_STATES = ["applying", "applied", "failed", "rolled_back"] as const;
export type MigrateRunState = (typeof MIGRATE_RUN_STATES)[number];
export const MIGRATE_RUNS_MAX = 5;
export type DomainMigrationRun = {
  id: string;
  at: number;
  by: string;
  state: MigrateRunState;
  counts: DomainMigrationPlan["counts"];
  total: number;
  applied: number;
  rolledBack: number;
  error?: string;
  // 还能执行的回滚步骤; 空 = 没什么可回滚
  undo: MigrateStep[];
  undoneAt?: number;
};
// 两端看到的记录: 回滚步骤只给数量
export type DomainMigrationRunView = Omit<DomainMigrationRun, "undo"> & { undoSteps: number };
export type DomainMigrationView = { plan: DomainMigrationPlan; line: string; runs: DomainMigrationRunView[] };
// POST /converge/migrate: 必须 apply: true, steps 等于刚看到的计划步数 (计划变了就拒, 先刷新再点)
export type DomainMigrationApply = { apply: true; steps: number };

export const migrationRunView = ({ undo, ...r }: DomainMigrationRun): DomainMigrationRunView => ({ ...r, undoSteps: undo.length });

export function parseMigrationApply(raw: unknown): DomainMigrationApply | string {
  const b = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
  if (b.apply !== true) return "要写库必须带 apply: true";
  if (!Number.isInteger(b.steps) || (b.steps as number) < 1) return "steps 必须是刚看到的计划步数";
  return { apply: true, steps: b.steps as number };
}

/** 记录的一句话, 两端与脚本同一份。 */
export function migrationRunLine(r: Pick<DomainMigrationRun, "state" | "total" | "applied" | "rolledBack" | "error">): string {
  switch (r.state) {
    case "applying":
      return `写库中, 共 ${r.total} 步`;
    case "applied":
      return `已迁: 写库 ${r.applied}/${r.total} 步`;
    case "failed":
      return `第 ${r.applied + 1} 步失败 (${r.error ?? "未知原因"}), 已自动回滚 ${r.rolledBack} 步`;
    case "rolled_back":
      return `已回滚 ${r.rolledBack} 步${r.error ? ` (回滚停在: ${r.error})` : ""}`;
  }
}
