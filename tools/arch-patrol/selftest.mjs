// arch-patrol 的规则自测: node tools/arch-patrol.mjs --self-test 调用; 每条规则一个小样本, 改规则先改这里看它失败
import { agentMetrics, productHits } from "./agent.mjs";
import { aopMetrics, corePoints, grantKeys, opPoints, topKeys } from "./aop.mjs";
import { docCalls, docPaths, docsMetrics, relPath, UPSTREAM_MARK } from "./docs.mjs";
import { dupMetrics, ownedBy } from "./dup.mjs";
import { pluginMatrix, sizeMetrics } from "./plugins.mjs";
import { pollMetrics, webPollAt } from "./poll.mjs";
import { diff, summary } from "./report.mjs";
import { blankComments, evalNum, Repo } from "./repo.mjs";
import { matches, relayPaths, routeMetrics, twinsOf } from "./routes.mjs";
import { agentRouteMetric } from "./routes-op.mjs";
import { androidCallerPaths, collectConsts, handlerOf, resolveAll, resolveExpr, tsCallerPaths } from "./routes-scan.mjs";

const mem = (o) => new Repo("", new Map(Object.entries(o)));
const AOP_SRC = 'export const AOP_POINTS = {\n  // 注释 "x.y": 不算\n  "agent.a.b": { core: "core:x { y }" },\n  "push.decide": {\n    run: "server",\n  },\n};\n';
const GRANT_SRC = 'export type GrantPoints = {\n  "agent.a.b": { in: {}; out: {} };\n  "agent.c.d": { in: { x: { y: 1 } }; out: {} };\n};\n';
const DESIGN = "## 4. 服务端切点\n\n| 切点 | 入参 | 同步 | 现在 | 期 |\n| --- | --- | --- | --- | --- |\n| `push.decide` | a | 是 | b | P2 |\n| `vcs.pr.comment` | a | 否 | b | 已登记 |\n| `sched.tick` | a | 否 | b | P3 |\n\n## 8. 分期\n\n| 期 | 做什么 |\n| --- | --- |\n| P4 | `ui.msg.actions` `msg.forward` |\n";

const tree = mem({
  "protocol/src/v1/mapping.ts": 'export const MANUAL_PRODUCTS = ["hark"];\nexport const sessionViaOf = (p) => (MANUAL_PRODUCTS.includes(p) ? "manual" : "gateway");\n',
  "protocol/src/v1/aop.ts": AOP_SRC,
  "protocol/src/v1/paths.ts": 'export const PATH_A = "/api/v1/a";\nexport const PATH_B = "/api/v1/b/{id}";\nexport const PATH_CHAT_MSG = "/api/v1/chats/{channel}/messages";\nexport const PATH_CTX_MSG = "/api/v1/ctx/messages";\nexport const TODO_PLUGIN = "hengxin666.todo";\nexport const POLL_MS = 2_000;\n',
  "protocol/src/v1/ops-agent.ts": 'import { COST_POLL } from "./ops-def";\nrow("ask", { cost: COST_POLL });\n',
  "server/src/ctx/grant-points.ts": GRANT_SRC,
  "server/src/hx/session.ts": 'import { sessionViaOf } from "@p";\n// sessionViaOf(x) 注释里不算\nif (sessionViaOf(g.product) === "manual") go();\nconst s = "x";\nif (s.via === "gateway") x();\n',
  "server/src/hx/session.test.ts": 'if (sessionViaOf(g.product) === "manual") go();\n',
  "server/src/api.ts": 'route(GET, PATH_A, ROOM, h);\nroute(POST, PATH_B, ROOM, h);\nroute(GET, PATH_CHAT_MSG, ROOM, h);\nroute(GET, PATH_CTX_MSG, ROOM, ctxH);\nconst x = sql("SELECT * FROM pragma_table_info(?)");\n',
  "server/src/core.ts": "export function route(method: string, path: string, need: Need, handler: Handler): Route {\n  const re = new RegExp(`^${path}$`);\n}\n",
  "server/src/hub.ts": 'import { TODO_PLUGIN } from "@p";\nl2a.get(TODO_PLUGIN);\n',
  "server/src/todo/plugin.ts": 'import { TODO_PLUGIN } from "@p";\nconst v = { everySec: 30 };\nsql("INSERT OR REPLACE INTO t VALUES (1)");\n',
  "client/web/src/ui/chat/Del.tsx": 'if (kind === "local") toast("本机删除");\n',
  "client/web/src/ui/chat/Connect.tsx": 'import type { AgentKind } from "@p";\nif (kind === "cloud-poll") a();\nimport { PATH_A } from "@p";\napi(PATH_A);\n',
  "client/web/src/ui/Poll.tsx": "const POLL_MS = 5 * 1_000;\nsetInterval(load, POLL_MS);\nsetInterval(() => setNow(Date.now()), POLL_MS);\nconst t = setTimeout(load, POLL_MS);\ntimer = setTimeout(pull, POLL_MS);\n",
  "client/web/src/ui/todo/Board.tsx": 'import { TODO_PLUGIN } from "@p";\nopen(TODO_PLUGIN);\n',
  "client/android/app/src/main/java/a/ui/Kinds.kt": "val cloud = bot.kind == AgentKind.CLOUD_USER\nprivate const val P = \"api/v1/chats\"\nprivate const val Q = \"api/v1/chats\"\n",
  "cli/src/watch.mjs": 'const ws = new WebSocket(url);\nconst startPolling = () => {};\nexport const PATH_X = "/api/v1/a";\n',
  "server/src/legacy.ts": "export const a = 1;\n",
  "server/src/big.ts": "x\n".repeat(501),
  "docs/design/aop.md": DESIGN,
  "tools/aop-ratchet.json": JSON.stringify({ calls: { fires: { "a.ts": 2, "b.ts": 1 }, 固定路由: { "c.ts": 3 } }, registered: { "x.ts": "写死: 理由", "y.ts": "push.decide" } }),
  "plugins/index.json": JSON.stringify({ plugins: [{ id: "hengxin666.todo", manifest: { shares: [{ type: "area" }], contributes: { views: [{ id: "v" }] } } }] }),
});

// 登记表按域拆在 aop-points-*.ts (#1168): aop.ts 只展开合并, 键从拆出的块里数
const parts = mem({
  "protocol/src/v1/aop.ts": "export const AOP_POINTS = { ...AOP_POINTS_A } as const;\n",
  "protocol/src/v1/aop-points-a.ts": 'export const AOP_POINTS_A = {\n  "agent.a.b": {},\n  "agent.c.d": {\n    run: "server",\n  },\n};\n',
  "server/src/ctx/grant-points.ts": GRANT_SRC,
});

// Agent 路由经 runOp (#1168 第 2 块): ops-agent 有 http 的 op, 路由条目同一行带 op id (字面量或同文件常量), 仓里有 runOp
const OPS_SRC = 'grant("me", "看", TOKEN, { cli: "x", http: "GET /api/v1/ctx/me" }),\nmsg("send", "发", SEND, { cli: "y", http: "POST /api/v1/ctx/send" }),\npatrol("next", "一轮", KEY, { cli: "z", http: "GET /api/v1/chat-agent/next?wait=1" }),\npatrol("read", "读", KEY, { cli: "w", http: "GET /api/v1/chats/{channel}/messages" }),\n';
const opRoutes = [
  { method: "GET", path: "/api/v1/ctx/me", file: "server/src/ctx/route.ts", line: 1 },
  { method: "POST", path: "/api/v1/ctx/send", file: "server/src/ctx/route.ts", line: 2 },
  { method: "GET", path: "/api/v1/chat-agent/next", file: "server/src/next.ts", line: 2 },
  { method: "GET", path: "/api/v1/chats/{channel}/messages", file: "server/src/chats.ts", line: 1 },
];
const opTree = (runOp) => mem({
  "protocol/src/v1/ops-agent.ts": OPS_SRC,
  "server/src/ctx/route.ts": 'r(GET, PATH_CTX_ME, "grant.me", me),\nr(POST, PATH_CTX_SEND, send),\n',
  "server/src/next.ts": 'const OP_NEXT = "patrol.next";\nroute(GET, PATH_AGENT_NEXT, KEY, viaOp(OP_NEXT, next)),\n',
  "server/src/chats.ts": "route(GET, PATH_CHAT_MSG, ROOM, h),\n",
  "server/src/aop/op.ts": runOp ? "export function runOp(core, op, input, impl) {}\n" : "",
});
const OP_PARTS = mem({
  "protocol/src/v1/aop.ts": "export const AOP_POINTS = { ...AOP_POINTS_A } as const;\n",
  "protocol/src/v1/aop-points-a.ts": 'export const AOP_POINTS_A = {\n  "agent.a.b": {},\n};\n',
  "protocol/src/v1/aop-points-op.ts": 'export const AOP_OP_POINTS = {\n  "op.*.run": {},\n};\n',
  "server/src/ctx/grant-points.ts": 'export type GrantPoints = {\n  "agent.a.b": { in: {}; out: {} };\n  [op: AopOpPoint]: { in: {}; out: {} };\n};\n',
});

// #1911: hxoad 读副本路由不算断链, 仓外入口不算死接口, 生成物不算产品分支
const RELAY = mem({
  "protocol/src/v1/r.ts": 'export const API_V1 = "/api/v1";\nexport const CTX_RELAY_PREFIX = "/v1/aioa";\nexport const CTX_RELAY_OPS = `${CTX_RELAY_PREFIX}/ctx/ops`;\nexport const PATH_CTX = `${API_V1}/ctx`;\nexport const PATH_CTX_OVERVIEW_TOKEN = `${API_V1}/ctx/overview/token`;\n',
  "server/src/api.ts": "route(GET, PATH_CTX, ROOM, h);\nroute(GET, PATH_CTX_OVERVIEW_TOKEN, ROOM, h);\n",
  "cli/src/w.mjs": "const OPS = `${PATH_CTX}/ops`;\nawait get(`${PATH_CTX}/nope`);\n",
});
const GEN = mem({ "cli/src/a.gen.mjs": 'if (sessionViaOf(p) === "manual") go();\n', "cli/src/b.mjs": 'if (sessionViaOf(p) === "manual") go();\n' });
const KT_WRAP_SRC = {
  "client/android/app/src/main/java/a/CtxApi.kt": 'private const val API = ApiPaths.API_V1\nclass CtxApi {\n  private suspend fun call(m: String, segs: List<String>) = Api.call(c, m, listOf(API) + segs)\n  fun st(ch: String, seq: Long) = call(GET, listOf(Ctx.SEG_CHATS, ch, com.x.proto.MentionDeliveries.SEG, seq.toString()))\n}\n',
  "client/android/app/src/main/java/a/Media.kt": 'internal const val CA_PATH = ApiPaths.PATH_CLOUD_AGENT\nfun u(g: String) = "/$CA_PATH/gateways/${enc(g)}/media?ref=${enc(g)}"\n',
  "client/android/app/src/main/java/a/Ctx.kt": 'object Ctx {\n  const val SEG_CHATS = "chats"\n}\nobject Other {\n  const val SEG = "other"\n}\n',
  "client/android/app/src/main/java/a/Mentions.kt": 'object MentionDeliveries {\n  const val SEG = "mentions"\n}\n',
  "client/android/app/src/proto/kotlin/com/hengxin/aioa/proto/ApiPaths.kt": 'object ApiPaths {\n    const val API_V1 = "api/v1"\n    const val PATH_CLOUD_AGENT = "api/v1/cloud-agent"\n}\n',
};

export function selfTest() {
  const agent = agentMetrics(tree);
  const aop = aopMetrics(tree).metrics;
  const poll = pollMetrics(tree).metrics;
  const routes = routeMetrics(tree).metrics;
  const dup = dupMetrics(tree).metrics;
  const size = sizeMetrics(tree);
  const plug = pluginMatrix(tree).metric.rows["hengxin666.todo"];
  const pollLines = tree.code("client/web/src/ui/Poll.tsx").split("\n");
  const before = { meta: { generatedAt: "a" }, metrics: { routes: { dead: { value: 5 } }, aop: { contracted: { value: 3 } } }, notes: [] };
  const after = { meta: { generatedAt: "b" }, metrics: { routes: { dead: { value: 3 } }, aop: { contracted: { value: 2 } } }, notes: [] };
  const d = diff(before, after);
  return [
    ["去注释保留行号", blankComments("a // b\n/* c\nd */ e").split("\n").length === 3],
    ["去注释不动字符串里的 //", blankComments('const u = "https://x"; // y').includes('"https://x"')],
    ["去注释不把正则里的引号当字符串", blankComments('const r = /"[^"]*"/; // c\nx').trim().endsWith("x") && !blankComments('const r = /"[^"]*"/; // c\nx').includes("// c")],
    ["产品分支: 调用与 via 比较都数, 注释, import, 定义行, 测试不数", productHits(tree).length === 2 && agent.productBranches.items.join() === "server/src/hx/session.ts:3,server/src/hx/session.ts:5"],
    ["种类分支: 本机删除的 local 不算, 看得到种类的文件算, 安卓 main 算", agent.kindBranches.value === 2 && agent.kindBranches.byPart.android === 1],
    ["种类分支: 函数返回的种类与种类名比较也算, 读能力字段不算", agentMetrics(mem({
      "protocol/src/v1/ctx.ts": "", "protocol/src/v1/agent-gui.ts": "",
      "client/web/src/x.tsx": 'import type { AgentKind } from "p";\nif (kindOfSlot(c.slot) === "cloud-poll") a();\nif (keyKind(kindOfSlot(c.slot))) b();\n',
    })).kindBranches.value === 1],
    ["种类分支: 存进常量再比 (两边任一边) 也算并单列 viaAlias, 种类名写左边也算, 常量只赋值不算", ((m) => m.value === 4 && m.viaAlias === 2 && [...m.items].sort().join() === "server/src/a.ts:3,server/src/a.ts:4,server/src/a.ts:6,server/src/b.ts:2")(agentMetrics(mem({
      "protocol/src/v1/ctx.ts": "", "protocol/src/v1/agent-gui.ts": "",
      "server/src/a.ts": 'const BRIDGE_KIND = "cloud-user";\nconst MAPPED: TokenAgentKind = "cloud-user";\nif (g.kind === BRIDGE_KIND) a();\nif (MAPPED !== x.req.kind) b();\nissue({ kind: BRIDGE_KIND });\nif ("cloud-poll" === g.kind) c();\n',
      "server/src/b.ts": 'import type { AgentKind } from "p";\nif (g.kind !== "local") d();\nif (AGENT_KIND_CAPS[g.kind].bridged) e();\n',
    })).kindBranches)],
    ["没有 AgentAdapter 时为 0", agent.adapterRegistry.value === 0],
    ["按模型/公司名与安卓产品写死 (schema 4): 协议产品表的名字比较算, other/custom 与适配器子类不算, 安卓定义行不算", ((m) => m.value === 3 && m.byName === 1 && m.android === 2 && m.inAdapters === 1 && [...m.items].sort().join() === "client/android/app/src/main/java/C.kt:1,client/android/app/src/proto/W.kt:2,client/web/src/a.tsx:2")(agentMetrics(mem({
      "protocol/src/v1/ctx.ts": 'export const CTX_PRODUCTS = ["claude", "codex", "other"] as const;\n',
      "protocol/src/v1/agent-gui.ts": 'export const AG_INSTANCE_KINDS = ["claude", "custom"] as const;\n',
      "client/web/src/a.tsx": 'if (inst.kind === "custom") a();\nif (inst?.kind === "claude") b();\nif (x.kind === "other") c();\n',
      "client/android/app/src/proto/W.kt": 'val MANUAL_PRODUCTS = setOf("hark")\nfun f(a: A) = if (a.p in MANUAL_PRODUCTS) 1 else 2\nfun isManual(a: A) = true\n',
      "client/android/app/src/proto/H.kt": 'class HarkAgentAdapter : AgentAdapter() {\n  override fun bare(id: String) = id.removePrefix("hark_")\n}\n',
      "client/android/app/src/main/java/C.kt": 'val ids = page.map { it.id.removePrefix("hark_") }\n',
    })).productBranches)],
    ["登记表只认第一层键, 嵌套与注释不算", topKeys(AOP_SRC).join() === "agent.a.b,push.decide"],
    ["GrantPoints 并进来的具名类型按 import 找到定义文件, 键都算", ((f) => grantKeys((p) => f[p]).join() === "agent.a.b,agent.turn.load,store.ev.get")({ "server/src/ctx/grant-points.ts": 'import type { TurnPoints } from "./turn-store";\nimport type { EvPoints } from "../store-ev";\nexport type GrantPoints = TurnPoints & EvPoints & {\n  "agent.a.b": { in: {}; out: {} };\n};\n', "server/src/ctx/turn-store.ts": 'export type TurnPoints = {\n  "agent.turn.load": { in: {}; out: {} };\n};\n', "server/src/store-ev.ts": 'export type EvPoints = {\n  "store.ev.get": { in: {}; out: {} };\n};\n' })],
    ["拆出去的登记表块也算契约", ((m) => m.points.value === 2 && m.contracted.value === 2 && !m.contracted.missing.length)(aopMetrics(parts).metrics)],
    ["op 模板切点: AOP_OP_POINTS 的 op.*.run 算契约, GrantPoints 的模板索引算服务端", ((m) => opPoints(OP_PARTS).server && m.points.value === 2 && m.contracted.value === 2 && m.points.server === 2)(aopMetrics(OP_PARTS).metrics)],
    ["Agent 路由: 带 op id (字面量或同文件常量) 且有 runOp 的不算, 没带的算, 人用的路由不算", ((m) => m.value === 1 && m.agentRoutes === 3 && m.items[0].startsWith("POST /api/v1/ctx/send"))(agentRouteMetric(opTree(true), opRoutes))],
    ["Agent 路由: 仓里没有 runOp 时都算", agentRouteMetric(opTree(false), opRoutes).value === 3],
    ["切点并集与契约数", aop.points.value === 3 && aop.contracted.value === 2 && aop.contracted.missing.join() === "agent.c.d"],
    ["核心切点: 第 4 节 P1-P4 加第 8 节 ui.*, 已登记的不算", corePoints(DESIGN).join() === "push.decide,sched.tick,ui.msg.actions"],
    ["核心切点在代码里出现才算已迁", aop.coreMigrated.value === 1 && aop.coreMigrated.items[0] === "push.decide"],
    ["棘轮直调求和与写死登记数", aop.ratchetDirect.value === 6 && aop.ratchetDirect.registeredHard === 1],
    ["数字常量表达式", evalNum("5 * 60_000") === 300000 && evalNum("MIN * 2", { MIN: 60 }) === 120 && evalNum("foo()") === null],
    ["Web 轮询: 取数的 setInterval 与自循环 setTimeout 算, 时钟与防抖不算", poll.web.value === 2 && poll.web.items.every((i) => i.endsWith("5000ms"))],
    ["多行 setInterval 回调调本文件 async 函数也算", webPollAt(["setInterval(() => {", "  void check();", "}, POLL_MS);"], 0, "async function check() {}") === "POLL_MS" && webPollAt(["setInterval(() => {", "  check();", "}, X);"], 0, "") === null],
    ["自循环判定不误伤防抖", webPollAt(pollLines, 3) === null && webPollAt(pollLines, 4) === "POLL_MS"],
    ["CLI 等待类: ops 的 COST_POLL 与回退轮询函数", poll.cliWaitOps.value === 2 && poll.cliWaitOps.opsPoll === 1 && poll.cliWaitOps.fallbacks === 1],
    ["插件 everySec 数服务端用法", poll.pluginEverySec.value === 1],
    ["路由模板匹配: 段变量, 粘连变量", matches("/api/v1/chats/{channel}/messages", "/api/v1/chats/{x}/messages") && matches("/api/v1/a/{id}/close", "/api/v1/a{x}/close") && !matches("/api/v1/a", "/api/v1/b")],
    ["安卓段拼接: 别处 val x: String = 空串不当路径段, ApiPaths 别名能解析", androidCallerPaths(mem({
      "client/android/app/src/main/java/A.kt": 'data class K(val id: String = "")\nobject A {\n  private const val CHATS = ApiPaths.PATH_CHATS\n  fun rm(c: String, id: String) = call(DELETE, listOf(CHATS, c, "todos-ext", id))\n}\n',
      "client/android/app/src/proto/kotlin/com/hengxin/aioa/proto/ApiPaths.kt": 'object ApiPaths {\n    const val PATH_CHATS = "api/v1/chats"\n}\n',
      "client/android/app/src/main/java/com/hengxin/aioa/Constants.kt": "object Constants {}\n",
    })).has("/api/v1/chats/{x}/todos-ext/{x}")],
    ["零参箭头拼的路径: ${room()}/messages 代入箭头的模板", (() => {
      const c = tsCallerPaths(mem({ "tools/e2e-x.mjs": 'const ROOMS = `${V1}/ctx/rooms`;\nconst room = () => `${ROOMS}/${enc(G)}`;\nawait api("POST", `${room()}/messages`, {});\n' }), ["tools/e2e-x.mjs"], { V1: "/api/v1", ROOMS: "/api/v1/ctx/rooms" });
      return c.has("/api/v1/ctx/rooms/{x}/messages") && c.get("/api/v1/ctx/rooms/{x}/messages")[0] === "tools/e2e-x.mjs:3";
    })()],
    ["常量别名: const A = B; 取 B 的值", resolveAll(collectConsts(mem({ "p.ts": 'export const B = "/api/v1/b";\nexport const A = B;\nexport const C = B.length;\n' }), ["p.ts"])).A === "/api/v1/b" && !("C" in resolveAll(collectConsts(mem({ "p.ts": 'export const B = "/api/v1/b";\nexport const C = B.length;\n' }), ["p.ts"])))],
    ["文档路径: 占位, 查询参数, 可选段, 末尾 /... 前缀", docPaths("/api/v1/ctx/agents[?quota=1][&pick=1]").join() === "/api/v1/ctx/agents" && docPaths("/api/v1/sources[/{id}]").join() === "/api/v1/sources,/api/v1/sources/{x}" && docPaths("/api/v1/x/{群}/y/<号>`").join() === "/api/v1/x/{x}/y/{x}" && docPaths("/api/v1/hooks/github/...").join() === "/api/v1/hooks/github/{x}"],
    ["简写 .../x 接上一条: 首段重合处接上, 单个字面段换末段, 其余接后面", relPath("/api/v1/chats/{x}/agents", "/agents/{keyId}/rotate") === "/api/v1/chats/{x}/agents/{keyId}/rotate" && relPath("/api/v1/s/{x}/accept", "/decline") === "/api/v1/s/{x}/decline" && relPath("/api/v1/gh/issues/{x}/{x}", "/{number}/sub") === "/api/v1/gh/issues/{x}/{x}/{number}/sub"],
    ["文档写法: 多个方法拆开, 未实现小节标 draft", ((c) => c.length === 3 && c[0].method === "GET" && c[1].method === "PATCH" && !c[0].draft && c[2].draft)(docCalls("## 1\n`GET|PATCH /api/v1/a`\n## 2 (未实现)\n- `POST /api/v1/zz`\n"))],
    ["文档对照: 方法不对算对不上, 上游标记的整篇不算, 没提到的路由算没文档", ((m) => m.apiStale.value === 1 && m.apiStale.items[0].startsWith("DELETE /api/v1/a docs/api/x.md:2") && m.apiUndocumented.items.some((i) => i.startsWith("POST /api/v1/b/{id}")) && !m.apiUndocumented.items.some((i) => i.startsWith("GET /api/v1/a ")))(docsMetrics(mem({ ...Object.fromEntries(tree.all.map((f) => [f, tree.read(f)])), "docs/api/x.md": "- `GET /api/v1/a`\n- `DELETE /api/v1/a`\n", "docs/features/up.md": `${UPSTREAM_MARK}\n\`GET /api/v1/nope\`\n` })).metrics)],
    ["常量模板解析", resolveExpr("`${API}/x`", { API: "/api/v1" }) === "/api/v1/x" && resolveExpr("`${NOPE}/x`", {}, true) === null],
    ["路由: 有调用方的不算死接口, 没有的算", routes.total.value === 19 && routes.dead.items.some((i) => i.startsWith("POST /api/v1/b/{id}")) && !routes.dead.items.some((i) => i.startsWith("GET /api/v1/a "))],
    ["写死分发的入口不算死接口", routes.dead.external.length > 0 && !routes.dead.items.some((i) => i.includes(":0"))],
    ["路由助手按自己编正则数, 群/ctx 双份成对", routes.mechanisms.helpers === 1 && routes.twins.value === 1],
    ["群/ctx 成对: 同一文件挂同一个处理函数 (只换适配器) 算共用, 不同函数或不同文件算两份", (() => {
      const at = (method, path, file, line) => ({ method, path, file, line: 1, run: handlerOf(line) });
      const t = twinsOf([
        at("GET", "/api/v1/chats/{c}/topics", "t.ts", "route(GET, P, ROOM, viaChat(list)),"),
        at("GET", "/api/v1/ctx/topics", "t.ts", '{ method: GET, path: Q, op: "topic.list", run: viaCtx(list) },'),
        at("PUT", "/api/v1/chats/{c}/pins/{s}", "p.ts", "route(PUT, P, ROOM, (c) => userSet(c, true)),"),
        at("PUT", "/api/v1/ctx/pins/{s}", "p.ts", '{ method: PUT, path: Q, op: "msg.pin", run: (c) => ctxSet(c, true) },'),
        at("GET", "/api/v1/chats/{c}/x", "a.ts", "route(GET, P, ROOM, list),"),
        at("GET", "/api/v1/ctx/x", "b.ts", 'r(GET, Q, "read.x", list),'),
      ]);
      return t.shared.length === 1 && t.split.length === 2 && t.shared[0].includes("list");
    })()],
    ["读副本路由: 对得上 CTX_RELAY_* (/v1/aioa 换成 /api/v1) 的单列 relay, 其余照算断链", ((b) => relayPaths({ API_V1: "/api/v1", CTX_RELAY_PREFIX: "/v1/aioa", CTX_RELAY_OPS: "/v1/aioa/ctx/ops", CTX_RELAY_TTL_S: "1" }).join() === "/api/v1/ctx/ops" && b.value === 1 && b.items[0].includes("/ctx/nope") && b.relay.length === 1 && b.relay[0].includes("/ctx/ops"))(routeMetrics(RELAY).metrics.broken)],
    ["仓外入口 (线上计量有调用) 不算死接口", ((d) => d.external.some((i) => i.includes("/ctx/overview/token")) && !d.items.some((i) => i.includes("/ctx/overview/token")))(routeMetrics(RELAY).metrics.dead)],
    ["安卓: listOf(API) + segs 包装补前缀, 全限定对象常量, seq.toString() 段, \"/$CA_PATH/..?q\" 字面量去查询串", ((c) => c.has("/api/v1/chats/{x}/mentions/{x}") && c.has("/api/v1/cloud-agent/gateways/{x}/media"))(androidCallerPaths(mem({ ...KT_WRAP_SRC })))],
    ["产品分支: 生成物 (.gen.) 是副本不算", agentMetrics(GEN).productBranches.items.join() === "cli/src/b.mjs:1"],
    ["CLI WS 文件, legacy 文件, 加列, 路径常量", dup.cliWebSockets.value === 1 && dup.legacyFiles.value === 1 && dup.pragmaTableInfo.value === 1 && dup.pathConstCopies.cli === 1 && dup.pathConstCopies.android === 2 && dup.pathConstCopies.androidRepeatedValues === 1],
    ["内核点名插件: 插件自有目录不算", dup.kernelPluginIdFiles.items.join() === "server/src/hub.ts" && ownedBy("server/src/plugins/todo-svc.ts", ["todo"])],
    ["超 500 行", size.over500.value === 1 && size.over500.items[0] === "server/src/big.ts 501"],
    ["插件矩阵: views, 客户端点名, everySec, OR REPLACE, 共享", plug.views === 1 && plug.clientRefFiles === 1 && plug.clientDirFiles === 1 && plug.everySec === 1 && plug.insertOrReplace === 1 && plug.shares && !plug.actions],
    ["对比按方向标变好变差", d.includes("-2 变好") && d.includes("-1 变差")],
    ["摘要能画出来", summary({ meta: { schema: 1, generatedAt: "x", files: 1, listing: "内存" }, metrics: { agent }, notes: ["n"] }).includes("productBranches")],
  ];
}
