// 巡检尺子的输出: 中文表格摘要, 两轮 JSON 的逐项对比
// 每个指标越小越好还是越大越好: 对比时据此标 "变好 / 变差"
export const LABELS = {
  "agent.productBranches": ["按产品 (Hark) 写死分支", "down"],
  "agent.kindBranches": ["按 Agent 种类写死分支", "down"],
  "agent.adapterRegistry": ["按产品多态的 AgentAdapter 类型", "up"],
  "aop.points": ["切点总数", "up"],
  "aop.contracted": ["带协议契约的切点", "up"],
  "aop.runCalls": ["aop.run 调用", "up"],
  "aop.coreMigrated": ["设计核心切点已迁", "up"],
  "aop.ratchetDirect": ["棘轮直调总数", "down"],
  "poll.cliWaitOps": ["CLI 等待类轮询与回退", "down"],
  "poll.web": ["Web 网络轮询点", "down"],
  "poll.android": ["安卓轮询点 (粗计)", "down"],
  "poll.pluginEverySec": ["插件 everySec 定时重取", "down"],
  "poll.serverAlarmUpstream": ["服务端盯上游的闹钟与 cron", "down"],
  "routes.total": ["服务端路由", "flat"],
  "routes.dead": ["零调用方的死接口", "down"],
  "routes.e2eOnly": ["只有 e2e 调用的接口", "down"],
  "routes.broken": ["断链 (调用方有服务端无)", "down"],
  "routes.mechanisms": ["路由机制 (助手 + 手写分发)", "down"],
  "routes.twins": ["群侧 / ctx 侧双份路由", "down"],
  "routes.agentNotRunOp": ["Agent 路由不经 runOp", "down"],
  "docs.apiStale": ["文档写了服务端没有的接口", "down"],
  "docs.apiUndocumented": ["没有任何文档提到的接口", "down"],
  "dup.cliWebSockets": ["CLI 各写一套 WS 的文件", "down"],
  "dup.legacyFiles": ["legacy / compat / 迁移文件", "down"],
  "dup.pathConstCopies": ["CLI + 安卓手抄路径常量", "down"],
  "dup.pragmaTableInfo": ["pragma_table_info 加列", "down"],
  "dup.kernelPluginIdFiles": ["内核点名插件 id 的文件", "down"],
  "size.over500": ["超 500 行文件", "down"],
  "size.near500": ["451-500 行文件", "down"],
  "plugins.matrix": ["官方插件", "flat"],
};
const EXTRA = {
  "agent.productBranches": (m) => part(m.byPart),
  "agent.kindBranches": (m) => `${part(m.byPart)}; 安卓 pages/proto 另有 ${m.androidPagesProto}`,
  "aop.points": (m) => `协议 ${m.contract}, 服务端 ${m.server}, CLI ${m.cli}`,
  "aop.contracted": (m) => (m.ratio == null ? "" : `${Math.round(m.ratio * 100)}%`),
  "aop.coreMigrated": (m) => `共 ${m.total}`,
  "aop.ratchetDirect": (m) => `${m.names} 个名字; 最多 ${m.top.slice(0, 3).join(", ")}`,
  "poll.cliWaitOps": (m) => `ops 轮询 ${m.opsPoll} / 推 ${m.opsPush}; 回退 ${m.fallbacks}`,
  "poll.web": (m) => `<30 秒的 ${m.under30s}`,
  "routes.total": (m) => `${m.files} 个文件; 未解析 ${m.unresolved.length}`,
  "routes.dead": (m) => `原始 ${m.raw}, 外部入口 ${m.external.length}, 人工核过 ${m.knownCallers.length}`,
  "routes.e2eOnly": (m) => `只有 tools 调用 ${m.toolsOnly}`,
  "routes.mechanisms": (m) => `助手 ${m.helpers} + 手写 ${m.handDispatch}; 包装 ${m.wrappers.length}`,
  "routes.agentNotRunOp": (m) => `Agent 路由共 ${m.agentRoutes}`,
  "docs.apiStale": (m) => `${m.docs} 篇文档, ${m.calls} 处 方法+路径`,
  "docs.apiUndocumented": (m) => `/api 路由共 ${m.routes}`,
  "dup.pathConstCopies": (m) => `CLI ${m.cli} (同协议 ${m.cliSameAsProtocol}), 安卓 ${m.android} (同协议 ${m.androidSameAsProtocol}, 重复值 ${m.androidRepeatedValues})`,
  "dup.pragmaTableInfo": (m) => `${m.files} 个文件`,
  "plugins.matrix": (m) => `Agent 可见 ${m.agentVisible}; 只经 views 且客户端不点名 ${m.viewsOnly}`,
};
const part = (o = {}) => Object.entries(o).map(([k, v]) => `${k} ${v}`).join(", ");

/** 把 { group: { key: metric } } 摊平成 [["group.key", metric]]。 */
export const flat = (report) => Object.entries(report.metrics ?? {}).flatMap(([g, ms]) => Object.entries(ms).map(([k, m]) => [`${g}.${k}`, m]));

const width = (s) => [...String(s)].reduce((a, c) => a + (/[\u1100-\uffff]/.test(c) ? 2 : 1), 0);
const pad = (s, n) => String(s) + " ".repeat(Math.max(0, n - width(s)));

function table(rows) {
  const w = rows[0].map((_, i) => Math.max(...rows.map((r) => width(r[i]))));
  return rows.map((r) => r.map((c, i) => (i === r.length - 1 ? String(c) : pad(c, w[i]))).join("  ")).join("\n");
}

export function summary(report) {
  const out = [`架构巡检 (schema ${report.meta.schema}) ${report.meta.generatedAt}  HEAD ${report.meta.gitHead ?? "无"}  文件 ${report.meta.files} (${report.meta.listing})`, ""];
  const rows = [["指标", "值", "补充"]];
  for (const [key, m] of flat(report)) {
    const label = LABELS[key]?.[0] ?? key;
    let extra = "";
    try {
      extra = m && EXTRA[key] ? EXTRA[key](m) : "";
    } catch {}
    rows.push([`${key} ${label}`, m?.value ?? "null", extra]);
  }
  out.push(table(rows));
  const pm = report.metrics.plugins?.matrix;
  if (pm?.rows) {
    out.push("", "插件矩阵:");
    const yes = (b) => (b ? "有" : "-");
    const prow = [["插件", "views", "客户端点名", "专属目录", "everySec", "OR REPLACE", "共享", "CLI", "actions"]];
    for (const [id, r] of Object.entries(pm.rows)) prow.push([id, r.views, r.clientRefFiles, r.clientDirFiles, r.everySec, r.insertOrReplace, yes(r.shares), yes(r.cli), yes(r.actions)]);
    out.push(table(prow));
  }
  if (report.notes.length) out.push("", "说明:", ...report.notes.map((n) => `- ${n}`));
  return out.join("\n");
}

/** 两轮对比: 每个指标 改前 → 改后, 按 LABELS 的方向标 变好 / 变差 / 不变。 */
export function diff(before, after) {
  const was = new Map(flat(before));
  const rows = [["指标", "改前", "改后", "变化"]];
  const keys = [...new Set([...was.keys(), ...flat(after).map(([k]) => k)])];
  const now = new Map(flat(after));
  let better = 0;
  let worse = 0;
  for (const k of keys) {
    const a = was.get(k)?.value ?? null;
    const b = now.get(k)?.value ?? null;
    const dir = LABELS[k]?.[1] ?? "flat";
    let mark = "不变";
    if (a === null || b === null) mark = a === b ? "都没测出" : a === null ? "新测出" : "测不出了";
    else if (a !== b) {
      const good = dir === "flat" ? null : (b < a) === (dir === "down");
      mark = `${b > a ? "+" : ""}${b - a} ${good === null ? "变了" : good ? "变好" : "变差"}`;
      if (good === true) better++;
      if (good === false) worse++;
    }
    rows.push([`${k} ${LABELS[k]?.[0] ?? ""}`.trim(), a ?? "null", b ?? "null", mark]);
  }
  const head = `对比: ${before.meta?.generatedAt ?? "?"} (${before.meta?.gitHead ?? "?"}) → ${after.meta?.generatedAt ?? "?"} (${after.meta?.gitHead ?? "?"})`;
  return `${head}\n\n${table(rows)}\n\n变好 ${better} 项, 变差 ${worse} 项`;
}
