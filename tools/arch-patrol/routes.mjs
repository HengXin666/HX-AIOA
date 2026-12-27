// 路由对照的比对半边 (移植自 routes-audit.py): 路由 × 调用方模板匹配, 死接口, 只有 e2e, 断链, 路由机制, 群/ctx 双份
import { agentRouteMetric } from "./routes-op.mjs";
import { collect } from "./routes-scan.mjs";

const SIDES = ["web", "android", "cli", "tools", "agent-doc"];
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\/-]/g, "\\$&");
export const norm = (p) => p.replace(/\/+$/, "").replace(/\{[^}]*\}/g, "{x}");
const rxCache = new Map();
const gluedCache = new Map();

function rxOf(p) {
  if (!rxCache.has(p)) rxCache.set(p, new RegExp(`^${norm(p).split(/(\{[^}]*\})/).map((x) => (x.startsWith("{") ? "[^/]+" : esc(x))).join("")}$`));
  return rxCache.get(p);
}

// 调用方 `${BASE}${var}/close`: 段内粘连的 {x} 后面还有字面段时当作 "一段或多段"
function gluedRx(cp0) {
  if (gluedCache.has(cp0)) return gluedCache.get(cp0);
  let g = null;
  if (/[^/]\{x\}|\{x\}[^/]/.test(cp0)) {
    const cp = cp0.replace(/\{x\}$/, "");
    if (cp.includes("{x}") && /\{x\}\/[a-z]/.test(cp)) g = new RegExp(`^${cp.split(/(\{x\})/).map((x) => (x === "{x}" ? "(?:/?[^/]+)+" : esc(x))).join("")}$`);
  }
  gluedCache.set(cp0, g);
  return g;
}

export function matches(routePath, callerPath) {
  const rp = norm(routePath);
  const cp = norm(callerPath);
  const g = gluedRx(cp);
  if (g && g.test(rp)) return true;
  return rp === cp || rxOf(rp).test(cp) || segMatch(rp.split("/"), cp);
}

// 调用方的 {x} 段对路由字面段 (调用方变量拼接)
function segMatch(a, cp) {
  const b = cp.split("/");
  return a.length === b.length && a.every((x, i) => x === b[i] || x === "{x}" || b[i] === "{x}");
}

// 仓外或服务端自己签发的入口: 调用方本来就不在仓里 (网关回调, hxoad 推送, 签发的直传地址, 发出去的链接, 插件资源地址)
const EXTERNAL = [
  [/^\/api\/v1\/plugin-asset\//, "插件资源地址由 plugins/show.ts 经 assetUrl 下发"],
  // #1194 死接口核对 (2026-12-24): 下面几条仓里没有调用方是设计如此, 调用方在仓外
  [/^\/api\/v1\/ext\/(?:mcp|todos\.md)$/, "待办外部接入: 建接入密钥时下发 mcp / md 地址 (ExtKeyCreated) 给别的 AI, 调用方在仓外"],
  [/^\/api\/v1\/mail\/hx-email$/, "HX-Email 服务的投递钩子 (docs/features/mail.md), 调用方在仓外"],
  [/^\/api\/v1\/cf\/sql$/, "线上入口计量有调用 (routes-unused 2026-12-24 计 1 次), 调用方在仓外, 留"],
  [/^\/api\/v1\/chat-agent\/legacy-use$/, "旧入口退场的证据接口 (#1239 加), 线上计量有调用, 留到旧入口收完"],
  // #1911 死接口核对 (线上计量 2026-12-26, hxaioa ctx cf --prev)
  [/^\/api\/v1\/chats\/\{[^}]*\}\/turns\/\{[^}]*\}\/record$/, "线上计量 2026-12-26 有调用 (无标注), 仓里 Web 执行记录随 #1835 去掉, 调用方是旧版客户端, 在仓外"],
  [/^\/api\/v1\/ctx\/workspaces\/fill$/, "服务端内部路径: Worker 代取各台状态后改写 pathname 交回 DO (server/src/ctx/workspaces.ts, #1590), 线上计量记在 · cli 名下"],
  [/^\/api\/v1\/ctx\/overview\/token$/, "线上计量 2026-12-26 有调用 (· 接口, · 接口 curl), Agent 照 ops-agent.ts overview-token 直调, 调用方在仓外"],
  [/^\/api\/v1\/ctx\/e2e-rooms\/\{[^}]*\}\/session$/, "线上计量 2026-12-26 有调用 (· 接口 curl), 调用方在仓外"],
];
// 原脚本漏判, 人工核过有调用方的 (巡检 findings-2 第 1.3 节)
const KNOWN = [
  ["GET", "/api/v1/ctx/topics/{x}/edits", "cli/src/ctx.mjs 相对路径拼"],
  ["POST", "/api/v1/plugin-view/{x}/{x}/fetched", "Web core/pview.ts 经 pluginViewFetchedPath"],
  ["POST", "/api/v1/plugin-actions/{x}/{x}", "cli/src/plugin.mjs hxaioa plugin run 经 `${base}/${id}/${action}` 拼 (群密钥)"],
  ["POST", "/api/v1/ctx/plugin-actions/{x}/{x}", "cli/src/plugin.mjs hxaioa plugin run 经 `${base}/${id}/${action}` 拼 (外接令牌)"],
];

// hxoad 读副本的路由 (协议 CTX_RELAY_*, 前缀 /v1/aioa): CLI 发 /api/v1/... 给 hxoad, 服务端没有不算断链
export function relayPaths(VAL) {
  const pre = VAL.CTX_RELAY_PREFIX;
  if (!pre) return [];
  return Object.entries(VAL).filter(([k, v]) => k.startsWith("CTX_RELAY_") && v.startsWith(`${pre}/`)).map(([, v]) => (VAL.API_V1 ?? "/api/v1") + v.slice(pre.length));
}

function brokenOf(CALL, routes, relays) {
  const paths = routes.map((r) => r.path).filter((p) => !p.startsWith("?"));
  const subs = paths.filter((p) => p.endsWith("/{sub}")).map((p) => p.slice(0, -6));
  const served = (cp0) => {
    if (!cp0.startsWith("/api")) return true;
    const cp = /[^/]\{x\}$/.test(cp0) ? cp0.replace(/\{x\}$/, "") : cp0;
    return paths.some((rp) => matches(rp, cp)) || subs.some((s) => cp.startsWith(s)) || paths.some((rp) => norm(rp).startsWith(`${norm(cp)}/`));
  };
  const out = [];
  const relay = [];
  for (const s of SIDES) {
    for (const [cp, locs] of CALL[s]) {
      const real = locs.filter((l) => !l.includes("~rel"));
      if (!real.length || !/^\/api\/v1\/[A-Za-z0-9_\-/{}.]*$/.test(cp) || served(cp)) continue;
      (relays.some((rp) => matches(rp, cp)) ? relay : out).push(`${s} ${cp} ${real.slice(0, 3).join(" ")}`);
    }
  }
  return { out, relay };
}

function mechanismsOf(repo) {
  const server = repo.files("server/src/", /\.ts$/);
  const sig = repo.grep(server, /(?:function\s+\w+|const\s+\w+\s*=)\s*\(\s*method\s*:\s*string\s*,\s*path\s*:\s*string/);
  const near = (h) => repo.code(h.file).split("\n").slice(h.line - 1, h.line + 2).join("\n");
  // 自己编路径正则的才算一套机制; 包一层 route() 加鉴权的算包装
  const helpers = sig.filter((h) => /new RegExp\(/.test(near(h)));
  const wrappers = sig.filter((h) => !helpers.includes(h) && /\broute\(/.test(near(h)));
  const hand = repo.grep(server, /new RegExp\(`\^\$\{PATH_|\.pathname\s*===\s*PATH_\w+|new Set\(\[PATH_/, (ln) => !/method\s*:\s*string/.test(ln));
  const shapes = new Set(repo.grep(server, /\bmethod:\s*(?:GET|POST|PUT|PATCH|DELETE)\s*,\s*path:/).map((h) => h.file));
  return { helpers, wrappers, hand, shapes: [...shapes] };
}

/** 群/ctx 成对路由 (方法与后缀模板相同); 同一文件挂同一个处理函数的算共用一份实现 (shared), 其余是两份 (split)。 */
export function twinsOf(routes) {
  const chats = new Map();
  for (const r of routes) {
    const m = r.path.match(/^\/api\/v1\/chats\/\{[^}]*\}\/(.+)$/);
    if (m) chats.set(`${r.method} ${norm(m[1])}`, r);
  }
  const split = [];
  const shared = [];
  for (const r of routes) {
    const m = r.path.match(/^\/api\/v1\/ctx\/(.+)$/);
    const twin = m && chats.get(`${r.method} ${norm(m[1])}`);
    if (!twin) continue;
    const one = !!r.run && r.run === twin.run && r.file === twin.file;
    (one ? shared : split).push(`${r.method} ${r.path} ⇄ ${twin.path} (${r.file}:${r.line} ${r.run || "?"} / ${twin.file}:${twin.line} ${twin.run || "?"})`);
  }
  return { split, shared };
}

export function routeMetrics(repo) {
  const { routes, CALL, VAL } = collect(repo);
  const prepared = Object.fromEntries(SIDES.map((s) => [s, [...CALL[s]].map(([cp, locs]) => ({ cp, n: norm(cp), g: gluedRx(norm(cp)), locs }))]));
  for (const r of routes) {
    r.callers = {};
    if (r.path.startsWith("?")) continue;
    const rn = norm(r.path);
    const rx = rxOf(rn);
    const segs = rn.split("/");
    const sub = r.path.endsWith("/{sub}") ? r.path.slice(0, -6) : null;
    const hit = (c) => (c.g && c.g.test(rn)) || c.n === rn || rx.test(c.n) || segMatch(segs, c.n) || (sub !== null && c.cp.startsWith(sub));
    for (const s of SIDES) {
      const hits = prepared[s].filter(hit).flatMap((c) => c.locs);
      if (hits.length) r.callers[s] = [...new Set(hits)].sort();
    }
  }
  const at = (r) => `${r.method} ${r.path} ${r.file}:${r.line}`;
  const raw = routes.filter((r) => !Object.keys(r.callers).length && !r.path.startsWith("?"));
  const external = raw.filter((r) => r.special || EXTERNAL.some(([re]) => re.test(r.path)));
  const known = raw.filter((r) => !external.includes(r) && KNOWN.some(([m, p]) => m === r.method && norm(r.path) === p));
  const dead = raw.filter((r) => !external.includes(r) && !known.includes(r));
  const toolsOnly = routes.filter((r) => Object.keys(r.callers).join() === "tools");
  // 仓外入口与人工核过有调用方的, 有 e2e 覆盖也不算 "只有 e2e"
  const vouched = (r) => EXTERNAL.some(([re]) => re.test(r.path)) || KNOWN.some(([m, p]) => m === r.method && norm(r.path) === p);
  const e2eOnly = toolsOnly.filter((r) => !vouched(r) && r.callers.tools.every((l) => /^tools\/e2e-/.test(l)));
  const broken = brokenOf(CALL, routes, relayPaths(VAL));
  const mech = mechanismsOf(repo);
  const twins = twinsOf(routes);
  const coverage = Object.fromEntries(SIDES.map((s) => [s, routes.filter((r) => r.callers[s]).length]));
  const oneSide = Object.fromEntries(SIDES.map((s) => [s, routes.filter((r) => Object.keys(r.callers).join() === s).length]));
  const unresolved = routes.filter((r) => r.path.startsWith("?"));
  return {
    metrics: {
      total: { value: routes.length, how: "server/src 里 route()/r()/gh() 与 {method, path} 路由表条目, 加 15 条写死分发 (钩子正则, 旧接口, WS 升级, 健康检查, 文件直传, 网盘, 公开页, 公开入口表的 GET); 路径按协议与服务端常量解析", files: new Set(routes.map((r) => r.file)).size, unresolved: unresolved.map(at), coverage, oneSide },
      dead: { value: dead.length, how: "web/android/cli/tools/agent 文档 五端都匹配不到调用方的路由 (模板匹配, 不分方法), 减去仓外与服务端签发入口 (写死分发与插件资源) 和人工核过的漏判", raw: raw.length, external: external.map(at), knownCallers: known.map(at), items: dead.map(at) },
      e2eOnly: { value: e2eOnly.length, how: "调用方只有 tools/e2e-*.mjs 的路由 (只有 tools 调用的总数另记 toolsOnly, 含探针 probe.mjs 这类产品脚本)", toolsOnly: toolsOnly.length, items: e2eOnly.map(at) },
      broken: { value: broken.out.length, how: "调用方有, 服务端无: 调用方路径 (不算相对拼接) 匹配不到任何路由, 也不是 {sub} 或某路由前缀; 对得上协议 CTX_RELAY_* (hxoad 读副本, /v1/aioa 换成 /api/v1) 的由 hxoad 答, 单列 relay 不计入", relay: broken.relay, items: broken.out },
      mechanisms: { value: mech.helpers.length + mech.hand.length, how: "自己编路径正则的路由表助手 (签名 (method: string, path: string, ...), 附近有 new RegExp) 种数 (只包一层 route() 的记 wrappers), 加手写正则或常量比较分发 (new RegExp(`^${PATH_..}`), pathname === PATH_, new Set([PATH_..])) 处数", helpers: mech.helpers.length, wrappers: mech.wrappers.map((h) => `${h.file}:${h.line}`), handDispatch: mech.hand.length, objShapeFiles: mech.shapes.length, items: [...mech.helpers, ...mech.hand].map((h) => `${h.file}:${h.line}`) },
      agentNotRunOp: agentRouteMetric(repo, routes),
      twins: { value: twins.split.length, how: "/api/v1/ctx/<后缀> 与 /api/v1/chats/{群}/<后缀> 方法相同, 后缀模板相同的成对路由里, 两边处理函数不是同一个的对数 (同一文件挂同一个处理函数, 只换鉴权适配器的算共用, 记 shared)", pairs: twins.split.length + twins.shared.length, shared: twins.shared, items: twins.split },
    },
    notes: unresolved.length ? [`routes: ${unresolved.length} 条路由路径没解析出来, 记作 ?常量名`] : [],
  };
}
