// hxaioa ctx space (#2263): 作用域文件 (跟着 项目 / 域 / 群 / 工作区 走的 skill, 记忆, 文档, 规章) 同步落盘与写回, 接口见 protocol/src/v1/scoped-files.ts
// 落盘在 <目录>/<群>/ (默认 .hx-aioa/files, 相对当前目录): 范围令牌接着几个群, 各群合成树不同, 分开放不互相盖; 同目录 .hx-aioa-space.json 记树指纹与每个文件的 (层, 版本, 指纹)
// 只拉 (层, 版本, 指纹) 变了的文件; 树里没了的本地删掉; skills/<名>/ 链 (不行就拷) 到 .claude/skills/<名>/, 只动自己管的, 别人的目录不碰
import { cpSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, readlinkSync, rmSync, rmdirSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { ApiError, call as httpCall } from "./http.mjs";
import { PATH_CHAT_SPACE, PATH_CHAT_SPACE_RAW, PATH_CTX_SPACE, PATH_CTX_SPACE_RAW } from "./paths.gen.mjs";

// 同协议 FILES_LOCAL_DIR
export const FILES_LOCAL_DIR = ".hx-aioa/files";
export const SKILLS_LINK_DIR = ".claude/skills";
const MANIFEST = ".hx-aioa-space.json";
// 拷贝 (不能建链接时) 的 skill 目录里放这个文件, 认出是自己管的
const MANAGED_MARK = ".hx-aioa-managed";
const KIND_DIRS = ["skills", "memory", "wiki", "context"];
const CONTEXT_PATH = "context/SKILL.md";
const PATH_MAX = 200;
const LEVEL_TEXT = { project: "项目", domain: "域", room: "群", workspace: "工作区" };
const HINT = "用法: hxaioa ctx space <群> [--dir 目录] | space ls <群> | space put <群> <路径> [--level room] --reason 理由 < 文件 | space rm <群> <路径> [--level room] --reason 理由";
const out = (s) => process.stdout.write(`${s.endsWith("\n") ? s : `${s}\n`}`);

/** 同协议 normFilePath: 首段是种类目录, 段里不许 .. 与空段; 不合法返回 null, 防止写出同步目录。 */
export function normPath(p) {
  const s = String(p ?? "").trim().replace(/\\/g, "/").replace(/^\/+/, "");
  if (!s || s.length > PATH_MAX) return null;
  const segs = s.split("/");
  if (segs.some((x) => !x || x === "." || x === ".." || !/^[\p{L}\p{N}._-]+$/u.test(x))) return null;
  if (!KIND_DIRS.includes(segs[0]) || (segs[0] === "skills" && segs.length < 3) || (segs[0] === "context" && s !== CONTEXT_PATH)) return null;
  return s;
}

/** 触发包里的作用域文件戳: 文本包首部 "files=<指纹>" 一行, json 包是 files 字段; 没有返回 null。 */
export function filesStampOf(pk) {
  if (typeof pk !== "string") return pk && typeof pk.files?.sha === "string" ? { sha: pk.files.sha } : null;
  const m = /^files=([0-9a-f]{8})\b/m.exec(pk);
  return m ? { sha: m[1] } : null;
}

const roomSeg = (room) => (/^[\p{L}\p{N} ._-]+$/u.test(room) && !/^\.+$/.test(room) ? room : encodeURIComponent(room));
const query = (o) => new URLSearchParams(Object.fromEntries(Object.entries(o).filter(([, x]) => x !== undefined && x !== ""))).toString();
const sameOf = (t, have) => !!(t.same || (have && t.sha === have));

/** 外接令牌的门: ?room= 带 have, 一样时服务端只回 same。 */
export const ctxSpaceRoute = (call, cfg, room) => ({
  tree: async (have) => {
    const t = await call(cfg, "GET", `${PATH_CTX_SPACE}?${query({ room, have })}`);
    return { ...t, same: sameOf(t, have) };
  },
  raw: async (level, path) => (await call(cfg, "GET", `${PATH_CTX_SPACE_RAW}?${query({ room, level, path })}`, undefined, { raw: true })).text(),
  put: (b) => call(cfg, "PUT", `${PATH_CTX_SPACE}?${query({ room })}`, { room, ...b }),
  rm: (q) => call(cfg, "DELETE", `${PATH_CTX_SPACE}?${query({ room, ...q })}`),
});

/** 群密钥的门 (hxaioa next): 账号版路由, 指纹一样本地判沿用。 */
export const chatSpaceRoute = (call, cfg, room) => {
  const c = encodeURIComponent(room);
  return {
    tree: async (have) => {
      const t = await call(cfg, "GET", `${PATH_CHAT_SPACE.replace("{channel}", c)}${have ? `?${query({ have })}` : ""}`);
      return { ...t, same: sameOf(t, have) };
    },
    raw: async (level, path) => (await call(cfg, "GET", `${PATH_CHAT_SPACE_RAW.replace("{channel}", c)}?${query({ level, path })}`, undefined, { raw: true })).text(),
  };
};

function readJson(file) {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

/** 删空目录, 一直删到 stop 为止。 */
function prune(dir, stop) {
  for (let d = dir; d.startsWith(stop + sep) && existsSync(d) && !readdirSync(d).length; d = dirname(d)) rmdirSync(d);
}

const isLink = (p) => {
  try {
    return lstatSync(p).isSymbolicLink();
  } catch {
    return false;
  }
};

/** 是不是自己管的: 链接指向同步根下, 或拷贝目录里有标记。 */
function managed(target, root) {
  if (isLink(target)) return resolve(dirname(target), readlinkSync(target)).startsWith(root + sep);
  return existsSync(join(target, MANAGED_MARK));
}

/** skills/<名>/ 链到 .claude/skills/<名>/; 不能建链接 (如 Windows 没权限) 就拷一份带标记; 别人的同名目录不动, 记进 skipped。 */
function linkSkills(cwd, root, rdir, names, prev, changedSkills) {
  const base = resolve(cwd, SKILLS_LINK_DIR);
  const res = { linked: [], copied: [], skipped: [], removed: [] };
  for (const name of names) {
    const target = join(base, name);
    const src = join(rdir, "skills", name);
    const exists = existsSync(target) || isLink(target);
    if (exists && !managed(target, root)) {
      res.skipped.push(name);
      continue;
    }
    if (exists && isLink(target) && resolve(dirname(target), readlinkSync(target)) === src) continue;
    if (exists && !isLink(target) && !changedSkills.has(name)) continue;
    rmSync(target, { recursive: true, force: true });
    mkdirSync(base, { recursive: true });
    try {
      symlinkSync(relative(base, src), target, "dir");
      res.linked.push(name);
    } catch {
      cpSync(src, target, { recursive: true });
      writeFileSync(join(target, MANAGED_MARK), `${src}\n`);
      res.copied.push(name);
    }
  }
  for (const name of prev.filter((n) => !names.includes(n))) {
    const target = join(base, name);
    if ((existsSync(target) || isLink(target)) && managed(target, root)) {
      rmSync(target, { recursive: true, force: true });
      res.removed.push(name);
    }
  }
  return res;
}

/**
 * 同步一次: stamp (触发包带的戳) 与本地清单同一指纹时不发请求; 否则带 have 取树, 只拉变了的文件。
 * 返回 { mode: same|full|delta, sha, count, changed, removed, rdir, links }。
 */
export async function syncSpace(route, room, { dir = FILES_LOCAL_DIR, cwd = process.cwd(), stamp = null } = {}) {
  const root = resolve(cwd, dir);
  const rdir = join(root, roomSeg(room));
  const manFile = join(rdir, MANIFEST);
  const man = readJson(manFile);
  const base = { rdir, changed: [], removed: [], links: { linked: [], copied: [], skipped: [], removed: [] } };
  const known = man?.files ?? {};
  // 戳是空串 (没有任何文件) 且本地没同步过: 不发请求
  if (stamp && ((man && man.sha === stamp.sha) || (!man && stamp.sha === ""))) return { ...base, mode: "same", sha: stamp.sha, count: Object.keys(known).length };
  const tree = await route.tree(man?.sha);
  if (tree.same && man) return { ...base, mode: "same", sha: man.sha, count: Object.keys(known).length };
  const files = (tree.files ?? []).filter((f) => normPath(f.path) === f.path);
  const next = {};
  for (const f of files) {
    const p = join(rdir, f.path);
    const was = known[f.path];
    next[f.path] = { level: f.level, rev: f.rev, sha: f.sha };
    if (was && was.level === f.level && was.rev === f.rev && was.sha === f.sha && existsSync(p)) continue;
    const text = await route.raw(f.level, f.path);
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, text);
    base.changed.push(f.path);
  }
  for (const path of Object.keys(known).filter((x) => !next[x] && normPath(x) === x)) {
    rmSync(join(rdir, path), { force: true });
    prune(dirname(join(rdir, path)), rdir);
    base.removed.push(path);
  }
  const skills = [...new Set(files.filter((f) => f.path.startsWith("skills/")).map((f) => f.path.split("/")[1]))];
  const touched = new Set([...base.changed, ...base.removed].filter((x) => x.startsWith("skills/")).map((x) => x.split("/")[1]));
  base.links = linkSkills(cwd, root, rdir, skills, man?.skills ?? [], touched);
  mkdirSync(rdir, { recursive: true });
  writeFileSync(manFile, `${JSON.stringify({ room, sha: tree.sha ?? "", files: next, skills: skills.filter((n) => !base.links.skipped.includes(n)) }, null, 2)}\n`);
  return { ...base, mode: man ? "delta" : "full", sha: tree.sha ?? "", count: files.length };
}

/** 给 Agent 读的一行摘要; cwd 用来把目录写成相对路径。 */
export function spaceLine(r, cwd = process.cwd()) {
  const where = relative(cwd, r.rdir) || ".";
  if (!r.count && !r.removed.length) return `作用域文件: 本群还没有 (同步目录 ${where})`;
  if (r.mode === "same") return `作用域文件: 沿用, ${r.count} 个在 ${where}`;
  const n = r.changed.length + r.removed.length;
  const parts = [`作用域文件: 已同步 ${n} 个变更到 ${where} (共 ${r.count} 个)`];
  if (r.changed.length) parts.push(`新/改 ${r.changed.join(", ")}`);
  if (r.removed.length) parts.push(`删 ${r.removed.join(", ")}`);
  const l = r.links;
  if (l.linked.length || l.copied.length) parts.push(`skills 已链到 ${SKILLS_LINK_DIR} (${[...l.linked, ...l.copied].join(", ")})`);
  if (l.skipped.length) parts.push(`${SKILLS_LINK_DIR} 下已有别人的 ${l.skipped.join(", ")}, 没动`);
  return parts.join("; ");
}

/** 收活时前置的一行 (ctx listen 与 next 共用); 本群没有作用域文件或旧服务端没有这个接口 (404) 返回空串, 别的错给一行不挡收活。 */
export async function spacePrefix(route, room, stamp, opts = {}) {
  try {
    const r = await syncSpace(route, room, { ...opts, stamp });
    return r.count || r.removed.length ? spaceLine(r, opts.cwd) : "";
  } catch (e) {
    if (e.status === 404) return "";
    return `作用域文件没同步上 (${e.message}), 动手前手动跑 hxaioa ctx space ${room}`;
  }
}

function lsText(t) {
  const rows = (t.files ?? []).map((f) => `${f.path}  ${LEVEL_TEXT[f.level] ?? f.level} v${f.rev}  ${f.size ?? 0}B${f.shadowed?.length ? `  盖住 ${f.shadowed.map((l) => LEVEL_TEXT[l] ?? l).join(",")}` : ""}${f.editable ? "  可改" : ""}`);
  const layers = (t.layers ?? []).map((l) => `${LEVEL_TEXT[l.level] ?? l.level} ${l.count}`).join(", ");
  return [`${t.room} 作用域文件 (${t.sha || "空"})${layers ? `: ${layers}` : ""}`, ...(rows.length ? rows : ["(还没有文件)"])].join("\n");
}

function target(args, v) {
  const [room, raw] = args;
  if (!room || !raw) throw new ApiError(0, `缺少 群 或 路径\n${HINT}`);
  const path = normPath(raw);
  if (!path) throw new ApiError(0, `路径不合法: ${raw} (首段要是 skills/<名>/, memory/, wiki/ 或 context/SKILL.md)\n${HINT}`);
  if (!v.reason) throw new ApiError(0, `写回要写 --reason\n${HINT}`);
  return { room, path, level: v.level || "room" };
}

export async function space(call, cfg, v, args) {
  const json = (x) => out(JSON.stringify(x, null, 2));
  const [first, ...rest] = args;
  if (first === "ls") {
    if (!rest[0]) throw new ApiError(0, `缺少 群\n${HINT}`);
    const t = await ctxSpaceRoute(call, cfg, rest[0]).tree();
    return v.json ? json(t) : out(lsText(t));
  }
  if (first === "put") {
    const { room, path, level } = target(rest, v);
    const r = await ctxSpaceRoute(call, cfg, room).put({ level, path, text: readFileSync(0, "utf8"), reason: v.reason });
    if (v.json) return json(r);
    return out(r.changed ? `已写 ${room} ${LEVEL_TEXT[level] ?? level}层 ${path} 第 ${r.entry?.rev ?? "?"} 版, 树 ${r.sha}; 下次同步拉回本地` : `${room} ${path} 没有变化, 没写新版`);
  }
  if (first === "rm") {
    const { room, path, level } = target(rest, v);
    const r = await ctxSpaceRoute(call, cfg, room).rm({ level, path, reason: v.reason });
    return v.json ? json(r) : out(r.changed === false ? `${room} ${LEVEL_TEXT[level] ?? level}层没有 ${path}` : `已删 ${room} ${LEVEL_TEXT[level] ?? level}层 ${path}, 树 ${r.sha ?? "?"}`);
  }
  if (!first) throw new ApiError(0, `缺少 群\n${HINT}`);
  const r = await syncSpace(ctxSpaceRoute(call, cfg, first), first, { dir: v.dir || FILES_LOCAL_DIR });
  return v.json ? json(r) : out(spaceLine(r));
}

export const SPACE_SUB = { space: (cfg, v, args) => space(httpCall, cfg, v, args) };

export const SPACE_USAGE = `  hxaioa ctx space <群> [--dir 目录]  同步作用域文件 (跟着 项目 / 域 / 群 / 工作区 的 skills/ memory/ wiki/ context/) 到 <目录>/<群>/ (默认 ${FILES_LOCAL_DIR}), 只拉变了的, 树里没了的删掉; skills/<名>/ 链到 ${SKILLS_LINK_DIR}/<名>/ (不能链就拷, 不动别人的目录); 没变打印 "沿用"
  hxaioa ctx space ls <群>            列合成树: 路径, 生效层与版本, 盖住了哪些远层, 能不能改
  hxaioa ctx space put <群> <路径> --reason 理由 [--level room] < 文件   写回一个文件 (memory/ 记忆, wiki/ 文档与交接); 没变不写新版; 不放密钥
  hxaioa ctx space rm <群> <路径> --reason 理由 [--level room]   删一层里的一个文件`;
