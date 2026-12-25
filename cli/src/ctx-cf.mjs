// hxaioa ctx cf (#1106): 调度方自己拿 CF 计量, 不用主人登录截图
// 接口见 protocol/src/v1/cf-usage.ts (服务端 server/src/ctx/cf.ts):
//   GET /api/v1/ctx/cf[?prev=1]   要 read, 回 { prev, usage?: {items:[{key,label,used,limit,unit,by?}]}, usageError?, sql?: {day,wakes,entries,rowsRead,rowsWritten,rows:[{entry,stmt,n,r,w}]} }
// 只在跑命令时查一次 (服务端用量缓存 10 分钟), 不轮询
import { ApiError } from "./http.mjs";
import { PATH_CTX_CF as PATH_CF } from "./paths.gen.mjs";

// 来源 protocol/src/v1/cf-usage.ts PATH_CTX_CF / CTX_CF_PREV_Q
export { PATH_CF };
const TOP_DEFAULT = 20;
const BY_TOP = 2;
const OTHER_TOP = 5;
const HINT = "用法: hxaioa ctx cf [--prev] [--top n] [--entry 入口关键词] [--json]";
const out = (s) => process.stdout.write(`${s.endsWith("\n") ? s : `${s}\n`}`);
const fmt = (n) => Math.round(n ?? 0).toLocaleString("en-US");
const pct = (used, limit) => (limit ? ` (${((used / limit) * 100).toFixed(1)}%)` : "");
const utc = (ms) => new Date(ms).toISOString().slice(0, 16).replace("T", " ");

function usageLines(r) {
  if (r.usageError) return [`用量: 查不到 (${r.usageError})`];
  if (!r.usage?.configured) return ["用量: 服务端没配 CF 令牌, 只有 SQL 计量"];
  const items = r.usage.items ?? [];
  const head = `用量 (全账号, ${r.usage.day} UTC 日${r.prev ? "" : `, 截至 ${utc(r.usage.at)} UTC`}):`;
  const line = (x) => `  ${x.label} ${fmt(x.used)} / ${fmt(x.limit)} ${x.unit}${pct(x.used, x.limit)}${x.by?.length ? `  主要: ${x.by.slice(0, BY_TOP).map((b) => `${b.name} ${fmt(b.used)}`).join(", ")}` : ""}`;
  return [head, ...items.map(line)];
}

const share = (x) => `${(x * 100).toFixed(1)}%`;
const secs = (ms) => (ms >= 10_000 ? `${fmt(ms / 1000)} s` : `${fmt(ms)} ms`);

// #1165: 计量 / 账单 的覆盖率, 再按 DO 对象逐个对
// #1387: 同窗口口径 (计量起点起的账单), 盲区逐项给量; 老服务端没有这些字段时退回全天口径
const STATUS = { metered: "已计量", capped: "超上限未取", "no-user": "无账号", failed: "取失败" };
const rwText = (x) => `读 ${fmt(x?.r)} 写 ${fmt(x?.w)}`;
// #1394: 账单与计量切在同一结算点; 账单没有 15 分钟桶 (day) 或还没结算到整点 (pending) 时不报同窗口数
const unsettledLine = (c) => {
  const u = c.unsettled ?? {};
  return `  未结算 (账单滞后, ${utc(c.settledAt)} UTC 之后): 计量 读 ${fmt(u.meterRead)} 写 ${fmt(u.meterWritten)}, 账单 读 ${fmt(u.billRead)} 写 ${fmt(u.billWritten)}`;
};
function modeLines(r, c) {
  if (c.mode === "day") return [`覆盖率: 只有全天口径 读 ${share(c.readAll ?? c.read)} 写 ${share(c.writeAll ?? c.write)} (${c.reason ?? "账单没有 15 分钟桶"}), 不报同窗口`];
  if (c.mode === "pending") return [`覆盖率: ${c.reason ?? "还没有已结算的整点"}`, `  窗口外 (计量起点前) ${rwText(c.outside)}`, unsettledLine(c)];
  const u = c.unsettled ?? {};
  return [
    `覆盖率 (同窗口 ${utc(c.window.since)} UTC 起, 账单结算到 ${utc(c.settledAt)} UTC): 读 ${share(c.read)} 写 ${share(c.write)}  (全天口径 读 ${share(c.readAll ?? 0)} 写 ${share(c.writeAll ?? 0)})`,
    `  已结算计量 读 ${fmt((r.sql?.rowsRead ?? 0) - (u.meterRead ?? 0))} 写 ${fmt((r.sql?.rowsWritten ?? 0) - (u.meterWritten ?? 0))} / 窗口内账单 读 ${fmt(c.billedRead)} 写 ${fmt(c.billedWritten)} (全天 读 ${fmt(c.billedReadAll)} 写 ${fmt(c.billedWrittenAll)})`,
    `  窗口外 (计量起点前) ${rwText(c.outside)}`,
    ...(r.prev ? [] : [unsettledLine(c)]),
    `  未计量对象 ${rwText(c.unmetered)}`,
    `  回收丢段 ${rwText(c.lost)}`,
    ...(c.perWake ? [`  唤醒底噪 每次唤醒约 ${rwText(c.perWake)}`] : []),
    ...explainLines(c.explain),
  ];
}
// #1396: 解释率 = (计量 + 估算) / 同窗口账单, 估算单列; 逐小时给残差的归属入口, 老服务端没有 explain 不打
function explainLines(x) {
  if (!x) return [];
  const top = (h) => (h.top?.length ? `; 大头 ${h.top.map((t) => `${t.entry} ${rwText(t)}`).join(", ")}` : "");
  return [
    `  解释率 (计量 + 估算) 读 ${share(x.read)} 写 ${share(x.write)}: 估算 唤醒底噪 ${rwText(x.estimate)}; 剩余盲区 ${rwText(x.blind)} (其中未计量对象 ${rwText(x.unmetered)})`,
    `  估算依据: ${x.basis}`,
    ...(x.scan ? [`  计量里的扫描: 游标读 ${fmt(x.scan.read)} 行, 返回 ${fmt(x.scan.returned)} 行, 扫描多读 ${fmt(x.scan.read - x.scan.returned)} 行 (已在计量内, 不是残差)`] : []),
    ...(x.hours ?? []).map((h) => `  ${utc(h.at).slice(11)} UTC 账单 ${rwText(h.billed)}, 计量 ${rwText(h.metered)}, 估算 ${rwText(h.estimate)}, 盲区 ${rwText(h.blind)}${top(h)}`),
  ];
}
function coverLines(r) {
  if (r.coverError) return [`覆盖率: 账单按对象查不到 (${r.coverError})`];
  const c = r.cover;
  if (!c) return [];
  const lines = c.mode ? modeLines(r, c) : c.window
    ? [
        `覆盖率 (同窗口 ${utc(c.window.since)} UTC 起): 读 ${share(c.read)} 写 ${share(c.write)}  (全天口径 读 ${share(c.readAll ?? 0)} 写 ${share(c.writeAll ?? 0)})`,
        `  计量 读 ${fmt(r.sql?.rowsRead)} 写 ${fmt(r.sql?.rowsWritten)} / 窗口内账单 读 ${fmt(c.billedRead)} 写 ${fmt(c.billedWritten)} (全天 读 ${fmt(c.billedReadAll)} 写 ${fmt(c.billedWrittenAll)})`,
        `  窗口外 (计量起点前) ${rwText(c.outside)}`,
        `  未计量对象 ${rwText(c.unmetered)}`,
        `  回收丢段 ${rwText(c.lost)}`,
        ...(c.perWake ? [`  唤醒底噪 每次唤醒约 ${rwText(c.perWake)}`] : []),
      ]
    : [`覆盖率 (计量 / 账单, 本 Worker 的 DO): 读 ${share(c.read)} (${fmt(r.sql?.rowsRead)} / ${fmt(c.billedRead)}), 写 ${share(c.write)} (${fmt(r.sql?.rowsWritten)} / ${fmt(c.billedWritten)})`];
  for (const o of c.objects ?? []) {
    const m = o.meteredRead === undefined ? "没有计量" : `计量读 ${fmt(o.meteredRead)} 写 ${fmt(o.meteredWritten)}`;
    const st = o.status ? ` [${STATUS[o.status] ?? o.status}]` : "";
    const win = o.windowRead === undefined ? "" : `, 窗口内 读 ${fmt(o.windowRead)} 写 ${fmt(o.windowWritten)}`;
    const lost = o.lostRead || o.lostWritten ? `, 丢段 读 ${fmt(o.lostRead)} 写 ${fmt(o.lostWritten)}` : "";
    lines.push(`  ${o.name}${st}: 账单读 ${fmt(o.rowsRead)} 写 ${fmt(o.rowsWritten)} 时长 ${fmt(o.duration)} GB-s${win}, ${m}${lost}`);
  }
  return lines;
}

// 小时桶 (#1342): 最近几小时的行读/行写, 最新一小时比上一小时哪个入口写涨了, 按最近完整小时速率推算全天行写占比
const WRITE_LIMIT = 100_000;
function hourLines(sql) {
  const hours = sql?.hours ?? [];
  if (!hours.length) return [];
  const lines = ["按小时 (UTC, 计量口径):"];
  for (const h of hours.slice(-4)) lines.push(`  ${utc(h.at)} 读 ${fmt(h.rowsRead)} 写 ${fmt(h.rowsWritten)} 唤醒 ${fmt(h.wakes)}`);
  const byEntry = (h) => {
    const m = new Map();
    for (const r of h?.rows ?? []) m.set(r.entry, (m.get(r.entry) ?? 0) + r.w);
    return m;
  };
  const last = hours.at(-1);
  const prev = hours.at(-2);
  if (prev) {
    const a = byEntry(last);
    const b = byEntry(prev);
    const up = [...a].map(([k, w]) => [k, w - (b.get(k) ?? 0)]).filter(([, d]) => d > 0).sort((x, y) => y[1] - x[1]).slice(0, 3);
    if (up.length) lines.push(`  最新一小时比上一小时写涨得多的入口: ${up.map(([k, d]) => `${k} +${fmt(d)}`).join(", ")}`);
    const perDay = prev.rowsWritten * 24;
    lines.push(`  按上一完整小时速率推算全天行写约 ${fmt(perDay)} (免费额度 ${((perDay / WRITE_LIMIT) * 100).toFixed(1)}%)`);
  }
  return lines;
}

function sqlLines(sql, top, entry) {
  if (!sql) return ["SQL 计量: 服务端没有计量"];
  const rows = (sql.rows ?? []).filter((x) => !entry || x.entry.includes(entry));
  const entries = Object.entries(sql.entries ?? {}).filter(([k]) => !entry || k.includes(entry)).sort((a, b) => b[1] - a[1]);
  const ms = sql.ms ?? {};
  const parts = sql.parts?.length > 1 ? `, 含 ${sql.parts.map((p) => `${p.name} 读 ${fmt(p.rowsRead)}`).join(", ")}` : "";
  const lines = [`SQL 计量 (${sql.parts?.length > 1 ? "DO 合计" : "Hub DO"}, ${sql.day} UTC 日, ${utc(sql.since)} 起): 唤醒 ${fmt(sql.wakes)} 次, 读 ${fmt(sql.rowsRead)} 行, 写 ${fmt(sql.rowsWritten)} 行${parts}`];
  const took = (k, n) => (ms[k] === undefined ? "" : `  耗时 共 ${secs(ms[k])} 均 ${secs(ms[k] / n)}`);
  if (entries.length) lines.push(`入口次数前 ${Math.min(top, entries.length)}:`, ...entries.slice(0, top).map(([k, n]) => `  ${fmt(n)}  ${k}${took(k, n)}`));
  // 按插件 (#1191): 每插件读写与每日写配额 (先只记不拦)
  const plugins = sql.plugins ?? [];
  if (plugins.length) lines.push(`按插件 (每日写配额 ${fmt(plugins[0].quota)} 行, 先只记不拦):`, ...plugins.map((p) => `  读 ${fmt(p.r)}  写 ${fmt(p.w)}  ×${fmt(p.n)}  ${p.id}${p.over ? "  超配额" : ""}`));
  lines.push(`语句按读行数前 ${Math.min(top, rows.length)} (共 ${rows.length} 条${entry ? `, 入口含 "${entry}"` : ""}):`);
  lines.push(...rows.slice(0, top).map((x) => `  读 ${fmt(x.r)}  写 ${fmt(x.w)}  ×${fmt(x.n)}  ${x.entry} | ${x.stmt}${x.plugin ? `  [${x.plugin}]` : ""}`));
  // #1387: 其他那行按入口拆, 当天那份从哪接上的, 丢了几段
  const other = sql.otherByEntry ?? [];
  if (other.length) lines.push(`「其他」按入口: ${other.slice(0, OTHER_TOP).map((x) => `${x.entry} 读 ${fmt(x.r)} 写 ${fmt(x.w)}`).join(", ")}`);
  const rs = sql.restores;
  if (rs) lines.push(`恢复来源: 边缘 ${fmt(rs.edge ?? 0)} 库 ${fmt(rs.store ?? 0)} 新起 ${fmt(rs.fresh ?? 0)}${sql.gaps?.length ? `, 丢段 ${sql.gaps.length} 段` : ""}`);
  return lines;
}

/** 给人读: 先 CF 账单口径的四项, 再 Hub 的入口与语句明细。 */
export function cfText(r, { top = TOP_DEFAULT, entry } = {}) {
  return [`CF 计量 · ${r.prev ? "前一天" : "当天"}`, ...usageLines(r), ...coverLines(r), ...sqlLines(r.sql, top, entry), ...hourLines(r.sql)].join("\n");
}

function topOf(v) {
  if (v.top === undefined) return TOP_DEFAULT;
  const n = Number(v.top);
  if (!Number.isInteger(n) || n < 1) throw new ApiError(0, `--top 要正整数\n${HINT}`);
  return n;
}

export async function cf(call, cfg, v, args) {
  if (args.length) throw new ApiError(0, `ctx cf 不带参数\n${HINT}`);
  const top = topOf(v);
  const r = await call(cfg, "GET", `${PATH_CF}${v.prev ? "?prev=1" : ""}`);
  out(v.json ? JSON.stringify(r ?? {}, null, 2) : cfText(r ?? {}, { top, entry: v.entry }));
}

export const CF_USAGE = `  hxaioa ctx cf [--prev] [--top n] [--entry 关键词] [--json]
                                       CF 计量 (要 read): 全账号行读, 行写, 请求, DO 时长对照免费额度, 再列 Hub 的入口次数与语句明细 (按读行数);
                                       --prev 看前一天 (UTC 日); 只在跑时查一次, 服务端用量缓存 10 分钟, 不要定时跑`;
