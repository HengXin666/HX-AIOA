// 项目脚本 (照 t3code ProjectScriptsControl): 每个项目 (主仓库根, 不是 git 仓库时就是目录) 一组 "名字 + 命令",
// 顶栏运行按钮在终端抽屉里起; setup 标记的在 worktree 会话建好后自动跑一次。存在 <Agent 数据目录>/projects.json, 不写进仓库
import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { readJson, writeJson } from "./probe-agent-store.mjs";

const FILE = "projects.json";
const MAX = { scripts: 30, name: 40, cmd: 2000, pkg: 40 };
const ID_RE = /^[\w-]{1,32}$/;
const ICONS = ["play", "test", "build", "lint", "debug", "setup"];
const GIT_MS = 5000;
// 按锁文件认包管理器, 生成 "xx run 脚本名"
const PMS = [
  ["bun.lockb", "bun"],
  ["bun.lock", "bun"],
  ["pnpm-lock.yaml", "pnpm"],
  ["yarn.lock", "yarn"],
];

function top(cwd) {
  return new Promise((resolve) => execFile("git", ["rev-parse", "--show-toplevel"], { cwd, timeout: GIT_MS, encoding: "utf8" }, (err, out) => resolve(err ? cwd : out.trim() || cwd)));
}

/** 项目键: worktree 会话用主仓库, 其余用 git 根 (不在仓库里就用目录本身) */
export async function projectOf(info) {
  return info.worktree?.repo || (await top(info.cwd));
}

function pkgScripts(cwd) {
  const pkg = readJson(path.join(cwd, "package.json"), null);
  if (!pkg?.scripts || typeof pkg.scripts !== "object") return [];
  const pm = PMS.find(([f]) => fs.existsSync(path.join(cwd, f)))?.[1] ?? "npm";
  return Object.keys(pkg.scripts)
    .slice(0, MAX.pkg)
    .map((name) => ({ name, cmd: `${pm} run ${name}` }));
}

function check(list) {
  if (!Array.isArray(list)) throw new Error("scripts 要是数组");
  if (list.length > MAX.scripts) throw new Error(`最多 ${MAX.scripts} 个脚本`);
  const seen = new Set();
  return list.map((s) => {
    const id = String(s?.id ?? "");
    if (!ID_RE.test(id) || seen.has(id)) throw new Error(`脚本 id 不对: ${id}`);
    seen.add(id);
    const name = String(s.name ?? "").trim();
    const cmd = String(s.cmd ?? "").trim();
    if (!name || name.length > MAX.name) throw new Error(`脚本名要 1 到 ${MAX.name} 字`);
    if (!cmd || cmd.length > MAX.cmd) throw new Error(`"${name}" 的命令要 1 到 ${MAX.cmd} 字`);
    const out = { id, name, cmd, icon: ICONS.includes(s.icon) ? s.icon : ICONS[0] };
    if (s.setup === true) out.setup = true;
    if (typeof s.key === "string" && s.key) out.key = s.key.slice(0, 40);
    return out;
  });
}

/** hx scripts/list 与 scripts/save */
export async function scriptsHx(home, info, m, p) {
  const file = path.join(home, FILE);
  const all = readJson(file, {});
  const project = await projectOf(info);
  if (m === "scripts/save") {
    all[project] = { ...all[project], scripts: check(p.scripts) };
    writeJson(file, all);
  } else if (m !== "scripts/list") throw new Error(`未知方法: ${m}`);
  return { project, scripts: all[project]?.scripts ?? [], pkg: pkgScripts(info.cwd) };
}
