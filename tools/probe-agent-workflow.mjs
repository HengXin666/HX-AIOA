// 工作流 (#221 第二部分, 照 t3code workflows): 定义在项目仓库 .hxoa/workflows/*.json, 运行落在探针 store home
// 触发: 手动, 定时 (分钟粒度的计时器), 新 issue / PR (每 5 分钟问一次 gh, 每个工作流记着看到的最大号)
// 用法: startWorkflowEngine(deps) 启动 (接着跑重启前没完的运行), workflowHx(deps, m, p) 处理 hx 方法 workflow/* (编辑定义在 probe-agent-workflow-edit.mjs)
//   deps: { home, createSession(p) -> {sid}, prompt(sid, text) -> Promise<最后一条回复>, cancel?(sid),
//           onRun?(run), now?() -> 毫秒, gh?(cwd, args) -> Promise<JSON>, cwds?() -> 项目目录列表, tickMs? }
import fs from "node:fs";
import path from "node:path";
import { ghRun } from "./probe-agent-git.mjs";
import { issueCwd } from "./probe-agent-issue.mjs";
import { readJson, writeJson } from "./probe-agent-store.mjs";
import { TRIGGER, defView, everyMs, readDefs } from "./probe-agent-workflow-def.mjs";
import { editHx } from "./probe-agent-workflow-edit.mjs";
import { OPEN, RUN, WF_DIR, publicRun, runStore, runSummary, runner } from "./probe-agent-workflow-run.mjs";

export { RUN, STEP } from "./probe-agent-workflow-run.mjs";

const MIN_MS = 60_000;
const POLL_MS = 5 * MIN_MS;
// 定时的 at 错过了 (探针没开): 一小时内补跑一次, 再晚就算了
const CATCHUP_MS = 60 * MIN_MS;
const GH_LIMIT = "20";
const GH_FIELDS = "number,title,body,url,labels";
const BODY_MAX = 20_000;
const INPUT_KEYS = 20;
const INPUT_MAX = 20_000;
const LIST_MAX = 200;
const PROJECTS_MAX = 50;
const STATE_FILE = "state.json";
const SEP = "\n";

const engines = new WeakMap();

const isDir = (d) => fs.statSync(d, { throwIfNoEntry: false })?.isDirectory() === true;

function checkInput(v) {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== "object" || Array.isArray(v)) throw new Error("input 要是对象");
  const e = Object.entries(v);
  if (e.length > INPUT_KEYS) throw new Error(`input 最多 ${INPUT_KEYS} 项`);
  return Object.fromEntries(e.map(([k, x]) => {
    const s = String(x ?? "");
    if (s.length > INPUT_MAX) throw new Error(`input.${k} 太长`);
    return [k, s];
  }));
}

// 本地时间 hh:mm 那一刻 (t 所在的那天)
function atToday(t, at) {
  const [h, m] = at.split(":").map(Number);
  const d = new Date(t);
  d.setHours(h, m, 0, 0);
  return d.getTime();
}

const weekday = (t) => new Date(t).getDay() || 7;

function makeEngine(deps) {
  const now = deps.now ?? Date.now;
  const gh = deps.gh ?? (async (cwd, args) => JSON.parse((await ghRun(cwd, args)).out || "[]"));
  const statePath = path.join(deps.home, WF_DIR, STATE_FILE);
  const store = runStore(deps.home, now);
  const state = { projects: [], marks: {}, ...readJson(statePath, {}) };
  const saveState = () => writeJson(statePath, state);
  let closed = false;
  let ticking = false;
  let lastPoll = -Infinity;
  const emit = (run) => {
    try {
      deps.onRun?.(publicRun(run));
    } catch {
      // 推送失败不影响运行
    }
  };
  const rn = runner({ store, deps, now, emit, closed: () => closed });

  function remember(cwd) {
    if (state.projects.includes(cwd)) return;
    state.projects = [cwd, ...state.projects].slice(0, PROJECTS_MAX);
    saveState();
  }

  const openRun = (cwd, name) => [...store.runs.values()].find((r) => r.cwd === cwd && r.workflow === name && OPEN.has(r.status));

  function start(cwd, def, { trigger, subject, input } = {}) {
    const base = def.title || def.name;
    const run = {
      runId: store.newId(),
      workflow: def.name,
      cwd,
      title: subject ? `${base} · #${subject.number}` : base,
      status: RUN.running,
      detail: "开始",
      trigger: trigger ?? TRIGGER.manual,
      startedAt: now(),
      updatedAt: now(),
      endedAt: null,
      ...(subject ? { subject } : {}),
      ...(input ? { input } : {}),
      def,
      steps: [],
    };
    // 自动触发时上一次还没结束: 记一条跳过, 不并发跑同一个工作流
    if (trigger && trigger !== TRIGGER.manual && !subject && openRun(cwd, def.name)) {
      Object.assign(run, { status: RUN.skipped, detail: "上一次运行还没结束, 这次跳过", endedAt: now() });
    }
    store.add(run);
    emit(run);
    if (run.status === RUN.running) void rn.drive(run);
    return run;
  }

  // 定时触发: marks[key] = { seen: 第一次看到这个触发器的时刻, fired: 上次触发的时刻 }
  function schedule(cwd, def, tr, key, t) {
    const mark = state.marks[key];
    if (!mark) {
      state.marks[key] = { seen: t };
      return true;
    }
    if (tr.every) {
      const ms = everyMs(tr.every);
      const base = mark.fired ?? mark.seen;
      if (t - base < ms) return false;
      mark.fired = t - ((t - base) % ms);
    } else {
      const at = atToday(t, tr.at);
      if (t < at || t - at > CATCHUP_MS || mark.seen >= at || (mark.fired ?? 0) >= at) return false;
      if (tr.weekdays && !tr.weekdays.includes(weekday(t))) return false;
      mark.fired = t;
    }
    start(cwd, def, { trigger: TRIGGER.schedule });
    return true;
  }

  // 新 issue / PR: marks[key] = { last: 看到过的最大号 }; 第一次只记基线, 不触发
  async function poll(cwd, def, tr, key) {
    const what = tr.kind === TRIGGER.issues ? "issue" : "pr";
    const args = [what, "list", "--state", "open", "--limit", GH_LIMIT, "--json", GH_FIELDS];
    for (const l of tr.labels ?? []) args.push("--label", l);
    const list = ((await gh(cwd, args)) ?? []).filter((x) => Number.isInteger(x?.number));
    const max = list.reduce((m, x) => Math.max(m, x.number), 0);
    const mark = state.marks[key];
    if (!mark) {
      state.marks[key] = { last: max };
      return true;
    }
    const fresh = list.filter((x) => x.number > (mark.last ?? 0)).sort((a, b) => a.number - b.number);
    if (!fresh.length) return false;
    mark.last = Math.max(mark.last ?? 0, max);
    for (const x of fresh) {
      const subject = { kind: what, number: x.number, title: String(x.title ?? ""), body: String(x.body ?? "").slice(0, BODY_MAX), url: String(x.url ?? ""), labels: (x.labels ?? []).map((l) => l.name ?? String(l)) };
      start(cwd, def, { trigger: tr.kind, subject });
    }
    return true;
  }

  function projects() {
    const extra = (() => {
      try {
        return deps.cwds?.() ?? [];
      } catch {
        return [];
      }
    })();
    return [...new Set([...state.projects, ...extra])].filter((d) => typeof d === "string" && path.isAbsolute(d) && isDir(d));
  }

  async function tick(t = now()) {
    if (ticking || closed) return;
    ticking = true;
    let dirty = false;
    const pollDue = t - lastPoll >= POLL_MS;
    if (pollDue) lastPoll = t;
    try {
      for (const cwd of projects()) {
        for (const def of readDefs(cwd).defs) {
          for (const [i, tr] of def.triggers.entries()) {
            const key = [cwd, def.name, i, tr.kind].join(SEP);
            if (tr.kind === TRIGGER.schedule) dirty = schedule(cwd, def, tr, key, t) || dirty;
            else if (pollDue && (tr.kind === TRIGGER.issues || tr.kind === TRIGGER.pulls)) {
              dirty = (await poll(cwd, def, tr, key).catch(() => false)) || dirty;
            }
          }
        }
      }
    } finally {
      ticking = false;
      if (dirty) saveState();
    }
  }

  // 探针启动: 重启前在跑的接着跑; 等回答的继续等; 项目目录没了的标 stopped
  function resumeAll() {
    for (const run of store.runs.values()) {
      if (!OPEN.has(run.status)) continue;
      if (!isDir(run.cwd)) {
        Object.assign(run, { status: RUN.stopped, detail: "项目目录不在了", endedAt: now() });
        store.save(run);
        emit(run);
      } else if (run.status === RUN.running) void rn.drive(run);
    }
  }

  async function hx(m, p) {
    switch (m) {
      case "workflow/defs": {
        const cwd = issueCwd(p);
        remember(cwd);
        const r = readDefs(cwd);
        return { defs: r.defs.map(defView), problems: r.problems };
      }
      case "workflow/runs": {
        const cwd = typeof p.cwd === "string" && p.cwd ? p.cwd : "";
        const list = [...store.runs.values()]
          .filter((r) => (!cwd || r.cwd === cwd) && (!p.status || r.status === p.status) && (!p.workflow || r.workflow === p.workflow))
          .sort((a, b) => b.startedAt - a.startedAt)
          .slice(0, LIST_MAX);
        return { runs: list.map(runSummary) };
      }
      case "workflow/run":
        return publicRun(store.get(p.runId));
      case "workflow/start": {
        const cwd = issueCwd(p);
        remember(cwd);
        const name = String(p.name ?? "");
        const r = readDefs(cwd);
        const def = r.defs.find((d) => d.name === name);
        if (!def) {
          const why = r.problems.find((x) => x.file.endsWith(`/${name}.json`));
          throw new Error(why ? `定义有问题: ${why.file}${why.line ? `:${why.line}` : ""} ${why.message}` : `没有这个工作流: ${name}`);
        }
        return publicRun(start(cwd, def, { trigger: TRIGGER.manual, input: checkInput(p.input) }));
      }
      case "workflow/answer": {
        const run = store.get(p.runId);
        rn.answer(run, p.choice);
        return publicRun(run);
      }
      case "workflow/resume": {
        const run = store.get(p.runId);
        rn.resume(run);
        return publicRun(run);
      }
      case "workflow/cancel": {
        const run = store.get(p.runId);
        rn.cancel(run);
        return publicRun(run);
      }
      default: {
        const cwd = issueCwd(p);
        const r = editHx(cwd, m, p);
        if (r === undefined) throw new Error(`未知方法: ${m}`);
        remember(cwd);
        return r;
      }
    }
  }

  return {
    hx,
    tick,
    resumeAll,
    close() {
      closed = true;
      rn.closeAll();
    },
  };
}

function engineOf(deps) {
  let e = engines.get(deps);
  if (!e) {
    e = makeEngine(deps);
    engines.set(deps, e);
  }
  return e;
}

/** hx 方法 workflow/defs, runs, run, start, answer, resume, cancel; 编辑定义 source, check, save, delete */
export function workflowHx(deps, m, p = {}) {
  return engineOf(deps).hx(m, p ?? {});
}

/** 启动引擎: 接着跑没完的运行, 每分钟查一次触发器; 返回 { stop(), tick(t?) } (tick 给测试用假时钟) */
export function startWorkflowEngine(deps) {
  const e = engineOf(deps);
  e.resumeAll();
  const timer = setInterval(() => void e.tick().catch(() => {}), deps.tickMs ?? MIN_MS);
  timer.unref?.();
  return {
    tick: (t) => e.tick(t),
    stop() {
      clearInterval(timer);
      e.close();
      engines.delete(deps);
    },
  };
}
