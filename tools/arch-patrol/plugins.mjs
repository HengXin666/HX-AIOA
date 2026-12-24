// 巡检项 4 的插件矩阵与规范 4.1 的行数: 每个官方插件的 views, 客户端点名, everySec, INSERT OR REPLACE, 共享, Agent 可见
import { pluginConsts } from "./dup.mjs";

export const CODE_EXT = /\.(ts|tsx|mts|cts|js|mjs|cjs|kt|kts|py|sh|ps1|css)$/;
export const GENERATED = /\.gen\.|\/generated\/|server\/src\/prompts\/defaults\.ts$|prompts-default\.mjs$|plugin-l2a-private\.ts$|pnpm-lock|\.min\./;
export const LIMIT = 500;
const NEAR = 451;
const CLIENT_DIRS = ["client/web/src/", "client/android/app/src/"];
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\-]/g, "\\$&");

export function sizeMetrics(repo) {
  const files = repo.all.filter((f) => CODE_EXT.test(f) && !GENERATED.test(f));
  const rows = files.map((f) => [f, (repo.read(f).match(/\n/g) ?? []).length]).sort((a, b) => b[1] - a[1]);
  const over = rows.filter(([, n]) => n > LIMIT);
  const near = rows.filter(([, n]) => n >= NEAR && n <= LIMIT);
  const how = `${repo.listing} 列出的代码文件 (ts/tsx/js/mjs/kt/py/sh/ps1/css 等, 排除 node_modules, dist 与生成物), 按换行数 (同 wc -l)`;
  return {
    over500: { value: over.length, how: `${how} 超过 ${LIMIT} 行的`, items: over.map(([f, n]) => `${f} ${n}`) },
    near500: { value: near.length, how: `${how} 在 ${NEAR} 到 ${LIMIT} 行之间的`, items: near.map(([f, n]) => `${f} ${n}`) },
  };
}

/** 客户端里点名这个插件的常量名: 协议常量, 客户端自己声明的同值常量 (Web const, 安卓 const val), 插件专属路径常量 (PATH_ 名字里有一段是插件后缀, 如 PATH_TODO_EXT, PATH_GH_TOKEN)。 */
function clientNames(repo, id, protoNames, suffix) {
  const names = new Set(protoNames);
  const decl = new RegExp(`(?:const|val)\\s+(\\w+)\\s*(?::\\s*String)?\\s*=\\s*"${esc(id)}"`, "g");
  for (const f of repo.files(CLIENT_DIRS, /\.(ts|tsx|kt)$/)) for (const m of repo.read(f).matchAll(decl)) names.add(m[1]);
  names.add(`PATH_(?:\\w+_)?${suffix.toUpperCase().replace(/-/g, "_")}S?(?:_\\w+)?`);
  return [...names];
}

/** 两端以插件后缀命名的目录 (ui/<后缀>/) 里的文件数; 目录里没有一个文件点名这个插件的不算 (如 AIOA Kit 的 ui/kit/ 不是 kit 插件)。 */
function dirFiles(files, suffix, names) {
  const dirs = new Map();
  for (const f of files) {
    const m = f.match(new RegExp(`^(.*/(?:ui|src)/${esc(suffix)})/`));
    if (m) (dirs.get(m[1]) ?? dirs.set(m[1], []).get(m[1])).push(f);
  }
  return [...dirs.values()].filter((fs) => fs.some(names)).reduce((a, fs) => a + fs.length, 0);
}

export function pluginMatrix(repo) {
  const notes = [];
  let index;
  try {
    index = JSON.parse(repo.read("plugins/index.json")).plugins ?? [];
  } catch (e) {
    return { metric: null, notes: [`plugins.matrix: 读不了 plugins/index.json (${e.message})`] };
  }
  const consts = pluginConsts(repo);
  const clientFiles = repo.files(CLIENT_DIRS, /\.(ts|tsx|kt)$/);
  const cliFiles = repo.files("cli/src/");
  const rows = {};
  for (const p of index) {
    const m = p.manifest ?? {};
    const c = m.contributes ?? {};
    const suffix = p.id.split(".").pop();
    const protoNames = consts.filter((x) => x.id === p.id).map((x) => x.name);
    const names = clientNames(repo, p.id, protoNames, suffix);
    const ref = new RegExp(`${esc(p.id)}|\\b(?:${names.join("|")})\\b`);
    const server = repo.files(["server/src/"]).filter((f) => f.startsWith(`server/src/${suffix}/`) || f.startsWith(`server/src/plugins/${suffix}-`));
    const count = (re) => server.reduce((a, f) => a + (repo.code(f).match(re) ?? []).length, 0);
    const cliRef = cliFiles.filter((f) => f.endsWith(`/${suffix}.mjs`) || new RegExp(`${esc(p.id)}|\\b(?:${protoNames.join("|") || "\u0000"})\\b`).test(repo.code(f)));
    rows[p.id] = {
      views: (c.views ?? []).length,
      clientRefFiles: clientFiles.filter((f) => ref.test(repo.code(f))).length,
      clientDirFiles: dirFiles(clientFiles, suffix, (f) => ref.test(repo.code(f))),
      everySec: count(/\beverySec\s*:/g),
      insertOrReplace: count(/INSERT\s+OR\s+REPLACE/gi),
      shares: Array.isArray(m.shares) && m.shares.length > 0,
      cli: cliRef.length > 0,
      actions: Array.isArray(c.actions) && c.actions.length > 0,
      serverFiles: server.length,
    };
    if (!server.length) notes.push(`plugins.matrix: ${p.id} 在 server/src/${suffix}/ 与 server/src/plugins/${suffix}-* 下没有服务端文件, everySec 与 INSERT OR REPLACE 记 0`);
  }
  const ids = Object.keys(rows);
  return {
    metric: {
      value: ids.length,
      how: "plugins/index.json 列出的官方插件逐个: views = 清单 contributes.views 个数; clientRefFiles = web 与安卓 src (不含测试) 里点名插件 id, 协议 id 常量, 客户端同值常量或名字里有一段是插件后缀的 PATH_* 常量的文件数; clientDirFiles = 两端以插件后缀命名且至少一个文件点名该插件的专属界面目录 (ui/<后缀>/) 里的文件数; everySec / insertOrReplace = server/src/<后缀>/ 与 plugins/<后缀>-* 去注释后的次数; shares = 清单有 shares; cli = cli/src 有 <后缀>.mjs 或点名插件; actions = 清单 contributes.actions",
      agentVisible: ids.filter((i) => rows[i].cli || rows[i].actions).length,
      viewsOnly: ids.filter((i) => rows[i].views > 0 && rows[i].clientRefFiles === 0).length,
      rows,
    },
    notes,
  };
}
