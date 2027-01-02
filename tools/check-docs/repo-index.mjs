// check-docs 的仓库索引: 文件与目录集合, 服务端与协议里出现过的 HTTP 路径
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";

const SKIP_DIRS = new Set(["node_modules", ".git", "dist", "build", ".gradle", ".wt", ".wrangler", "__pycache__", ".idea", ".kotlin"]);
// 路径里出现这些源码后缀的文件才参与收集 HTTP 路径
const ROUTE_SRC = /\.(ts|mts|mjs|js|kt)$/;
// 路由可能写在这些目录; 服务端插件 (plugins/*/server) 也挂路由
const ROUTE_ROOTS = ["server/src", "protocol/src", "plugins"];

function walk(root, dir, out) {
  for (const e of readdirSync(join(root, dir), { withFileTypes: true })) {
    if (SKIP_DIRS.has(e.name)) continue;
    const rel = dir ? `${dir}/${e.name}` : e.name;
    if (e.isDirectory()) {
      out.dirs.add(rel);
      walk(root, rel, out);
    } else out.files.add(rel);
  }
}

// 把 "${NAME}" 按常量表展开, 展不开的表达式当通配段; 最多展 8 层防环
function expand(s, consts, depth = 0) {
  if (depth > 8) return [s.replace(/\$\{[^}]*\}/g, "{*}")];
  const m = s.match(/\$\{\s*([A-Za-z_$][\w$]*)\s*\}/);
  if (!m) return [s.replace(/\$\{[^}]*\}/g, "{*}")];
  const vals = consts.get(m[1]);
  if (!vals) return expand(s.replace(m[0], "{*}"), consts, depth + 1);
  return [...vals].slice(0, 4).flatMap((v) => expand(s.replace(m[0], v), consts, depth + 1));
}

// 统一成可比较的形式: 去查询串, 参数段 (:id, {id}, <id>, *) 都记成 {*}
export function normPath(p) {
  // [?a=1][&b=2] 这类可选查询串从第一个 [? 起去掉
  let s = p.replace(/<[^>]*>/g, "{*}").replace(/\[[?&].*$/, "").split(/[?#]/)[0].replace(/\[[^\]]*\]/g, "").replace(/\/+$/, "");
  s = s.replace(/\/(:[\w-]+|\{[^}/]*\}|<[^>/]*>|\*|\[[^\]/]*\])(?=\/|$)/g, "/{*}");
  return s || "/";
}

function collectRoutes(root, files, appPaths, subRoutes) {
  const consts = new Map();
  const literals = [];
  for (const f of files) {
    if (!ROUTE_ROOTS.some((r) => f.startsWith(r + "/")) || !ROUTE_SRC.test(f) || f.includes("/test")) continue;
    const src = readFileSync(join(root, f), "utf8");
    for (const m of src.matchAll(/(?:export\s+)?const\s+([A-Za-z_$][\w$]*)\s*(?::\s*\w+\s*)?=\s*(["'`])((?:(?!\2)[^\\\n]|\\.)*)\2/g)) {
      const set = consts.get(m[1]) ?? new Set();
      set.add(m[3]);
      consts.set(m[1], set);
    }
    for (const m of src.matchAll(/(["'`])(\/[^"'`\s\\]*|\$\{[A-Za-z_$][\w$]*\}\/[^"'`\s\\]*)\1/g)) literals.push(m[2]);
    // 按方法表挂的子路由 ("PUT /chunk": chunk), 前缀在别处拼, 只记子路径
    for (const m of src.matchAll(/(["'`])(?:GET|POST|PUT|PATCH|DELETE) (\/[\w./{}:-]+)\1\s*:/g)) subRoutes.add(normPath(m[2]));
    // new RegExp(`^${PATH_X}/([^/]+)$`) 这类按正则挂的路由: 捕获组当参数段
    for (const m of src.matchAll(/`\^(\$\{[A-Za-z_$][\w$]*\}[^`]*)`/g)) literals.push(m[1].replace(/\([^)]*\)/g, "{*}").replace(/\\\//g, "/").replace(/\$$/, ""));
  }
  for (const set of consts.values())
    for (const v of set) {
      if (v.startsWith("/") || v.startsWith("${")) literals.push(v);
      // 不带前导 / 的相对路径常量 (context/SKILL.md): 应用内虚拟路径
      else if (/^[\w-]+(\/[\w.-]+)+$/.test(v)) appPaths.add(v);
    }
  const paths = new Set();
  for (const l of literals)
    for (const e of expand(l, consts)) {
      const n = normPath(e);
      // 第一段就是通配的 (`/${a}/${b}`) 什么都能配上, 不收
      if (n.length > 1 && n.replace(/^\/api\/v\d+/, "").split("/")[1] !== "{*}") paths.add(n);
    }
  return paths;
}

// 安卓源码根: src/<set>/java 往下单链的每一层包目录 (com, com/hengxin, ...), 文档常省略到其中某层
function packageChain(idx, d) {
  const chain = [d];
  for (;;) {
    const kids = [...idx.dirs].filter((x) => x.startsWith(d + "/") && !x.slice(d.length + 1).includes("/"));
    const hasFile = [...idx.files].some((x) => x.startsWith(d + "/") && !x.slice(d.length + 1).includes("/"));
    if (kids.length !== 1 || hasFile) return chain;
    d = kids[0];
    chain.push(d);
  }
}

// 根 .gitignore 里不带通配的行: 生成物与本地目录, 文档写到它们不算死引用
function gitignored(root) {
  let txt = "";
  try {
    txt = readFileSync(join(root, ".gitignore"), "utf8");
  } catch {}
  return txt
    .split("\n")
    .map((l) => l.trim().replace(/^\//, "").replace(/\/$/, ""))
    .filter((l) => l && !l.startsWith("#") && !/[*?!\[]/.test(l));
}

export function buildIndex(root) {
  const out = { root, files: new Set(), dirs: new Set() };
  walk(root, "", out);
  out.has = (p) => out.files.has(p) || out.dirs.has(p);
  const all = [...out.files, ...out.dirs];
  out.suffix = (p) => all.some((f) => f.endsWith("/" + p));
  // 仓库里出现过的文件后缀, 用来分清 Browser.open (成员) 与 Foo.kt (文件)
  out.exts = new Set([...out.files].map((f) => f.match(/\.(\w+)$/)?.[1]).filter(Boolean));
  out.byName = new Map();
  for (const f of out.files) {
    const b = f.slice(f.lastIndexOf("/") + 1);
    out.byName.set(b, [...(out.byName.get(b) ?? []), f]);
  }
  out.javaRoots = [...out.dirs].filter((d) => /\/src\/\w+\/(java|kotlin)$/.test(d)).flatMap((d) => packageChain(out, d));
  out.javaRoots.push(...out.javaRoots.map((d) => `${d}/ui`).filter((d) => out.dirs.has(d)));
  out.pluginDirs = [...out.dirs].filter((d) => /^plugins\/[^/]+$/.test(d));
  out.ignored = gitignored(root);
  out.appPaths = new Set();
  out.subRoutes = new Set();
  out.routes = collectRoutes(root, out.files, out.appPaths, out.subRoutes);
  out.skillDirs = [...out.dirs].filter((d) => /^(\.agents\/)?skills\/[^/]+$/.test(d));
  // /api 下路由的第一段 (去掉 /api/v1 前缀), 用来认出文档里省略前缀的写法
  out.routeHeads = new Set([...out.routes].filter((r) => r.startsWith("/api/")).map((r) => r.replace(/^\/api\/v\d+/, "").split("/")[1]).filter((h) => h && h !== "{*}"));
  return out;
}

export const toPosix = (p) => p.split(sep).join("/");
export const relTo = (root, p) => toPosix(relative(root, p));
