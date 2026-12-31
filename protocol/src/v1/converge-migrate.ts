import type { DomainMove } from "./converge";
import type { ChatPlace, Domain, NotifyMode, StarRef } from "./projects";
import { DOMAIN_TARGET_PREFIX } from "./projects";

// 域迁成项目的计划与回滚 (#2426 L7, 主人 2027-01-01 03:26 选 A): 每个域 → 同工作区新项目, 群搬过去,
// ChatPlace.domain / 提醒目标 d:<域> (下放到群, 提醒没有项目一级) / 星标 domain 三处改成项目。这里只算计划, 不写库; 写库只经 runDomainMigration 且必须显式 apply。

// 一步写库操作; 回滚是同样的步骤, 方向反过来
export type MigrateStep =
  | { op: "project.create"; id: string; workspace: string; name: string; from: string }
  | { op: "project.delete"; id: string }
  | { op: "place.move"; channel: string; from: { project: string; domain?: string }; to: { project: string; domain?: string } }
  | { op: "notify.set"; uid: string; target: string; from: NotifyMode | null; to: NotifyMode | null }
  | { op: "star.retarget"; uid: string; from: StarRef; to: StarRef };

export type DomainMigrationPlan = {
  steps: MigrateStep[];
  rollback: MigrateStep[];
  counts: { domains: number; projects: number; chats: number; notifies: number; stars: number };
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
    counts.domains++;
    counts.projects++;
    steps.push({ op: "project.create", id, workspace: ws, name: d.name, from: d.id });
    for (const p of x.places.filter((v) => v.domain === d.id)) {
      steps.push({ op: "place.move", channel: p.channel, from: { project: p.project, domain: d.id }, to: { project: id } });
      counts.chats++;
    }
    const target = `${DOMAIN_TARGET_PREFIX}${d.id}`;
    // 提醒没有项目一级 (群 > 域 > 全局): 域的设置下放到搬走的每个群 (群自己设过的不盖), 再删掉 d:<域>
    const chats = x.places.filter((v) => v.domain === d.id).map((v) => v.channel);
    for (const n of x.notifies.filter((v) => v.target === target)) {
      for (const ch of chats) {
        if (x.notifies.some((v) => v.uid === n.uid && v.target === ch)) continue;
        steps.push({ op: "notify.set", uid: n.uid, target: ch, from: null, to: n.mode });
      }
      steps.push({ op: "notify.set", uid: n.uid, target, from: n.mode, to: null });
      counts.notifies++;
    }
    for (const s of x.stars.filter((v) => v.star.k === "domain" && v.star.id === d.id)) {
      steps.push({ op: "star.retarget", uid: s.uid, from: s.star, to: { k: "project", id } });
      counts.stars++;
    }
  }
  return { steps, rollback: rollbackOf(steps), counts, skipped };
}

/** 回滚: 倒序, 每步反向; 建项目的反向是删项目 (群已先搬回)。 */
export function rollbackOf(steps: readonly MigrateStep[]): MigrateStep[] {
  return [...steps].reverse().map((s): MigrateStep => {
    switch (s.op) {
      case "project.create":
        return { op: "project.delete", id: s.id };
      case "project.delete":
        return s;
      case "place.move":
        return { ...s, from: s.to, to: s.from };
      case "notify.set":
        return { ...s, from: s.to, to: s.from };
      case "star.retarget":
        return { ...s, from: s.to, to: s.from };
    }
  });
}

/** 计划的一句话, 给主人看数量再点头。 */
export const domainMigrationLine = (p: DomainMigrationPlan): string =>
  `域 ${p.counts.domains} 个 → 新项目 ${p.counts.projects} 个, 搬群 ${p.counts.chats} 个, 提醒目标 ${p.counts.notifies} 个, 星标 ${p.counts.stars} 个; 写库 ${p.steps.length} 步, 回滚 ${p.rollback.length} 步, 跳过 ${p.skipped.length} 个域`;

/** 执行入口: 默认 dry-run 只回计划; apply 必须显式为 true 才逐步交给 write, 某步失败就按已做的步骤回滚。 */
export async function runDomainMigration(plan: DomainMigrationPlan, opt: { apply?: boolean; write?: (s: MigrateStep) => Promise<void> | void } = {}): Promise<{ applied: number; rolledBack: number; error?: string }> {
  if (opt.apply !== true) return { applied: 0, rolledBack: 0 };
  if (!opt.write) throw new Error("apply 需要写库函数");
  const done: MigrateStep[] = [];
  try {
    for (const s of plan.steps) {
      await opt.write(s);
      done.push(s);
    }
    return { applied: done.length, rolledBack: 0 };
  } catch (e) {
    const back = rollbackOf(done);
    for (const s of back) await opt.write(s);
    return { applied: done.length, rolledBack: back.length, error: e instanceof Error ? e.message : String(e) };
  }
}

/** 命令行参数: 只有出现 --apply 才写库, 默认 dry-run。 */
export const migrateApplyFlag = (argv: readonly string[]): boolean => argv.includes("--apply");
