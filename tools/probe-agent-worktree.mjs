// worktree 模式 (照 t3code envMode local / worktree): 新会话可以在新的 git worktree 里跑, 改动不碰主工作区
// worktree 都建在 <Agent 数据目录 home>/worktrees/<仓库名>-<短哈希>/<分支名>, 只删这里面的 (别人的 worktree 不动); 从不 --force 删有改动的, 除非界面明说
import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { branchName, git, gitBranches } from "./probe-agent-git.mjs";

const ROOT_DIR = "worktrees";
const BRANCH_PREFIX = "aioa/";
const SLUG_RE = /[^\w.-]+/g;
const HASH_LEN = 6;
const RAND_BYTES = 3;
const FETCH_MS = 60_000;
const TXT_NOT_REPO = "这个目录不在 git 仓库里, 不能开 worktree";

export const worktreeRoot = (home) => path.join(home, ROOT_DIR);
const ours = (home, p) => {
  const rel = path.relative(worktreeRoot(home), path.resolve(p));
  return !!rel && !rel.startsWith("..") && !path.isAbsolute(rel);
};

async function topOf(cwd) {
  try {
    return (await git(cwd, ["rev-parse", "--show-toplevel"])).out;
  } catch {
    throw new Error(TXT_NOT_REPO);
  }
}

/** 新会话页的基分支选择: 仓库根, 当前分支, 本地与远端分支 */
export async function worktreeBases(cwd) {
  const repo = await topOf(cwd);
  const { current, branches } = await gitBranches(repo);
  return { repo, current, branches };
}

/** 建 worktree: 从 base (默认当前分支) 拉新分支 branch (默认 aioa/<随机>); 会话 cwd 在仓库子目录时, 返回 worktree 里对应的子目录 */
export async function worktreeCreate(home, cwd, p = {}) {
  const repo = await topOf(cwd);
  const branch = await branchName(repo, p.branch || `${BRANCH_PREFIX}${randomBytes(RAND_BYTES).toString("hex")}`);
  const { current } = await gitBranches(repo);
  const base = String(p.base || current || "HEAD");
  if (base.startsWith("-")) throw new Error(`基分支不对: ${base}`);
  // 基分支是远端分支时先 fetch, 拿到最新的
  if (p.fetch && /\//.test(base)) await git(repo, ["fetch", base.split("/")[0]], FETCH_MS).catch(() => {});
  const tag = createHash("sha256").update(repo).digest("hex").slice(0, HASH_LEN);
  const dir = path.join(worktreeRoot(home), `${path.basename(repo)}-${tag}`, branch.replace(SLUG_RE, "-"));
  if (fs.existsSync(dir)) throw new Error(`worktree 目录已存在: ${dir}`);
  fs.mkdirSync(path.dirname(dir), { recursive: true });
  await git(repo, ["worktree", "add", "-b", branch, dir, base]);
  const sub = path.relative(repo, path.resolve(cwd));
  const at = sub && !sub.startsWith("..") ? path.join(dir, sub) : dir;
  return { cwd: fs.existsSync(at) ? at : dir, worktree: { path: dir, branch, base, repo } };
}

/** 删 worktree: 只删我们建的; 有没提交的改动时要 force; deleteBranch 再删掉它的分支 (没合并的用 -D 也要 force) */
export async function worktreeRemove(home, wt, p = {}) {
  if (!wt?.path || !ours(home, wt.path)) throw new Error("只能删掉 AIOA 建的 worktree");
  if (fs.existsSync(wt.path)) {
    if (!p.force) {
      const dirty = (await git(wt.path, ["status", "--porcelain"]).catch(() => ({ out: "" }))).out;
      if (dirty) throw Object.assign(new Error("worktree 里还有没提交的改动"), { code: "dirty" });
    }
    await git(wt.repo, ["worktree", "remove", ...(p.force ? ["--force"] : []), wt.path]);
  }
  await git(wt.repo, ["worktree", "prune"]).catch(() => {});
  if (p.deleteBranch && wt.branch) await git(wt.repo, ["branch", p.force ? "-D" : "-d", wt.branch]).catch(() => {});
  return { removed: true };
}

/** 仓库的全部 worktree (git worktree list), ours 标出 AIOA 建的 */
export async function worktreeList(home, cwd) {
  const repo = await topOf(cwd);
  const out = (await git(repo, ["worktree", "list", "--porcelain"])).out;
  const list = [];
  for (const block of out.split("\n\n")) {
    const kv = Object.fromEntries(block.split("\n").map((l) => [l.split(" ")[0], l.slice(l.indexOf(" ") + 1)]));
    if (!kv.worktree) continue;
    list.push({ path: kv.worktree, branch: kv.branch?.replace(/^refs\/heads\//, ""), ours: ours(home, kv.worktree), ...(kv.detached !== undefined ? { detached: true } : {}) });
  }
  return { repo, list };
}
