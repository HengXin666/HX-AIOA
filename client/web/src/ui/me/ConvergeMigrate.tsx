import { Button } from "@hx/ui/ui/button";
import { PATH_CONVERGE_MIGRATE, PATH_CONVERGE_MIGRATE_ROLLBACK, POINT_UI_SETTINGS_CONVERGE, migrationRunLine, type DomainMigrationRunView, type DomainMigrationView, type MigrateRunState } from "@hx-aioa/protocol";
import { useEffect, useState } from "react";
import { api } from "../../core/auth";
import { useProjects } from "../../core/projects";
import { KitConfirm, KitError, KitLoading, KitRow, KitRowGroup, KitStepList, KitSteps, type KitStep, type KitTone } from "../kit";
import { kitToast } from "../kit/feedback";
import { errText, Group } from "./parts";

const STATE: Record<MigrateRunState, { text: string; tone: KitTone }> = {
  applying: { text: "写库中", tone: "warning" },
  applied: { text: "已迁", tone: "success" },
  failed: { text: "失败已回滚", tone: "danger" },
  rolled_back: { text: "已回滚", tone: "muted" },
};
const STEP_LABELS = { done: "完成", current: "进行中", todo: "未开始", error: "出错" } as const;
const when = (ms: number) => new Date(ms).toLocaleString("zh-CN", { hour12: false });

/** 三步: 看计划 → 执行写库 → 可回滚; 按最近一条记录与正在跑的动作给状态。 */
function flowOf(run: DomainMigrationRunView | undefined, running: boolean, steps: number): KitStep[] {
  const wrote = run && run.state !== "rolled_back";
  return [
    { id: "plan", title: "看计划", status: "done", note: steps ? `现在要写 ${steps} 步` : "没有要迁的域" },
    { id: "apply", title: "执行写库", status: running ? "current" : run?.state === "failed" ? "error" : wrote ? "done" : "todo", note: run ? migrationRunLine(run) : "点 执行迁移 才写库" },
    { id: "undo", title: "回滚", status: run?.state === "rolled_back" ? "done" : run?.undoSteps ? "current" : "todo", note: run?.undoSteps ? `可回滚 ${run.undoSteps} 步` : "没有可回滚的" },
  ];
}

/**
 * 域迁成项目 (#2541, 只给部署主人; 对照安卓 我 → 维护 → 域迁成项目): 先看 dry-run 计划 (每个域 → 同工作区新项目, 搬几个群, 下放几个提醒),
 * 点执行才写库, 看结果, 不满意一键回滚。写库前服务端过切点 migrate.domain.apply; 本页切点 ui.settings.converge (data-point)
 */
export default function ConvergeMigrate() {
  const [v, setV] = useState<DomainMigrationView | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [undoing, setUndoing] = useState(false);
  const names = new Map(useProjects().view.projects.map((p) => [p.id, p.name]));
  const load = () => {
    setErr(null);
    void api<DomainMigrationView>(PATH_CONVERGE_MIGRATE).then(setV, (e) => setErr(errText(e)));
  };
  useEffect(load, []);
  if (err) return <KitError title="迁移计划没取到" reason={err} onRetry={load} />;
  if (!v) return <div data-point={POINT_UI_SETTINGS_CONVERGE}><KitLoading rows={5} /></div>;
  const { plan, runs } = v;
  const last = runs[0];
  const undoable = runs.find((r) => r.undoSteps > 0);
  const apply = async () => {
    setRunning(true);
    try {
      const r = await api<{ run: DomainMigrationRunView }>(PATH_CONVERGE_MIGRATE, { method: "POST", body: JSON.stringify({ apply: true, steps: plan.steps.length }) });
      (r.run.state === "applied" ? kitToast.success : kitToast.error)(migrationRunLine(r.run));
    } finally {
      setRunning(false);
      load();
    }
  };
  const rollback = async () => {
    const r = await api<{ run: DomainMigrationRunView }>(PATH_CONVERGE_MIGRATE_ROLLBACK, { method: "POST" });
    kitToast.success(migrationRunLine(r.run));
    load();
  };
  return (
    <div className="flex flex-col gap-4" data-point={POINT_UI_SETTINGS_CONVERGE}>
      <Group title="进度">
        <KitStepList items={flowOf(last, running, plan.steps.length)} labels={STEP_LABELS} />
        {last && <KitSteps i={last.applied} n={last.total} label={migrationRunLine(last)} tone={STATE[last.state].tone} live={running} />}
      </Group>
      <Group title="计划">
        <p className="text-xs text-muted-foreground">{v.line}。每个域建成同工作区的新项目 (访问方式与成员同原项目), 群搬过去, 域的提醒下放到每个群 (群自己设过的不动), 星标改指新项目, 最后删掉空域。</p>
        <KitRowGroup empty="没有要迁的域">
          {plan.byDomain.map((d) => (
            <KitRow key={d.domain} size="sm" title={`${d.name} → 新项目 "${d.name}"`} sub={`原项目 ${names.get(d.project) ?? d.project} · 群 ${d.chats} 个 · 提醒 ${d.notifies} · 星标 ${d.stars}`} lines={1} />
          ))}
          {plan.skipped.map((s) => (
            <KitRow key={s.domain} size="sm" title={s.domain} sub={s.why} lines={1} dim badges={[{ text: "跳过", tone: "muted" }]} />
          ))}
        </KitRowGroup>
        <div className="flex justify-end gap-2">
          <KitConfirm
            trigger={<Button disabled={!plan.steps.length || running}>执行迁移</Button>}
            title={`迁移 ${plan.counts.domains} 个域?`}
            description={`写库 ${plan.steps.length} 步: 建 ${plan.counts.projects} 个项目, 搬 ${plan.counts.chats} 个群。中途失败会自动回滚, 迁完也可以在这里回滚。`}
            action="迁移"
            onConfirm={apply}
          />
        </div>
      </Group>
      <Group title="执行记录">
        <KitRowGroup empty="还没执行过">
          {runs.map((r) => (
            <KitRow key={r.id} size="sm" title={migrationRunLine(r)} sub={`${when(r.at)} · 域 ${r.counts.domains} 个 · 群 ${r.counts.chats} 个${r.undoneAt ? ` · ${when(r.undoneAt)} 回滚` : ""}`} lines={1} badges={[{ text: STATE[r.state].text, tone: STATE[r.state].tone }]} />
          ))}
        </KitRowGroup>
        {undoable && (
          <div className="flex justify-end">
            <Button variant="outline" onClick={() => setUndoing(true)}>
              回滚
            </Button>
          </div>
        )}
      </Group>
      <KitConfirm
        open={undoing}
        onOpenChange={setUndoing}
        title="回滚 最近一次迁移?"
        description={`按记录倒着写 ${undoable?.undoSteps ?? 0} 步: 群搬回原域, 提醒与星标恢复, 删掉迁出来的项目; 迁完后在新项目里改的设置会丢。`}
        action="回滚"
        danger
        onConfirm={rollback}
      />
    </div>
  );
}
