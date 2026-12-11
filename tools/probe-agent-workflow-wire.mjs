// 工作流接进直连探针 (#221): 用真会话跑 agent 步骤, 运行变化推给所有已配对的网页
// wireWorkflow(ctx) -> { hx(m, p), stop() }; ctx 是 probe-agent.mjs 的 ctx (需已有 ctx.orch)
import { startWorkflowEngine, workflowHx } from "./probe-agent-workflow.mjs";

const TXT_EXITED = "Agent 进程退出了";
const TXT_NO_INSTANCE = "还没配置 Agent 实例, 工作流的 agent 步骤没法跑";
const CWDS_MAX = 50;

export function wireWorkflow(ctx) {
  // sid -> { resolve, reject }: 每个工作流会话这一轮在等的结果
  const waits = new Map();
  const orch = ctx.orch;
  const turnEnd = orch.turnEnd.bind(orch);
  const exited = orch.exited?.bind(orch);

  orch.turnEnd = (s, turn, err) => {
    turnEnd(s, turn, err);
    const w = waits.get(s.id);
    if (!w || s.turn) return;
    waits.delete(s.id);
    if (err) w.reject(err instanceof Error ? err : new Error(String(err)));
    else w.resolve(String(turn?.last ?? "").trim());
  };
  orch.exited = (s, err) => {
    exited?.(s, err);
    const w = waits.get(s.id);
    if (!w) return;
    waits.delete(s.id);
    w.reject(new Error(typeof err === "string" && err ? `${TXT_EXITED}: ${err}` : TXT_EXITED));
  };

  const deps = {
    home: ctx.store.home,
    async createSession(p) {
      const inst = p.instance ?? ctx.store.instances[0]?.id;
      if (!inst) throw new Error(TXT_NO_INSTANCE);
      const info = await ctx.createSession({ instance: inst, cwd: p.cwd, title: p.title });
      return { sid: info.id };
    },
    async prompt(sid, text) {
      const s = ctx.sess(sid);
      if (!s.live()) await ctx.resume(s);
      return new Promise((resolve, reject) => {
        waits.set(sid, { resolve, reject });
        try {
          s.send([{ type: "text", text }]);
        } catch (e) {
          waits.delete(sid);
          reject(e);
        }
      });
    },
    cancel(sid) {
      const s = ctx.sessions.get(sid);
      if (s?.turn) s.startCancel();
    },
    onRun(run) {
      ctx.toAll({ t: "workflow", run });
    },
    // 定时 / issue 触发看的项目: 现有会话用过的目录
    cwds() {
      const set = new Set();
      for (const s of ctx.sessions.values()) if (s.info.cwd && !s.info.worktree) set.add(s.info.cwd);
      return [...set].slice(0, CWDS_MAX);
    },
  };

  const engine = startWorkflowEngine(deps);
  return {
    hx: (m, p) => workflowHx(deps, m, p ?? {}),
    stop() {
      engine.stop();
      for (const w of waits.values()) w.reject(new Error("探针退出"));
      waits.clear();
    },
  };
}
