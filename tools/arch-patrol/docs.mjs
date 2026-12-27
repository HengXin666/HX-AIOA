// 文档对照 (#1144 第 2 项的文档面, schema 2): 文档里写的 "方法 /api/..." 服务端有没有, 服务端的接口有没有任何文档提到
import { collect } from "./routes-scan.mjs";
import { matches, norm } from "./routes.mjs";

// 讲现状的文档 (契约, 功能, 部署, 客户端, Agent 指引与提示词); docs/design 是方案与调研, docs/process 是流程, 不算
const DOC_DIRS = ["docs/api/", "docs/features/", "docs/deploy/", "docs/client/", "skills/", ".agents/skills/", "plugins/", "server/src/prompts/"];
const DOC_FILES = new Set(["README.md", "AGENTS.md", "CLAUDE.md", "docs/README.md", "docs/agent-guide.md", "docs/agent-push.md"]);
const METHOD = "(?:GET|POST|PUT|PATCH|DELETE)";
// 路径里的占位: {英文}, {中文}, <x>, :x 都记 {x}; 可选段 [/{id}] 展开成有与没有两条
const HOLE = String.raw`(?:\{[^}\n\x60]*\}|<[^>\n\x60]*>|\[[^\]\n\x60]*\])`;
const PATH = String.raw`/api/[A-Za-z0-9_\-/.]*(?:${HOLE}[A-Za-z0-9_\-/.]*)*`;
const CALL_RE = new RegExp(String.raw`\b(${METHOD}(?:[|/]${METHOD})*)\s+\x60?(${PATH})`, "g");
const PATH_RE = new RegExp(PATH, "g");
// 接口文档 (docs/api) 习惯省掉 /api/v1 前缀: 反引号里以 / 开头的短路径也算提到 (只用来判 "有没有文档", 不判对不上)
const SHORT_RE = new RegExp(String.raw`\x60(?:${METHOD}(?:[|/]${METHOD})*\s+)?(/[a-z][A-Za-z0-9_\-/.]*(?:(?:\{[^}\s]*\}|<[^>\s]*>|\[[^\]\s]*\])[A-Za-z0-9_\-/.]*)*)`, "g");
// 本节标了 "未实现" 或 "草案" 的, 里面的接口是设计稿, 不算对不上
const DRAFT = /未实现|草案/;
// 主体讲上游 (云 Agent 网关, BotArk 等) 接口的文档在开头放这行标记, 里面的 `方法 /api/...` 不按 Hub 路由判对不上
export const UPSTREAM_MARK = "<!-- arch-patrol: upstream -->";

// 简写 `.../x`: 接着本篇上一个完整 /api 路径写的。首段在上一条里出现就从那里接上, 只有一段字面量就换掉上一条的末段 (同级兄弟), 否则接在后面
const REL_RE = new RegExp(String.raw`(?:\.\.\.|…)((?:/(?:[A-Za-z0-9_\-.]+|${HOLE}))+)`, "g");
export function relPath(base, rel) {
  const b = base.split("/");
  const r = rel.split("/").filter(Boolean);
  const at = b.lastIndexOf(r[0]);
  if (at > 2) return [...b.slice(0, at), ...r].join("/");
  if (r.length === 1 && !/^[{<]/.test(r[0]) && !/^[{<]/.test(b[b.length - 1])) return [...b.slice(0, -1), ...r].join("/");
  return [...b, ...r].join("/");
}

export const docFiles = (repo) => repo.all.filter((f) => f.endsWith(".md") && (DOC_FILES.has(f) || DOC_DIRS.some((d) => f.startsWith(d))));

/** 文档里的一段路径 → 一条或两条可比对的路径 ({x} 占位, 去尾标点; 可选段展开)。 */
export function docPaths(raw) {
  // 查询参数写法 [?a=1][&b=2] 与 ?a=1 去掉; 末尾 /... 记作前缀 (后面还有段)
  let p = raw.replace(/\[[?&][^\]]*\]/g, "").replace(/\?.*$/, "").replace(/[.,:;)`]+$/, "");
  const prefix = /\/(?:\.\.\.|…)$/.test(raw.replace(/[,:;)`]+$/, ""));
  const opt = p.match(/^(.*)\[([^\]]*)\](.*)$/);
  const list = opt ? [opt[1] + opt[3], opt[1] + opt[2] + opt[3]] : [p];
  return list.map((x) => x.replace(/\{[^}]*\}|<[^>]*>|:[A-Za-z]+(?=\/|$)/g, "{x}").replace(/\/+$/, "") + (prefix ? "/{x}" : "")).filter((x) => /^\/api\/[a-z]/.test(x));
}

/** 一份 md 里 "方法 路径" 的写法: [{ method, path, line, draft }]。 */
export function docCalls(text) {
  const out = [];
  let draft = false;
  text.split("\n").forEach((ln, i) => {
    if (/^#{1,6}\s/.test(ln)) draft = DRAFT.test(ln);
    for (const m of ln.matchAll(CALL_RE)) {
      // 可选段展开出的几条里有一条对得上就算对得上: paths 一起交给比对
      const paths = docPaths(m[2]);
      if (paths.length) for (const method of m[1].split(/[|/]/)) out.push({ method, path: paths[paths.length - 1], paths, line: i + 1, draft });
    }
  });
  return out;
}

// WS 升级的路由 (GET 握手) 也算 GET; {sub} 路由收它下面任意路径; 文档末尾 /... 的前缀写法对得上更长的路由
const methodOk = (r, method) => r.method === method || r.method === "*" || (r.method === "WS" && method === "GET");
const longer = (rp, p) => p.endsWith("/{x}") && norm(rp).split("/").length > p.split("/").length && matches(norm(rp).split("/").slice(0, p.split("/").length).join("/"), p);
const served = (routes, method, paths) => paths.some((path) => routes.some((r) => methodOk(r, method) && (matches(r.path, path) || longer(r.path, path) || (r.path.endsWith("/{sub}") && path.startsWith(r.path.slice(0, -6))))));

export function docsMetrics(repo) {
  const routes = collect(repo).routes.filter((r) => !r.path.startsWith("?"));
  const files = docFiles(repo);
  const stale = [];
  const mentioned = new Set();
  let calls = 0;
  for (const f of files) {
    const text = repo.read(f);
    // 上游文档只跳过对不上的判定, 里面顺带讲 Hub 接口的段落照样算 "提到"
    const upstream = text.includes(UPSTREAM_MARK);
    for (const c of upstream ? [] : docCalls(text)) {
      calls++;
      if (!c.draft && !served(routes, c.method, c.paths)) stale.push(`${c.method} ${c.path} ${f}:${c.line}`);
    }
    let base = "";
    for (const ln of text.split("\n")) {
      const hits = [...ln.matchAll(PATH_RE)].map((m) => ({ i: m.index, p: docPaths(m[0]) })).concat([...ln.matchAll(REL_RE)].map((m) => ({ i: m.index, rel: m[1] }))).sort((a, b) => a.i - b.i);
      for (const h of hits) {
        if (h.p) {
          for (const p of h.p) mentioned.add(p);
          if (h.p.length) base = h.p[h.p.length - 1];
        } else if (base) for (const p of docPaths(relPath(base, h.rel))) mentioned.add(p);
      }
    }
    if (f.startsWith("docs/api/")) for (const m of text.matchAll(SHORT_RE)) if (!m[1].startsWith("/api/")) for (const p of docPaths(`/api/v1${m[1]}`)) mentioned.add(p);
  }
  const mention = [...mentioned];
  // 只算 /api 下的接口; 公开页与 WS 升级不在接口文档里讲
  const api = routes.filter((r) => r.path.startsWith("/api/") && r.method !== "WS");
  const undocumented = api.filter((r) => !mention.some((p) => matches(r.path, p) || norm(p) === norm(r.path)));
  const at = (r) => `${r.method} ${r.path} ${r.file}:${r.line}`;
  return {
    metrics: {
      apiStale: { value: stale.length, how: "讲现状的文档 (docs/api, features, deploy, client, agent 指引, skills, 插件与提示词 md) 里写成 `方法 /api/...` 的接口, 服务端没有同方法同路径的路由 (标了 未实现 / 草案 的小节不算)", docs: files.length, calls, items: stale },
      apiUndocumented: { value: undocumented.length, how: "服务端 /api 路由在上面这些文档里一次都没被提到 (按路径模板匹配, 不分方法)", routes: api.length, items: undocumented.map(at) },
    },
    notes: [],
  };
}
