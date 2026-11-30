// 每轮快照 (对齐 t3code CheckpointStore + GitVcsDriver.checkpoints): 每轮开始前把会话 cwd 的工作区 (含未跟踪, 不含忽略的文件)
// 用临时 index 写成一个提交, 挂在 refs/hx-aioa/ckpt/<sid>/<seq> (seq 是这一轮用户消息的日志序号); 回退时把工作区还原成它
import { execFile, execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DIR_OUT, JSONRPC, ST } from "./probe-agent-const.mjs";

export const CKPT_NOTE = "_hx/ckpt_revert";
const REF_ROOT = "refs/hx-aioa/ckpt";
const UNDO = "undo";
const GIT = "git";
const UTF8 = "utf8";
const SEP = "--";
const HERE = ".";
const Z = "-z";
const SNAP_TIMEOUT_MS = 4_000;
const GIT_TIMEOUT_MS = 30_000;
const MAX_BUF = 32 * 1024 * 1024;
const GOAL_MAX = 60;
const LIST_MAX = 200;
const CLEAN_PASSES = 4;
// 仓库可能没配 user.name / email, 快照提交用固定身份
const IDENT = { GIT_AUTHOR_NAME: "HX-AIOA", GIT_AUTHOR_EMAIL: "probe@hx-aioa.local", GIT_COMMITTER_NAME: "HX-AIOA", GIT_COMMITTER_EMAIL: "probe@hx-aioa.local" };

const refOf = (sid, seq) => `${REF_ROOT}/${sid}/${seq}`;
const opts = (cwd, env, timeout) => ({ cwd, env: { ...process.env, ...IDENT, ...env }, timeout, maxBuffer: MAX_BUF, encoding: UTF8, stdio: ["ignore", "pipe", "pipe"] });

function gitSync(cwd, args, env = {}) {
  return execFileSync(GIT, args, opts(cwd, env, SNAP_TIMEOUT_MS));
}

function git(cwd, args, env = {}, ok = false) {
  return new Promise((resolve, reject) => {
    execFile(GIT, args, opts(cwd, env, GIT_TIMEOUT_MS), (err, out, errOut) => {
      if (err && !ok) return reject(new Error((errOut || err.message).trim()));
      resolve(out ?? "");
    });
  });
}

// cwd 在 git 工作区里时返回 git 目录, 否则 null
function gitDir(cwd) {
  try {
    const [inside, dir] = gitSync(cwd, ["rev-parse", "--is-inside-work-tree", "--absolute-git-dir"]).trim().split("\n");
    return inside === "true" && dir ? dir : null;
  } catch {
    return null;
  }
}

// 用真 index 的副本 (保留 stat 缓存, 不用重算所有文件) 加上整个 cwd, 写出 tree; 不碰用户的暂存区
function captureTree(cwd, dir) {
  const tmp = path.join(os.tmpdir(), `hx-ckpt-${randomBytes(6).toString("hex")}.idx`);
  try {
    const real = path.join(dir, "index");
    if (fs.existsSync(real)) fs.copyFileSync(real, tmp);
    const env = { GIT_INDEX_FILE: tmp };
    gitSync(cwd, ["add", "-A", SEP, HERE], env);
    const tree = gitSync(cwd, ["write-tree"], env).trim();
    let head = "";
    try {
      head = gitSync(cwd, ["rev-parse", "--verify", "-q", "HEAD"]).trim();
    } catch {
      // 还没有提交的新仓库
    }
    return { tree, head };
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

function writeSnap(cwd, dir, ref, msg) {
  const { tree, head } = captureTree(cwd, dir);
  const sha = gitSync(cwd, ["commit-tree", tree, ...(head ? ["-p", head] : []), "-m", msg]).trim();
  gitSync(cwd, ["update-ref", ref, sha]);
  return sha;
}

// 轮开始时由会话层调用 (同步, 保证 Agent 改文件前拍完); 不是 git 仓库或出错都不挡这一轮
export function ckptTurn(s, goal) {
  const cwd = s.info.cwd;
  const dir = gitDir(cwd);
  if (!dir) return;
  const seq = s.log.seq + 1;
  try {
    writeSnap(cwd, dir, refOf(s.id, seq), (goal || "").split("\n")[0].slice(0, GOAL_MAX) || `turn ${seq}`);
  } catch (e) {
    console.error(`会话 ${s.id} 第 ${seq} 条消息前快照失败: ${e.message}`);
  }
}

async function list(s) {
  const prefix = `${REF_ROOT}/${s.id}/`;
  const out = await git(s.info.cwd, ["for-each-ref", "--sort=-creatordate", `--count=${LIST_MAX}`, "--format=%(refname)%09%(objectname)%09%(creatordate:unix)%09%(subject)", prefix], {}, true);
  const items = [];
  for (const line of out.split("\n")) {
    const [ref, sha, at, goal] = line.split("\t");
    const seq = Number(ref?.slice(prefix.length));
    if (Number.isInteger(seq) && seq > 0) items.push({ seq, sha, at: Number(at) * 1000, goal: goal ?? "" });
  }
  return items.sort((a, b) => a.seq - b.seq);
}

// 当前工作区 -> 快照的改动 (即回退会做的事): status A 会恢复, D 会删掉, M 会改回
async function diffTo(cwd, dir, sha) {
  const { tree } = captureTree(cwd, dir);
  const base = ["diff", "--no-renames", "--relative", Z, tree, sha];
  const [num, names] = await Promise.all([git(cwd, [...base, "--numstat"]), git(cwd, [...base, "--name-status"])]);
  const st = new Map();
  const n = names.split("\0");
  for (let i = 0; i + 1 < n.length; i += 2) st.set(n[i + 1], n[i]);
  const files = [];
  for (const rec of num.split("\0")) {
    const m = /^(-|\d+)\t(-|\d+)\t(.+)$/s.exec(rec);
    if (!m) continue;
    files.push({ path: m[3], status: st.get(m[3]) ?? "M", add: m[1] === "-" ? 0 : Number(m[1]), del: m[2] === "-" ? 0 : Number(m[2]), bin: m[1] === "-" || undefined });
  }
  return files;
}

async function resolve(s, seq) {
  if (!Number.isInteger(seq) || seq <= 0) throw new Error("需要 seq (这一轮用户消息的序号)");
  const dir = gitDir(s.info.cwd);
  if (!dir) throw new Error("会话目录不是 git 仓库, 没有快照");
  const sha = (await git(s.info.cwd, ["rev-parse", "--verify", "-q", `${refOf(s.id, seq)}^{commit}`], {}, true)).trim();
  if (!sha) throw new Error("这一轮没有快照 (那时探针还不支持, 或目录不是 git 仓库)");
  return { dir, sha };
}

const busy = (s) => !!s.turn || s.info.state === ST.running || s.info.state === ST.waiting;

// 还原工作区 (同 t3code restoreCheckpoint): restore 快照里的文件, clean 掉快照里没有的未跟踪文件, 暂存区回到 HEAD
async function restore(cwd, sha) {
  const tracked = await git(cwd, ["ls-files", "--cached", `--with-tree=${sha}`, Z, SEP, HERE]);
  if (tracked.length) await git(cwd, ["restore", `--source=${sha}`, "--worktree", "--staged", SEP, HERE]);
  // 删掉新的 .gitignore 会露出它藏的文件, 反复 clean 到没有可删的
  for (let i = 0; i < CLEAN_PASSES; i++) {
    const out = await git(cwd, ["clean", "-fd", SEP, HERE], { LC_ALL: "C" });
    if (!/^Removing /m.test(out)) break;
  }
  await git(cwd, ["reset", "-q", SEP, HERE], {}, true);
}

async function revert(s, seq) {
  if (busy(s)) throw new Error("这一轮还在进行, 先停下再回退");
  const cwd = s.info.cwd;
  const { dir, sha } = await resolve(s, seq);
  const files = await diffTo(cwd, dir, sha);
  const goal = (await git(cwd, ["log", "-1", "--format=%s", sha], {}, true)).trim();
  if (files.length) {
    // 回退前的样子也留一份, 误操作时还能从 git 里找回
    writeSnap(cwd, dir, refOf(s.id, UNDO), `before revert to ${seq}`);
    await restore(cwd, sha);
  }
  s.record(DIR_OUT, { jsonrpc: JSONRPC, method: CKPT_NOTE, params: { seq, goal, files: files.length } });
  return { seq, files };
}

// hx ckpt/list {sid, seq?}: 快照列表; 带 seq 时附上回退会改的文件。ckpt/revert {sid, seq}: 回到那一轮之前
export async function ckptHx(ctx, m, p) {
  const s = ctx.sess(p.sid);
  const seq = p.seq === undefined ? undefined : Number(p.seq);
  if (m === "ckpt/list") {
    if (!gitDir(s.info.cwd)) return { git: false, items: [] };
    const items = await list(s);
    if (seq === undefined) return { git: true, items };
    const { dir, sha } = await resolve(s, seq);
    return { git: true, items, files: await diffTo(s.info.cwd, dir, sha) };
  }
  if (m === "ckpt/revert") return revert(s, seq);
  throw new Error(`未知方法: ${m}`);
}

// 删会话时一并删掉它的快照引用
export async function ckptDrop(s) {
  if (!gitDir(s.info.cwd)) return;
  const out = await git(s.info.cwd, ["for-each-ref", "--format=delete %(refname)", `${REF_ROOT}/${s.id}/`], {}, true);
  if (!out.trim()) return;
  await new Promise((done) => {
    const c = execFile(GIT, ["update-ref", "--stdin"], { cwd: s.info.cwd, timeout: GIT_TIMEOUT_MS }, () => done());
    c.stdin.end(out);
  });
}
