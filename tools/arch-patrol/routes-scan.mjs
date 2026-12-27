// 路由对照的采集半边 (移植自巡检脚本 routes-audit.py): 路径常量, 服务端路由表, 各端调用方路径
// 规则逐条照搬原脚本 (含它的启发式), 改规则先改自测, 数字才能跟上一轮比
export const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD"];
const M = METHODS.join("|");
const SKIP = ["node_modules", "dist", "build", ".gradle"];
const MOCK = /\.harness\.|[-.]mock\.|\/mock\/|pvmock|\.test\.|\.spec\./;
// Python 的 \b 认 Unicode 字母, JS 的不认: 用前后不是字母数字下划线代替
const W = String.raw`[\p{L}\p{N}_]`;

export function filesUnder(repo, dir, exts) {
  return repo.all.filter((f) => f.startsWith(`${dir}/`) && exts.some((e) => f.endsWith(e)) && !f.split("/").some((p) => SKIP.includes(p)));
}

const CONST_RE = /(?:export\s+)?const\s+([A-Za-z_][A-Za-z0-9_]*)\s*(?::\s*[^=]+)?=\s*(`[^`]*`|"[^"\n]*"|'[^'\n]*'|[A-Z_][A-Z0-9_]*\s*\+\s*"[^"\n]*"|[A-Z_][A-Z0-9_]*(?=\s*;))\s*(?:as const)?\s*;?/g;

// 从生成的路径常量 (cli/src/paths.gen.mjs, gen:paths) 引入时的别名: import { A as B, C } from "./paths.gen.mjs"
const GEN_IMPORT_RE = /import\s*\{([^}]*)\}\s*from\s*["'][^"']*paths\.gen\.mjs["']/g;

export function collectConsts(repo, paths, genAliases = true) {
  const raw = {};
  for (const p of paths) {
    const t = repo.read(p);
    for (const m of t.matchAll(CONST_RE)) if (!(m[1] in raw)) raw[m[1]] = m[2];
    if (genAliases) for (const m of t.matchAll(GEN_IMPORT_RE)) {
      for (const part of m[1].split(",")) {
        const [from, as] = part.trim().split(/\s+as\s+/);
        if (as && !(as in raw)) raw[as] = from;
      }
    }
  }
  return raw;
}

/** 常量表达式的值: 字符串原样, 模板里认识的常量代入; strict 时有不认识的就给 null, 否则代成 "{x}"。 */
export function resolveExpr(e, val, strict = false, unknown = "{x}") {
  e = e.trim();
  if (!e) return null;
  if (e[0] === '"' || e[0] === "'") return e.slice(1, -1);
  if (e[0] === "`") {
    let ok = true;
    const r = e.slice(1, -1).replace(/\$\{([^}]*)\}/g, (_, n) => {
      n = n.trim();
      if (Object.hasOwn(val, n)) return val[n];
      if (strict) ok = false;
      return unknown;
    });
    return ok ? r : null;
  }
  const m = e.match(/^([A-Z_][A-Z0-9_]*)\s*\+\s*"([^"]*)"/);
  if (m) return Object.hasOwn(val, m[1]) ? val[m[1]] + m[2] : strict ? null : unknown + m[2];
  if (Object.hasOwn(val, e)) return val[e];
  return null;
}

export function resolveAll(raw) {
  const val = {};
  for (let r = 0; r < 8; r++) {
    for (const [k, e] of Object.entries(raw)) {
      if (Object.hasOwn(val, k)) continue;
      const v = resolveExpr(e, val, true);
      if (v !== null) val[k] = v;
    }
  }
  return val;
}

const BT = "`";
const ROUTE_RE = new RegExp(String.raw`(?<!${W})(route|r|gh)\(\s*(${M}|"(?:${M})")\s*,\s*([A-Za-z_][A-Za-z0-9_]*|${BT}[^${BT}]*${BT})`, "gu");
const OBJ_RE = new RegExp(String.raw`method:\s*(${M})\s*,\s*path:\s*([A-Za-z_][A-Za-z0-9_]*|${BT}[^${BT}]*${BT})`, "g");
const lineAt = (t, i) => t.slice(0, i).split("\n").length;

/** 路由那一行的处理函数名: route() 的末参或 run:; 包装取里面的 (viaCtx(list) → list), 箭头取它调的 ((c) => set(c, true) → set)。 */
export function handlerOf(line) {
  const obj = line.match(/\brun:\s*(.+?)\s*\}?,?\s*$/);
  const e = (obj ? obj[1] : (line.match(/,\s*((?:\([^)]*\)\s*=>\s*)?[^,]+?(?:\([^)]*\))?)\)\s*,?\s*;?\s*$/)?.[1] ?? "")).trim();
  const arrow = e.match(/^(?:async\s+)?\([^)]*\)\s*=>\s*(\w+)/);
  if (arrow) return arrow[1];
  let x = e;
  for (let m; (m = x.match(/^\w+\((.*)\)$/)); ) x = m[1].split(",").pop().trim();
  return x.match(/^\w+/)?.[0] ?? "";
}

export function scanRoutes(repo, serverFiles, VAL) {
  const routes = [];
  for (const rel of serverFiles) {
    const t = repo.read(rel);
    for (const rx of [ROUTE_RE, OBJ_RE]) {
      for (const m of t.matchAll(rx)) {
        const [meth0, expr, helper] = rx === ROUTE_RE ? [m[2], m[3], m[1]] : [m[1], m[2], null];
        const meth = meth0.replace(/"/g, "");
        if (!METHODS.includes(meth)) continue;
        let path = resolveExpr(expr, VAL);
        if (path === null && /^[A-Za-z_]/.test(expr)) path = `?${expr}`;
        if (path === null) continue;
        if (helper === "gh" && !rel.includes("github/api.ts")) continue;
        const end = t.indexOf("\n", m.index);
        routes.push({ method: meth, path, expr, file: rel, line: lineAt(t, m.index), helper, run: handlerOf(t.slice(m.index, end < 0 ? undefined : end)) });
      }
    }
  }
  const v = (k, extra = "") => (Object.hasOwn(VAL, k) ? VAL[k] + extra : "?");
  // 写死在 handleHttp / Worker fetch / hub.fetch 里的分发 (不在路由表)
  const special = [
    ["POST", `${VAL.PATH_HOOKS ?? ""}/{src}/{key}`, "server/src/api.ts", "HOOK_RE"],
    ["POST", v("PATH_CLOUD_AGENT_HOOK"), "server/src/api.ts", "CLOUD_AGENT_HOOK_RE"],
    ["POST", v("PATH_HXOA_PUSH"), "server/src/api.ts", "HXOA_PUSH_RE"],
    ["POST", v("API_SEND_PATH"), "server/src/api.ts", "legacy()"],
    ["GET", v("API_MESSAGES_PATH"), "server/src/api.ts", "legacy()"],
    ["WS", v("STREAM_PATH"), "server/src/hub.ts", "hub.fetch Upgrade"],
    ["GET", v("HEALTH_PATH"), "server/src/index.ts", "Worker fetch"],
    ["POST", v("PATH_WORKFLOW_REVIEW"), "server/src/workflow/hook.ts", "isWorkflowHook"],
    ["PUT", v("PATH_FILE_DATA"), "server/src/files/data.ts", "fileData"],
    ["GET", v("PATH_FILE_DATA"), "server/src/files/data.ts", "fileData"],
    ["PUT", v("PATH_FILE_CHUNK"), "server/src/files/data.ts", "fileData"],
    ["*", v("PATH_DRIVE", "/{sub}"), "server/src/drive/worker.ts", "driveWorker"],
    ["GET", v("PATH_JOIN_PAGE"), "server/src/join-page.ts", "publicPage"],
    ["GET", v("PATH_AGENT_SETUP"), "server/src/agent-setup-page.ts", "publicPage"],
    // 公开入口表 PUBLIC_ROUTES 里唯一的 GET (#1376): 同路径的 PUT 在插件路由表, 这条在表外
    ["GET", v("PATH_GITHUB_TRACKED"), "server/src/api.ts", "PUBLIC_ROUTES"],
  ];
  for (const [method, path, file, expr] of special) routes.push({ method, path, expr, file, line: 0, special: true });
  return routes;
}

const LIT_RE = /`[^`]*`|"[^"\n]*"|'[^'\n]*'/g;
// 文件里的零参箭头 const room = () => `${ROOMS}/${id}`: 模板里写 ${room()} 时代入它的值 (e2e 脚本常这样拼)
const ARROW_RE = /const\s+([A-Za-z_][A-Za-z0-9_]*)\s*=\s*\(\)\s*=>\s*(`[^`\n]*`)/g;
const IDENT_RE = new RegExp(String.raw`(?<!${W})([A-Z][A-Z0-9_]{2,})(?!${W})`, "gu");
const COMMENTISH = /^\s*(\/\/|\*|import(?![\p{L}\p{N}_]))/u;
const add = (out, k, v) => (out.get(k) ?? out.set(k, []).get(k)).push(v);

/** 一端 TS/JS 的调用方路径 {路径: [文件:行]}: 引用路径常量, 含 /api 的字面量, 相对基地址常量拼的 "/x" (记 ~rel)。 */
export function tsCallerPaths(repo, paths, base) {
  const out = new Map();
  for (const rel of paths) {
    const t = repo.read(rel);
    let consts = base;
    for (const m of t.matchAll(ARROW_RE)) {
      const v = resolveExpr(m[2], consts);
      if (v) consts = { ...consts, [`${m[1]}()`]: v };
    }
    const bases = new Set();
    for (const m of t.matchAll(IDENT_RE)) {
      const c = consts[m[1]] ?? "";
      if (c.startsWith("/api/v1/") && c.split("/").length - 1 <= 4 && !c.includes("{")) bases.add(c);
    }
    t.split("\n").forEach((ln, idx) => {
      const i = idx + 1;
      const skip = COMMENTISH.test(ln);
      if (!skip) {
        for (const m of ln.matchAll(LIT_RE)) {
          const s0 = m[0];
          if (!/^[`"']\/[a-z]/.test(s0) || s0.includes("/api")) continue;
          let v0 = s0[0] === "`" ? resolveExpr(s0, consts) : s0.slice(1, -1);
          if (!v0) continue;
          v0 = v0.split("?")[0];
          for (const b of bases) add(out, b + v0, `${rel}:${i}~rel`);
        }
      }
      if (skip) return;
      for (const m of ln.matchAll(IDENT_RE)) {
        const v = consts[m[1]];
        if (typeof v === "string" && v.startsWith("/")) add(out, v, `${rel}:${i}`);
      }
      for (const m of ln.matchAll(LIT_RE)) {
        const s = m[0];
        let v = s[0] === "`" ? resolveExpr(s, consts) : s.slice(1, -1);
        if (!v || (!v.includes("/api") && !v.includes("/hooks"))) continue;
        if (v.includes("/")) {
          v = v.split("?")[0];
          const k = v.indexOf("/api/");
          if (k > 0) v = v.slice(k);
          add(out, v, `${rel}:${i}`);
        }
      }
    });
  }
  return out;
}

export function docCallerPaths(repo, docs) {
  const out = new Map();
  for (const rel of docs) {
    repo.read(rel).split("\n").forEach((ln, idx) => {
      for (const m of ln.matchAll(/(\/api\/v1\/[A-Za-z0-9_\-/{}.:$<>]+)/g)) {
        add(out, m[1].replace(/<[^>]*>|\$[A-Za-z_]+|:[a-z]+/g, "{x}").replace(/\.+$/, ""), `${rel}:${idx + 1}`);
      }
    });
  }
  return out;
}

const KT_CONST = /(?:const\s+)?val\s+([A-Za-z_][A-Za-z0-9_]*)\s*(?::\s*String)?\s*=\s*"([^"$]*)"/g;
// 引生成常量 (gen:paths 的 proto/ApiPaths.kt): const val X = ApiPaths.Y
const KT_GEN_ALIAS = /const\s+val\s+([A-Za-z_][A-Za-z0-9_]*)\s*(?::\s*String)?\s*=\s*ApiPaths\.([A-Z][A-Z0-9_]*)/g;
let API_PATHS_KT = {};
const ktConsts = (t) => ({ ...Object.fromEntries([...t.matchAll(KT_CONST)].map((m) => [m[1], m[2]])), ...Object.fromEntries([...t.matchAll(KT_GEN_ALIAS)].filter((m) => Object.hasOwn(API_PATHS_KT, m[2])).map((m) => [m[1], API_PATHS_KT[m[2]]])) });
// 对象里的常量另记 对象名.常量: 全限定引用 (com.x.MentionDeliveries.SEG) 按它取, 各对象同名的 SEG 不混
function ktQual(t) {
  const objs = [...t.matchAll(/\bobject\s+(\w+)/g)];
  const out = {};
  for (const m of t.matchAll(KT_CONST)) {
    const o = objs.filter((x) => x.index < m.index).pop();
    if (o) out[`${o[1]}.${m[1]}`] = m[2];
  }
  return out;
}
// 段拼接的包装: Api.call(.., listOf(API) + segs, ..), 本文件 call(M, listOf(..)) 的段前面补上 API
const KT_WRAP = /listOf\(([A-Za-z_][\w.]*)\)\s*\+\s*segs\b/;

/** 安卓调用方: const 表 + listOf(A, b, "c") 这类段拼接 + "…api/v1…" 字面量 + 常量名引用。 */
export function androidCallerPaths(repo) {
  const kt = filesUnder(repo, "client/android", [".kt"]).filter((f) => !f.includes("/test/") && !f.includes("desktopTest") && !f.includes("androidTest"));
  const gen = kt.find((f) => f.endsWith("/proto/ApiPaths.kt"));
  API_PATHS_KT = gen ? Object.fromEntries([...repo.read(gen).matchAll(KT_CONST)].map((m) => [m[1], m[2]])) : {};
  const ktv = {};
  for (const p of kt) for (const [k, v] of Object.entries({ ...ktConsts(repo.read(p)), ...ktQual(repo.read(p)) })) if (!Object.hasOwn(ktv, k)) ktv[k] = v;
  const CONSTS_KT = ktConsts(repo.read("client/android/app/src/main/java/com/hengxin/aioa/Constants.kt"));
  const out = new Map();
  let FILE_KT = {};
  let local = ktv;
  const ktArg = (a0) => {
    const a = a0.trim();
    if (/^"[^"]*"$/.test(a)) return a.slice(1, -1).replace(/\$\{[^}]*\}|\$[A-Za-z_][A-Za-z0-9_]*/g, (m) => local[m.replace(/^[${}]+|[${}]+$/g, "")] ?? "{x}");
    const q = a.split(".").slice(-2).join(".");
    if (a.includes(".") && Object.hasOwn(local, q)) return local[q];
    const n = a.split(".").pop();
    if (a.startsWith("Constants.") && Object.hasOwn(CONSTS_KT, n)) return CONSTS_KT[n];
    // 空串多半是别处 data class 的默认值 (val id: String = ""), 不是路径段: 当变量
    if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(n) && Object.hasOwn(local, n) && local[n] !== "") return local[n];
    return "{x}";
  };
  // 生成的 ApiPaths.kt 只是常量表, 不是调用方
  for (const rel of kt.filter((f) => f !== gen)) {
    const t = repo.read(rel);
    FILE_KT = ktConsts(t);
    local = { ...ktv, ...FILE_KT, ...ktQual(t) };
    const wrap = t.match(KT_WRAP);
    const pre = wrap ? ktArg(wrap[1]) : "";
    t.split("\n").forEach((ln, idx) => {
      const at = `${rel}:${idx + 1}`;
      // 段里的 seq.toString() 这类零参调用当变量, 不然最内层括号是空的 ()
      const flat = ln.replace(/\.\w+\(\)/g, "");
      for (const m of flat.matchAll(/\(([^()]*)\)/g)) {
        const args = m[1].split(/,(?![^[]*\])/).filter((x) => x.trim());
        if (!args.length) continue;
        const segs = args.map((a) => ktArg(a.includes("=") && !a.trim().startsWith('"') ? a.split("=").pop() : a));
        if (!segs[0].startsWith("api/v1") && pre.startsWith("api/v1") && flat.slice(0, m.index).endsWith("listOf") && /\bcall\(/.test(flat)) {
          args.unshift(`"${pre}"`);
          segs.unshift(pre);
        }
        if (!segs[0].startsWith("api/v1")) continue;
        const path = [];
        for (let k = 0; k < segs.length; k++) {
          const a = args[k];
          if (a.includes("JSONObject") || METHODS.includes(a.trim()) || a.includes("query")) break;
          path.push(segs[k]);
        }
        add(out, `/${path.join("/")}`, at);
      }
      // "…api/v1…" 字面量, 和以常量开头的 "/$CA_PATH/x/${id}/media?.."; 去掉查询串
      for (const m of ln.matchAll(/"\/?((?:\$\{?[A-Za-z_.]+\}?\/)?api\/v1[^"]*|\$\{?[A-Za-z_]\w*\}?\/[^"]*)"/g)) {
        const v = ktArg(`"${m[1]}"`).replace(/^\/+/, "").split("?")[0];
        if (v.startsWith("api/v1")) add(out, `/${v}`, at);
      }
      for (const m of ln.matchAll(new RegExp(String.raw`(?<!${W})([A-Z][A-Z0-9_]+)(?!${W})`, "gu"))) {
        const v = FILE_KT[m[1]] || ktv[m[1]];
        if (v && v.startsWith("api/v1") && !ln.includes("const val")) add(out, `/${v}`, at);
      }
    });
  }
  return out;
}

/** 全部采集: 常量, 路由, 五端调用方。 */
// 同一个 Repo 只扫一次: 路由对照与文档对照两组共用
const COLLECTED = new WeakMap();

export function collect(repo) {
  if (!COLLECTED.has(repo)) COLLECTED.set(repo, collectOnce(repo));
  return COLLECTED.get(repo);
}

function collectOnce(repo) {
  const proto = filesUnder(repo, "protocol/src", [".ts"]);
  const server = filesUnder(repo, "server/src", [".ts"]);
  const cli = filesUnder(repo, "cli/src", [".mjs", ".js"]);
  const web = filesUnder(repo, "client/web/src", [".ts", ".tsx"]).filter((f) => !MOCK.test(f));
  const tools = filesUnder(repo, "tools", [".mjs", ".js", ".ts"]).filter((f) => !f.includes("fixtures") && !f.endsWith("e2e-drive.mjs") && !f.startsWith("tools/arch-patrol"));
  const VAL = resolveAll(collectConsts(repo, [...proto, ...server]));
  const routes = scanRoutes(repo, server, VAL);
  const cliConsts = { ...VAL, ...resolveAll(collectConsts(repo, cli)) };
  const toolConsts = { ...cliConsts, ...resolveAll(collectConsts(repo, tools)) };
  const docs = [...filesUnder(repo, "skills", [".md"]), ...filesUnder(repo, "plugins", [".md", ".json"]), "docs/agent-guide.md", ...filesUnder(repo, "server/src/prompts", [".md"])];
  const CALL = {
    web: tsCallerPaths(repo, web, VAL),
    cli: tsCallerPaths(repo, cli.filter((f) => !/\.gen\.mjs$/.test(f)), cliConsts),
    tools: tsCallerPaths(repo, tools, toolConsts),
    "agent-doc": docCallerPaths(repo, docs),
    android: androidCallerPaths(repo),
  };
  return { VAL, routes, CALL, cliConsts };
}
