// 巡检项 2 的冗余实现: CLI 各写一套 WS, legacy/迁移文件, 手抄路径常量, 加列惯用法, 内核点名插件
import { loc } from "./repo.mjs";
import { collectConsts, filesUnder, resolveAll } from "./routes-scan.mjs";

const SRC_DIRS = ["server/src/", "protocol/src/", "client/web/src/", "cli/src/", "client/android/app/src/"];
const LEGACY = /(?:legacy|compat|migrate)[^/]*\.(?:ts|tsx|mts|mjs|js|kt)$/i;
const KT_PATH = /const\s+val\s+(\w+)\s*(?::\s*String)?\s*=\s*"(\/?api\/v1[^"]*)"/g;
const PLUGIN_CONST = /export\s+const\s+(\w*PLUGIN\w*)\s*=\s*"(hengxin666\.[\w-]+)"/g;

/** 协议里 export const X = "hengxin666.y" 的插件 id 常量: [{ name, id, suffix }]。 */
export function pluginConsts(repo) {
  const out = [];
  for (const f of repo.files("protocol/src/", /\.ts$/)) for (const m of repo.read(f).matchAll(PLUGIN_CONST)) out.push({ name: m[1], id: m[2], suffix: m[2].split(".").pop(), file: f });
  return out;
}

/** 插件自有的服务端代码: server/src/<后缀>/ 与 server/src/plugins/<后缀>-*。 */
export const ownedBy = (f, suffixes) => suffixes.some((s) => f.startsWith(`server/src/${s}/`) || f.startsWith(`server/src/plugins/${s}-`));

export function dupMetrics(repo) {
  const notes = [];
  const ws = repo.grep(repo.files("cli/src/"), /\bnew WebSocket\(/);
  const wsFiles = [...new Set(ws.map((h) => h.file))];
  const legacy = repo.all.filter((f) => SRC_DIRS.some((d) => f.startsWith(d)) && LEGACY.test(f) && !/\/test\/|\.test\./.test(f));

  const protoVals = new Set(Object.values(resolveAll(collectConsts(repo, filesUnder(repo, "protocol/src", [".ts"])))));
  // gen:paths 从协议生成的文件不是手抄 (#1194 H7 第 4 块)
  const generated = (f) => /\.gen\.mjs$/.test(f) || f.endsWith("/proto/ApiPaths.kt");
  const cliFiles = filesUnder(repo, "cli/src", [".mjs", ".js"]).filter((f) => !generated(f));
  // 只数 const 定义; 从生成文件 import 的别名不算手抄, 但解析值时要用
  const cliRaw = collectConsts(repo, cliFiles, false);
  const cliVal = resolveAll({ ...collectConsts(repo, filesUnder(repo, "protocol/src", [".ts"])), ...collectConsts(repo, cliFiles) });
  const cliPaths = Object.keys(cliRaw).filter((k) => typeof cliVal[k] === "string" && cliVal[k].startsWith("/api"));
  const cliSame = cliPaths.filter((k) => protoVals.has(cliVal[k]));
  const kt = [];
  for (const f of repo.files("client/android/", /\.kt$/).filter((f) => !generated(f))) {
    const lines = repo.read(f).split("\n");
    lines.forEach((ln, i) => {
      for (const m of ln.matchAll(KT_PATH)) kt.push({ file: f, line: i + 1, name: m[1], value: `/${m[2].replace(/^\//, "")}` });
    });
  }
  const ktSame = kt.filter((k) => protoVals.has(k.value));
  const ktCount = kt.reduce((o, k) => ({ ...o, [k.value]: (o[k.value] ?? 0) + 1 }), {});
  const ktRepeat = Object.entries(ktCount).filter(([, n]) => n > 1);

  const pragma = repo.grep(repo.files("server/src/"), /pragma_table_info/);
  const plugins = pluginConsts(repo);
  if (!plugins.length) notes.push("dup.kernelPluginIdFiles: 协议里没找到 hengxin666.* 插件 id 常量");
  const suffixes = plugins.map((p) => p.suffix);
  const names = plugins.map((p) => p.name);
  const nameRe = names.length ? new RegExp(`\\b(?:${names.join("|")})\\b`) : null;
  const kernel = nameRe ? repo.files("server/src/").filter((f) => !ownedBy(f, suffixes) && nameRe.test(repo.code(f))) : [];

  return {
    metrics: {
      cliWebSockets: { value: wsFiles.length, how: "cli/src 里含 new WebSocket( 的文件数 (每个文件各写一套连接, 退避, 心跳)", items: ws.map(loc) },
      legacyFiles: { value: legacy.length, how: "server/protocol/web/cli/安卓 的 src 下文件名含 legacy / compat / migrate 的代码文件 (测试不算)", items: legacy },
      pathConstCopies: {
        value: cliPaths.length + kt.length,
        how: "CLI: cli/src 里 const 定义且值解析为 /api 开头的路径常量; 安卓: const val X = \"api/v1…\"; 另记与协议常量同值的条数与安卓内部重复定义的值",
        cli: cliPaths.length,
        cliSameAsProtocol: cliSame.length,
        android: kt.length,
        androidSameAsProtocol: ktSame.length,
        androidRepeatedValues: ktRepeat.length,
        items: [...cliPaths.map((k) => `cli ${k} = ${cliVal[k]}`), ...ktRepeat.map(([v, n]) => `安卓重复 ${v} ×${n}`)],
      },
      pragmaTableInfo: { value: pragma.length, how: "server/src 去注释后含 pragma_table_info 的行 (加列惯用法, 没有共用 ensureColumns)", files: new Set(pragma.map((h) => h.file)).size, items: pragma.map(loc) },
      kernelPluginIdFiles: { value: kernel.length, how: "server/src 里引用协议插件 id 常量 (export const *PLUGIN* = \"hengxin666.*\") 的文件, 排除插件自有目录 server/src/<后缀>/ 与 server/src/plugins/<后缀>-*", constants: names, items: kernel },
    },
    notes,
  };
}
