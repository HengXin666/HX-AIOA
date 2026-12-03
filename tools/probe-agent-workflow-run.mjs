// 工作流运行 (照 t3code WorkflowRuntime 的状态): 每次运行一个 JSON 文件 (store home 下 workflows/runs/<runId>.json),
// 逐步执行, 每步落盘; 探针重启后接着跑。失败的一步让运行暂停, 继续时重跑那一步; ask 步骤等回答
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { readJson, writeJson } from "./probe-agent-store.mjs";
import { KIND, render, templateEnv } from "./probe-agent-workflow-def.mjs";

export const RUN = {
  running: "running",
  waiting: "waiting",
  paused: "paused",
  completed: "completed",
  stopped: "stopped",
  skipped: "skipped",
  cancelled: "cancelled",
};
export const STEP = { running: "running", completed: "completed", failed: "failed" };
// 没结束的运行: 定时 / issue 触发时同一工作流已有这种运行就跳过
export const OPEN = new Set([RUN.running, RUN.waiting, RUN.paused]);
export const WF_DIR = "workflows";
const RUNS_DIR = "runs";
const EXT = ".json";
const DIR_MODE = 0o700;
const RUNS_KEEP = 200;
const OUT_MAX = 4000;
const TIMEOUT_DEFAULT_SEC = 600;
const SEC_MS = 1000;
const WIN = process.platform === "win32";
const TXT_CANCELLED = "已取消";

const clip = (s, n = OUT_MAX) => (s.length > n ? s.slice(-n) : s);
const inside = (root, p) => {
  const r = path.relative(root, p);
  return r === "" || (!r.startsWith("..") && !path.isAbsolute(r));
};

/** 运行的存储: 启动时把目录里的运行全读进内存; save 写单个文件 */
export function runStore(home, now) {
  const dir = path.join(home, WF_DIR, RUNS_DIR);
  fs.mkdirSync(dir, { recursive: true, mode: DIR_MODE });
  const runs = new Map();
  for (const f of fs.readdirSync(dir)) {
    if (!f.endsWith(EXT)) continue;
    const r = readJson(path.join(dir, f), null);
    if (r?.runId && Array.isArray(r.steps) && r.def) runs.set(r.runId, r);
  }
  const file = (id) => path.join(dir, `${id}${EXT}`);
  const store = {
    runs,
    newId: () => `wr${now().toString(36)}${randomBytes(3).toString("hex")}`,
    get(id) {
      const r = runs.get(String(id ?? ""));
      if (!r) throw new Error(`没有这次运行: ${id}`);
      return r;
    },
    save(r) {
      r.updatedAt = now();
      writeJson(file(r.runId), r);
    },
    add(r) {
      runs.set(r.runId, r);
      store.save(r);
      // 只留最近 RUNS_KEEP 次, 删最旧的已结束运行
      const ended = [...runs.values()].filter((x) => !OPEN.has(x.status)).sort((a, b) => a.startedAt - b.startedAt);
      for (const x of ended.slice(0, Math.max(0, runs.size - RUNS_KEEP))) {
        runs.delete(x.runId);
        fs.rmSync(file(x.runId), { force: true });
      }
    },
  };
  return store;
}

/** 页面用的完整运行 (不带定义快照, 换成步骤计划) */
export function publicRun(run) {
  const { def, ...rest } = run;
  return { ...rest, plan: def.steps.map((s) => ({ name: s.name, kind: s.kind })) };
}

/** 列表用的运行摘要 */
export function runSummary(run) {
  const { def, steps, input: _input, ...rest } = run;
  const cur = steps.at(-1);
  return { ...rest, total: def.steps.length, done: steps.filter((s) => s.status === STEP.completed).length, ...(cur ? { step: cur.name } : {}) };
}

// 结束一个命令的整组进程 (shell 带出来的子进程一起)
function killTree(child) {
  try {
    if (WIN) spawn("taskkill", ["/pid", String(child.pid), "/t", "/f"], { windowsHide: true, stdio: "ignore" });
    else process.kill(-child.pid, "SIGTERM");
  } catch {
    child.kill();
  }
}

function command(run, def, h) {
  const cwd = path.resolve(run.cwd, def.cwd ?? ".");
  if (!inside(run.cwd, cwd)) throw new Error("cwd 跑出了项目目录");
  if (!fs.existsSync(cwd)) throw new Error(`目录不存在: ${def.cwd}`);
  const sec = def.timeoutSec ?? TIMEOUT_DEFAULT_SEC;
  return new Promise((resolve, reject) => {
    const env = { ...process.env, AIOA_TOKEN: "", ...templateEnv(run) };
    const child = spawn(def.run, { cwd, env, shell: true, detached: !WIN, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    let timedOut = false;
    const add = (b) => (out = clip(out + b.toString()));
    child.stdout.on("data", add);
    child.stderr.on("data", add);
    const timer = setTimeout(() => {
      timedOut = true;
      killTree(child);
    }, sec * SEC_MS);
    h.stop = () => killTree(child);
    child.once("error", (e) => {
      clearTimeout(timer);
      reject(e);
    });
    child.once("close", (code, sig) => {
      clearTimeout(timer);
      h.stop = null;
      const text = out.trim();
      if (code === 0) return resolve(text);
      const e = new Error(timedOut ? `超时 (${sec} 秒)` : `退出码 ${code ?? sig}`);
      e.output = text;
      reject(e);
    });
  });
}

/**
 * 执行器。ctx: { store, deps, now, emit(run), closed() }
 * deps.createSession(p) -> {sid}, deps.prompt(sid, text) -> Promise<最后一条回复>, deps.cancel?(sid)
 */
export function runner(ctx) {
  const { store, deps, now } = ctx;
  const live = new Map();
  const touch = (run, patch = {}) => {
    Object.assign(run, patch);
    store.save(run);
    ctx.emit(run);
  };
  // 运行被取消 / 引擎关了: 手上这一步的结果不再落盘
  const gone = (run) => ctx.closed() || run.status !== RUN.running;

  async function agent(run, def, st, h) {
    const text = render(def.prompt, run);
    const p = { cwd: run.cwd, title: `${run.title} · ${def.name}` };
    if (def.instance) p.instance = def.instance;
    const s = await deps.createSession(p);
    st.sid = s?.sid ?? s?.id;
    if (!st.sid) throw new Error("没拿到会话 id");
    touch(run);
    h.stop = () => deps.cancel?.(st.sid);
    return String((await deps.prompt(st.sid, text)) ?? "");
  }

  function sleep(run, def, st, h) {
    if (!st.wakeAt) st.wakeAt = now() + def.sec * SEC_MS;
    st.detail = `睡到 ${new Date(st.wakeAt).toLocaleString()}`;
    touch(run);
    return new Promise((resolve) => {
      const t = setTimeout(resolve, Math.max(0, st.wakeAt - now()));
      h.stop = () => {
        clearTimeout(t);
        resolve();
      };
    }).then(() => "");
  }

  async function step(run, i, h) {
    const def = run.def.steps[i];
    let st = run.steps[i];
    // 接着睡: 重启前已开始的 sleep 不重算醒来时间
    const keepSleep = st?.status === STEP.running && def.kind === KIND.sleep && st.wakeAt;
    const restarted = st?.status === STEP.running && !keepSleep;
    if (!st) {
      st = { name: def.name, kind: def.kind, status: STEP.running, attempts: 0, detail: "", result: "" };
      run.steps.push(st);
    }
    if (!keepSleep) {
      Object.assign(st, { status: STEP.running, attempts: st.attempts + 1, detail: restarted ? "探针重启, 重跑这一步" : "", startedAt: now() });
      delete st.endedAt;
      delete st.wakeAt;
    }
    if (def.kind === KIND.ask) {
      st.detail = "等回答";
      return touch(run, { status: RUN.waiting, detail: `等回答: ${def.name}`, question: { step: def.name, title: render(def.title, run), choices: def.choices } });
    }
    touch(run, { detail: `第 ${i + 1} 步: ${def.name}` });
    try {
      const res = def.kind === KIND.command ? await command(run, def, h) : def.kind === KIND.agent ? await agent(run, def, st, h) : await sleep(run, def, st, h);
      if (gone(run)) return;
      Object.assign(st, { status: STEP.completed, result: clip(res), endedAt: now() });
      if (def.kind === KIND.sleep) st.detail = "";
      touch(run);
    } catch (e) {
      if (gone(run)) return;
      Object.assign(st, { status: STEP.failed, detail: e.message, result: clip(e.output ?? ""), endedAt: now() });
      touch(run, { status: RUN.paused, detail: `${def.name} 失败: ${e.message}` });
    } finally {
      h.stop = null;
    }
  }

  // 从第一个没完成的步骤往下跑, 直到完成 / 暂停 / 等回答 / 取消
  async function drive(run) {
    if (live.has(run.runId) || ctx.closed()) return;
    const h = { stop: null };
    live.set(run.runId, h);
    try {
      while (run.status === RUN.running && !ctx.closed()) {
        const last = run.steps.at(-1);
        const i = last && last.status !== STEP.completed ? run.steps.length - 1 : run.steps.length;
        if (i >= run.def.steps.length) {
          touch(run, { status: RUN.completed, detail: "全部完成", endedAt: now() });
          break;
        }
        await step(run, i, h);
      }
    } catch (e) {
      if (!gone(run)) touch(run, { status: RUN.paused, detail: `出错: ${e.message}` });
    } finally {
      live.delete(run.runId);
    }
  }

  return {
    drive,
    answer(run, choice) {
      const q = run.question;
      if (run.status !== RUN.waiting || !q) throw new Error("这次运行没在等回答");
      const pick = typeof choice === "number" ? q.choices[choice] : q.choices.find((c) => c === String(choice ?? ""));
      if (pick === undefined) throw new Error(`选项只能是 ${q.choices.join(" / ")}`);
      const st = run.steps.at(-1);
      Object.assign(st, { status: STEP.completed, result: pick, detail: "", endedAt: now() });
      delete run.question;
      touch(run, { status: RUN.running, detail: `已回答: ${pick}` });
      void drive(run);
    },
    resume(run) {
      if (run.status !== RUN.paused) throw new Error("只有暂停的运行能继续");
      touch(run, { status: RUN.running, detail: "继续" });
      void drive(run);
    },
    cancel(run) {
      if (!OPEN.has(run.status)) throw new Error("这次运行已经结束了");
      const st = run.steps.at(-1);
      if (st?.status === STEP.running) Object.assign(st, { status: STEP.failed, detail: TXT_CANCELLED, endedAt: now() });
      delete run.question;
      touch(run, { status: RUN.cancelled, detail: TXT_CANCELLED, endedAt: now() });
      live.get(run.runId)?.stop?.();
    },
    // 引擎关闭: 停掉手上的命令与睡眠 (不落盘, 下次启动重跑或接着睡)
    closeAll() {
      for (const h of live.values()) h.stop?.();
    },
  };
}
