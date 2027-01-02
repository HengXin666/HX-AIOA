import assert from "node:assert/strict";
import { test } from "node:test";
import { domainMigrationLine, domainMigrationPlan, migrateApplyFlag, migrateDomainCore, rollbackOf, runDomainMigration, type ChatPlace, type Domain, type MigrateStep } from "@hx-aioa/protocol";

// #2426 L7 主人选 A: 域迁成同工作区新项目; 只出计划与回滚, 写库必须显式 --apply
const domains = [{ id: "d1", project: "p1", name: "前端", ord: 0 }, { id: "d2", project: "gone", name: "孤儿", ord: 1 }] as Domain[];
const places: ChatPlace[] = [
  { channel: "c1", project: "p1", domain: "d1", ord: 0 },
  { channel: "c2", project: "p1", domain: "d1", ord: 1 },
  { channel: "c3", project: "p1", ord: 2 },
];
const plan = () =>
  domainMigrationPlan({
    moves: migrateDomainCore({ mode: "project", domains, places }).moves,
    domains,
    places,
    workspaceOf: (p) => (p === "p1" ? "w1" : null),
    notifies: [{ uid: "u", target: "d:d1", mode: "mute" }, { uid: "u", target: "c2", mode: "all" }],
    stars: [{ uid: "u", star: { k: "domain", id: "d1" } }, { uid: "u", star: { k: "chat", id: "c3" } }],
  });

test("计划: 域建成同工作区项目, 群搬过去, 域提醒下放到群 (群自己设过的不盖), 星标改指项目; 原项目不在的域跳过", () => {
  const p = plan();
  assert.deepEqual(p.counts, { domains: 1, projects: 1, chats: 2, notifies: 1, stars: 1 });
  assert.deepEqual(p.steps[0], { op: "project.create", id: "new:d1", workspace: "w1", name: "前端", from: "d1", source: "p1" });
  assert.deepEqual(p.steps.filter((s) => s.op === "place.move").map((s) => s.op === "place.move" && s.to), [{ project: "new:d1", ord: 0 }, { project: "new:d1", ord: 1 }]);
  const notes = p.steps.filter((s) => s.op === "notify.set");
  assert.deepEqual(notes, [
    { op: "notify.set", uid: "u", target: "c1", from: null, to: "mute" },
    { op: "notify.set", uid: "u", target: "d:d1", from: "mute", to: null },
  ]);
  assert.ok(p.steps.some((s) => s.op === "star.retarget" && s.to.k === "project" && s.to.id === "new:d1"));
  assert.deepEqual(p.skipped, [{ domain: "d2", why: "原项目 gone 不在, 拿不到工作区" }]);
  assert.match(domainMigrationLine(p), /域 1 个 → 新项目 1 个, 搬群 2 个/);
});

test("回滚: 倒序反向, 最后一步删掉新项目; 回滚的回滚回到原计划", () => {
  const p = plan();
  assert.equal(p.rollback.length, p.steps.length);
  assert.deepEqual(p.rollback.at(-1), { op: "project.delete", id: "new:d1" });
  // #2541: 最后一步删空域, 回滚第一步按原样建回 (群搬回前域要在)
  assert.deepEqual([p.steps.at(-1)?.op, p.rollback[0]?.op], ["domain.delete", "domain.restore"]);
  const mv = p.rollback.find((s) => s.op === "place.move");
  assert.ok(mv && mv.op === "place.move" && mv.to.domain === "d1" && mv.to.project === "p1");
  assert.deepEqual(rollbackOf(p.rollback).filter((s) => s.op !== "project.delete"), p.steps.filter((s) => s.op !== "project.create"));
});

test("迁成标签的步不进本计划", () => {
  const p = domainMigrationPlan({ moves: migrateDomainCore({ mode: "tag", domains, places }).moves, domains, places, workspaceOf: () => "w1", notifies: [], stars: [] });
  assert.equal(p.steps.length, 0);
  assert.equal(p.skipped.length, 2);
});

test("执行: 默认 dry-run 不调写库; 只有显式 apply 才写, 中途失败按已做的回滚", async () => {
  const p = plan();
  const wrote: MigrateStep[] = [];
  assert.deepEqual(await runDomainMigration(p, { write: (s) => void wrote.push(s) }), { applied: 0, rolledBack: 0, undo: [] });
  assert.equal(wrote.length, 0);
  assert.equal(migrateApplyFlag(["plan"]), false);
  assert.equal(migrateApplyFlag(["plan", "--apply"]), true);
  const ok = await runDomainMigration(p, { apply: true, write: (s) => void wrote.push(s) });
  assert.equal(ok.applied, p.steps.length);
  wrote.length = 0;
  let n = 0;
  const bad = await runDomainMigration(p, { apply: true, write: (s) => { if (n++ === 2) throw new Error("写挂了"); wrote.push(s); } });
  assert.deepEqual([bad.applied, bad.rolledBack, bad.error], [2, 2, "写挂了"]);
  assert.deepEqual(wrote.slice(2), rollbackOf(wrote.slice(0, 2)));
});
