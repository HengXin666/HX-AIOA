// hx 方法里的 git 写操作与编辑器 (照 t3code GitActionsControl): 分支, 切换, 提交, 推送, 拉取, 建 PR; 都限定在会话 cwd, 从不 --force
import { execFile, spawn } from "node:child_process";

const UTF8 = "utf8";
const GIT = "git";
const GH = "gh";
const LOCAL_MS = 15_000;
const NET_MS = 120_000;
const OUT_MAX = 4 * 1024 * 1024;
const MSG_MAX = 10_000;
const TAB = "\t";
const ORIGIN = "origin";
export const TXT_NO_REMOTE = "没有远端, 先 git remote add 一个";

function run(cmd, args, cwd, timeout = LOCAL_MS) {
  return new Promise((resolve, reject) => {
    // 不让 git / gh 弹出交互 (密码, 编辑器): 要输入的直接失败, 原因回给界面
    const env = { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_EDITOR: "true", GH_PROMPT_DISABLED: "1", AIOA_TOKEN: "" };
    execFile(cmd, args, { cwd, timeout, maxBuffer: OUT_MAX, encoding: UTF8, env }, (err, out, errOut) => {
      if (err) {
        const why = err.code === "ENOENT" ? `主机上没有 ${cmd}` : (errOut || out || err.message).trim();
        return reject(new Error(why.slice(0, 2000)));
      }
      resolve({ out: out.trim(), err: errOut.trim() });
    });
  });
}

const git = (cwd, args, timeout) => run(GIT, args, cwd, timeout);

// 分支名: 交给 git check-ref-format 判断, 另外不许以 - 开头 (免得被当成参数)
async function branchName(cwd, name) {
  const n = String(name ?? "").trim();
  if (!n || n.startsWith("-")) throw new Error("分支名不对");
  await git(cwd, ["check-ref-format", "--branch", n]).catch(() => {
    throw new Error(`分支名不对: ${n}`);
  });
  return n;
}

/** 本地与远端分支; current 是当前分支 */
export async function gitBranches(cwd) {
  const fmt = ["%(refname)", "%(refname:short)", "%(HEAD)", "%(upstream:short)", "%(committerdate:unix)"].join(TAB);
  const { out } = await git(cwd, ["branch", "-a", "--no-color", `--format=${fmt}`]);
  const branches = [];
  let current;
  for (const line of out.split("\n")) {
    const [ref, name, head, upstream, at] = line.split(TAB);
    if (!name || ref.endsWith("/HEAD")) continue;
    if (head === "*") current = name;
    branches.push({ name, current: head === "*", remote: ref.startsWith("refs/remotes/"), ...(upstream ? { upstream } : {}), at: Number(at) || 0 });
  }
  return { current, branches };
}

/** 切分支; create 时从当前 HEAD 新建。远端分支 (origin/x) 切成同名本地跟踪分支 */
export async function gitCheckout(cwd, p) {
  const name = await branchName(cwd, p.branch);
  if (p.create) await git(cwd, ["switch", "-c", name]);
  else if (p.remote) await git(cwd, ["switch", "--track", name]);
  else await git(cwd, ["switch", name]);
  return gitBranches(cwd);
}

/** 提交: all 时先 git add -A (t3code 的提交也是全部暂存); 没有改动报错 */
export async function gitCommit(cwd, p) {
  const message = String(p.message ?? "").trim();
  if (!message) throw new Error("提交说明不能为空");
  if (message.length > MSG_MAX) throw new Error("提交说明太长");
  if (p.all !== false) await git(cwd, ["add", "-A"]);
  const staged = await git(cwd, ["diff", "--cached", "--quiet"]).then(() => false, () => true);
  if (!staged) throw new Error("没有要提交的改动");
  await git(cwd, ["commit", "-q", "-m", message]);
  const { out } = await git(cwd, ["log", "-1", "--format=%H%x09%s"]);
  const [sha, subject] = out.split(TAB);
  return { sha, subject };
}

/** 推送当前分支; 没有上游时推到 origin 并设上游。从不 --force */
export async function gitPush(cwd) {
  const branch = (await git(cwd, ["rev-parse", "--abbrev-ref", "HEAD"])).out;
  if (!branch || branch === "HEAD") throw new Error("不在任何分支上 (detached HEAD), 先切到分支");
  const upstream = await git(cwd, ["rev-parse", "--abbrev-ref", "@{u}"]).then((r) => r.out, () => "");
  if (!upstream && !(await git(cwd, ["remote"])).out) throw new Error(TXT_NO_REMOTE);
  const r = upstream ? await git(cwd, ["push"], NET_MS) : await git(cwd, ["push", "-u", ORIGIN, branch], NET_MS);
  return { branch, upstream: upstream || `${ORIGIN}/${branch}`, log: r.err.slice(-2000) };
}

/** 拉取 (只快进, 不自动合并或变基) */
export async function gitPull(cwd) {
  const r = await git(cwd, ["pull", "--ff-only"], NET_MS);
  return { log: (r.out || r.err).slice(-2000) };
}

/** 建 PR (gh): 已有就直接返回它的地址; 没推过的先推 */
export async function gitPr(cwd, p) {
  const open = await run(GH, ["pr", "view", "--json", "url,state"], cwd, NET_MS).then((r) => JSON.parse(r.out), () => null);
  if (open?.url && open.state === "OPEN") return { url: open.url, existing: true };
  await gitPush(cwd);
  const title = String(p.title ?? "").trim();
  const args = ["pr", "create", ...(title ? ["--title", title, "--body", String(p.body ?? "")] : ["--fill"])];
  if (p.base) args.push("--base", await branchName(cwd, p.base));
  const { out } = await run(GH, args, cwd, NET_MS);
  const url = out.split("\n").find((l) => /^https?:\/\//.test(l)) ?? out;
  return { url, existing: false };
}

/** 在主机上用编辑器打开会话目录 (AIOA_EDITOR, 缺省 code); 不等它退出 */
export function editorOpen(cwd) {
  const cmd = process.env.AIOA_EDITOR || "code";
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, [cwd], { cwd, detached: true, stdio: "ignore", env: { ...process.env, AIOA_TOKEN: "" } });
    child.once("error", (e) => reject(new Error(e.code === "ENOENT" ? `主机上没有 ${cmd} (可设 AIOA_EDITOR)` : e.message)));
    child.once("spawn", () => {
      child.unref();
      resolve({ editor: cmd });
    });
  });
}
