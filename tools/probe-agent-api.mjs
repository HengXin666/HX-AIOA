// 直连的 hx 方法: 会话, 回放翻页, 实例, 设置, 设备, git (读写), 文件, 终端
import { gitStatus, gitDiff, fsTree, fsRead, subThread, usageSummary, usageQuotas } from "./probe-agent-hx.mjs";
import { editorOpen, gitBranches, gitChanges, gitCheckout, gitCommit, gitPr, gitPrInfo, gitPull, gitPush } from "./probe-agent-git.mjs";
import { listDirs } from "./probe-agent-opts.mjs";
import { switchSession } from "./probe-agent-handoff.mjs";
import { fsFiles, fsSearch } from "./probe-agent-search.mjs";
import { queueDrop, queueHx } from "./probe-agent-queue.mjs";
import { ckptDrop, ckptHx } from "./probe-agent-ckpt.mjs";
import { worktreeBases, worktreeList, worktreeRemove } from "./probe-agent-worktree.mjs";
import { scriptsHx } from "./probe-agent-scripts.mjs";
import { prHx } from "./probe-agent-pr.mjs";
import { issueCwd, issueHx } from "./probe-agent-issue.mjs";
import { hostLoad } from "./probe-agent-load.mjs";
import { previewHx } from "./probe-agent-preview.mjs";
import { CLEANUP, IDLE_DAYS, worktreeSweep } from "./probe-agent-wtgc.mjs";
export { queueAttach } from "./probe-agent-queue.mjs";
import { INSTANCE_KINDS, WATCH_PUSH, RECENT_DIRS, PRESETS, ST, AUTH_REQUIRED } from "./probe-agent-const.mjs";

const ID_RE = /^[\w.-]{1,40}$/;
const REPUSH_RANGE = [5, 3600];

function checkInstance(p) {
  if (!p || typeof p !== "object") throw new Error("需要 Instance");
  if (!ID_RE.test(String(p.id ?? ""))) throw new Error("实例 id 只能是字母数字 . _ -, 最长 40");
  if (!INSTANCE_KINDS.includes(p.kind)) throw new Error(`kind 只能是 ${INSTANCE_KINDS.join(" / ")}`);
  if (typeof p.cmd !== "string" || !p.cmd.trim()) throw new Error("需要启动命令 cmd");
  const args = Array.isArray(p.args) ? p.args.map(String) : [];
  const inst = { id: p.id, name: String(p.name || p.id).slice(0, 60), kind: p.kind, cmd: p.cmd.trim(), args };
  if (p.env && typeof p.env === "object") inst.env = Object.fromEntries(Object.entries(p.env).map(([k, v]) => [k, String(v)]));
  for (const k of ["model", "mode"]) if (typeof p[k] === "string" && p[k]) inst[k] = p[k];
  // 能力开关: 只存关掉的 (没写 = 开)
  for (const k of ["fs", "terminal"]) if (p[k] === false) inst[k] = false;
  return inst;
}

function checkSettings(cur, p) {
  const next = { ...cur };
  if (p.watchPush !== undefined) {
    if (!WATCH_PUSH.includes(p.watchPush)) throw new Error(`watchPush 只能是 ${WATCH_PUSH.join(" / ")}`);
    next.watchPush = p.watchPush;
  }
  if (p.quietRepushSec !== undefined) {
    const n = Number(p.quietRepushSec);
    if (!Number.isFinite(n) || n < REPUSH_RANGE[0] || n > REPUSH_RANGE[1]) throw new Error(`quietRepushSec 需在 ${REPUSH_RANGE.join("..")} 秒`);
    next.quietRepushSec = n;
  }
  if (p.worktreeCleanup !== undefined) {
    if (!CLEANUP.includes(p.worktreeCleanup)) throw new Error(`worktreeCleanup 只能是 ${CLEANUP.join(" / ")}`);
    next.worktreeCleanup = p.worktreeCleanup;
  }
  if (p.worktreeIdleDays !== undefined) {
    const n = Number(p.worktreeIdleDays);
    if (!Number.isInteger(n) || n < IDLE_DAYS[0] || n > IDLE_DAYS[1]) throw new Error(`worktreeIdleDays 需在 ${IDLE_DAYS.join("..")} 天`);
    next.worktreeIdleDays = n;
  }
  return next;
}

const publicDevice = ({ id, name, pub, added, last }) => ({ id, name, pub, added, ...(last ? { last } : {}) });

async function run(ctx, conn, m, p) {
  const { store, sessions } = ctx;
  // 排队消息 (#193): queue/list, add, update, remove, move
  if (m.startsWith("queue/")) return queueHx(ctx, m, p);
  // 每轮快照: ckpt/list, ckpt/revert
  if (m.startsWith("ckpt/")) return ckptHx(ctx, m, p);
  // 跨 CLI 编排: orch/list
  if (m.startsWith("orch/")) return ctx.orch.hx(m, p);
  // PR: pr/list, view, merge, review, ready, checkout (gh)
  if (m.startsWith("pr/")) return prHx(ctx.sess(p.sid).info.cwd, m, p);
  // Issue: issue/repo, list, view, comment, state, edit, create, labels, people (gh; 会话或页面选的项目目录)
  if (m.startsWith("issue/")) return issueHx(issueCwd(p, p.sid ? ctx.sess(p.sid).info.cwd : undefined), m, p);
  // 工作流: workflow/defs, runs, run, start, answer, resume, cancel (定义在项目 .hxoa/workflows)
  if (m.startsWith("workflow/")) return ctx.workflow.hx(m, p);
  // 项目脚本: scripts/list, scripts/save (按会话所在项目)
  if (m.startsWith("scripts/")) return scriptsHx(store.home, p.sid ? ctx.sess(p.sid).info : { cwd: String(p.cwd ?? "") }, m, p);
  switch (m) {
    case "session/create":
      return ctx.createSession(p);
    case "host/load":
      return hostLoad();
    case "preview/ports":
    case "preview/open":
      return previewHx(m, p);
    case "session/switch":
      return switchSession(ctx, ctx.sess(p.sid), p);
    case "session/close":
      ctx.sess(p.sid).close();
      return {};
    case "session/delete": {
      const s = ctx.sess(p.sid);
      // 顺带删 worktree: 有没提交的改动时先报错, 会话不删 (界面让用户勾 "连同改动" 再来)
      if (p.worktree && s.info.worktree && !s.info.worktree.removed) await worktreeRemove(store.home, s.info.worktree, p.worktree);
      s.remove();
      queueDrop(s);
      ckptDrop(s).catch(() => {});
      sessions.delete(s.id);
      ctx.persistIndex();
      ctx.indexSoon();
      ctx.toAll({ t: "session", info: { ...ctx.publicInfo(s.info), state: ST.closed, deleted: true } });
      return {};
    }
    case "session/rename": {
      const s = ctx.sess(p.sid);
      const title = String(p.title ?? "").trim().slice(0, 120);
      if (!title) throw new Error("标题不能为空");
      s.set({ title, titleAuto: false });
      return ctx.publicInfo(s.info);
    }
    case "session/resume":
      return ctx.resume(ctx.sess(p.sid));
    case "log/page": {
      const s = ctx.sess(p.sid);
      const w = s.log.page(Number(p.before) || s.log.seq + 1, p.limit);
      conn.push({ t: "window", sid: s.id, ...w });
      return { from: w.from, to: w.to, more: w.more };
    }
    case "instances/list":
      return store.instances;
    case "instances/save": {
      const inst = checkInstance(p);
      const i = store.instances.findIndex((x) => x.id === inst.id);
      if (i >= 0) store.instances[i] = inst;
      else store.instances.push(inst);
      store.save("instances");
      return store.instances;
    }
    case "instances/delete":
      store.instances = store.instances.filter((x) => x.id !== p.id);
      store.save("instances");
      return store.instances;
    case "instances/presets":
      return PRESETS.map(({ needs: _n, ...p }) => p);
    case "settings/get":
      return store.settings;
    case "settings/set":
      store.settings = checkSettings(store.settings, p ?? {});
      store.save("settings");
      return store.settings;
    case "devices/list":
      return store.devices.map(publicDevice);
    case "devices/remove": {
      store.devices = store.devices.filter((d) => d.id !== p.id);
      store.save("devices");
      for (const c of ctx.conns) if (c.device === p.id) c.ws.close(4003, "设备已移除");
      return store.devices.map(publicDevice);
    }
    case "git/status": {
      const s = ctx.sess(p.sid);
      const r = await gitStatus(s.info.cwd);
      const adds = r.files.reduce((a, f) => a + f.add, 0);
      const dels = r.files.reduce((a, f) => a + f.del, 0);
      if (adds !== s.info.adds || dels !== s.info.dels) s.set({ adds, dels });
      return r;
    }
    case "git/diff":
      return gitDiff(ctx.sess(p.sid).info.cwd, p);
    case "git/branches":
      return gitBranches(ctx.sess(p.sid).info.cwd);
    case "git/checkout": {
      const s = ctx.sess(p.sid);
      const r = await gitCheckout(s.info.cwd, p);
      if (r.current && r.current !== s.info.branch) s.set({ branch: r.current });
      return r;
    }
    // worktree 模式: 新会话页的基分支, 仓库的 worktree 列表, 删掉会话的 worktree
    case "worktree/bases":
      return worktreeBases(String(p.cwd ?? ""));
    case "worktree/list":
      return worktreeList(store.home, p.sid ? ctx.sess(p.sid).info.cwd : String(p.cwd ?? ""));
    // 自动清理: dry 只看会清哪些; now 是 "现在清理" (不管设置开没开)
    case "worktree/sweep":
      return worktreeSweep(ctx, { dry: Boolean(p.dry), force: Boolean(p.now) });
    case "worktree/remove": {
      const s = ctx.sess(p.sid);
      if (!s.info.worktree) throw new Error("这个会话不在 worktree 里");
      const r = await worktreeRemove(store.home, s.info.worktree, p);
      s.set({ worktree: { ...s.info.worktree, removed: true } });
      return r;
    }
    case "git/commit":
      return gitCommit(ctx.sess(p.sid).info.cwd, p);
    case "git/push":
      return gitPush(ctx.sess(p.sid).info.cwd);
    case "git/pull":
      return gitPull(ctx.sess(p.sid).info.cwd);
    case "git/pr":
      return gitPr(ctx.sess(p.sid).info.cwd, p);
    case "git/changes":
      return gitChanges(ctx.sess(p.sid).info.cwd, p);
    case "git/prinfo":
      return gitPrInfo(ctx.sess(p.sid).info.cwd);
    case "editor/open":
      return editorOpen(ctx.sess(p.sid).info.cwd);
    case "term/open":
      return ctx.terms.open(conn, ctx.sess(p.sid).info.cwd, p);
    case "term/write":
      return ctx.terms.write(conn, p);
    case "term/resize":
      return ctx.terms.resize(conn, p);
    case "term/close":
      return ctx.terms.close(conn, p);
    case "fs/tree":
      return fsTree(ctx.sess(p.sid).info.cwd, p.path);
    case "fs/read":
      return fsRead(ctx.sess(p.sid).info.cwd, p.path);
    case "fs/files":
      return fsFiles(ctx.sess(p.sid).info.cwd);
    case "fs/search":
      return fsSearch(ctx.sess(p.sid).info.cwd, p);
    case "tool/output":
      return { content: ctx.sess(p.sid).toolOutput(p.toolCallId) };
    case "agent/authenticate":
      return ctx.authenticate(p);
    case "agent/options":
      return ctx.opts.get(ctx.instance(p.instance), p.refresh === true);
    case "dirs/list":
      return listDirs(p.path);
    case "usage/summary":
      return usageSummary(p);
    case "usage/quotas":
      return usageQuotas();
    case "agent/subthread":
      return subThread(ctx.sess(p.sid).info, p.callId);
    case "dirs/recent": {
      const dirs = [];
      for (const s of [...sessions.values()].sort((a, b) => b.info.updated - a.info.updated)) {
        if (!dirs.includes(s.info.cwd)) dirs.push(s.info.cwd);
        if (dirs.length >= RECENT_DIRS) break;
      }
      return { dirs };
    }
    default:
      throw new Error(`未知方法: ${m}`);
  }
}

export async function handleHx(ctx, conn, f) {
  try {
    const r = await run(ctx, conn, f.m, f.p ?? {});
    conn.push({ t: "hx_res", id: f.id, ok: true, r });
  } catch (e) {
    // Agent 要求先登录: 先发 auth_required 错误帧 (带 authMethods), 客户端选一个调 agent/authenticate
    if (e.code === AUTH_REQUIRED) {
      const frame = { t: "error", code: AUTH_REQUIRED, msg: e.message, methods: e.methods ?? [], id: f.id };
      if (e.instance) frame.instance = e.instance;
      if (e.sid) frame.sid = e.sid;
      conn.push(frame);
    }
    conn.push({ t: "hx_res", id: f.id, ok: false, err: e.message });
  }
}
