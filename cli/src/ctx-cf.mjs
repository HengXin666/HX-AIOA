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
// #1399: 首行全天账本 (各项相加等于全天账单), 覆盖率只比修后可比已结算小时, 修前不可比段单列; 不打全天口径百分比
const STATUS = { metered: "已计量", capped: "超上限未取", "no-user": "无账号", failed: "取失败" };
const MAIN = "主 Hub";
const HOUR_MS = 3_600_000;
const rwText = (x) => `读 ${fmt(x?.r)} 写 ${fmt(x?.w)}`;
const hhmm = (ms) => utc(ms).slice(11);
// 前一天结算到日末, 写 24:00
const mmdd = (ms) => utc(ms).slice(5, 10);
const utcDay = (ms) => Math.floor(ms / 86_400_000);
// #2152: 和参照时刻不在同一 UTC 天就带日期 (MM-DD HH:MM), 跨零点的时刻不再像今天的
export const when = (ms, ref) => (utcDay(ms) === utcDay(ref) ? hhmm(ms) : `${mmdd(ms)} ${hhmm(ms)}`);
const endHhmm = (ms) => (ms % 86_400_000 === 0 ? "24:00" : hhmm(ms));
const minus = (a, b) => ({ r: (a?.r ?? 0) - (b?.r ?? 0), w: (a?.w ?? 0) - (b?.w ?? 0) });
// #1394: 账单与计量切在同一结算点
const unsettledLine = (c) => {
  const u = c.unsettled ?? {};
  return `  未结算 (账单滞后, ${utc(c.settledAt)} UTC 之后): 计量 读 ${fmt(u.meterRead)} 写 ${fmt(u.meterWritten)}, 账单 读 ${fmt(u.billRead)} 写 ${fmt(u.billWritten)}`;
};
function ledgerLine(c) {
  const l = c.ledger ?? {};
  const head = `全天账单 ${rwText(l.day)}`;
  if (!l.outside) return `${head} (${c.reason ?? "账单没有 15 分钟桶"}, 拆不出时段, 不报覆盖率)`;
  return `${head} = 窗口外 ${rwText(l.outside)} + 修前不可比 ${rwText(l.incomparable)} + 可比已结算 ${rwText(l.comparable)} + 未结算 ${rwText(l.unsettled)} + 未计量对象 ${rwText(l.unmetered)}`;
}
function modeLines(r, c) {
  if (c.mode === "day") return [ledgerLine(c)];
  const x = c.incomparable;
  const inc = x ? [`  修前不可比 (${when(x.from, x.to - 1)}–${endHhmm(x.to)} UTC): 账单 ${rwText(x.billed)}, 计量 ${rwText(x.metered)}, 差额 ${rwText(minus(x.billed, x.metered))} (修前丢数, 不进覆盖率)`] : [];
  if (c.mode === "pending") return [ledgerLine(c), `覆盖率: ${c.reason ?? "还没有可比的已结算整点"}`, ...inc, unsettledLine(c)];
  const n = Math.round((c.settledAt - c.comparableFrom) / HOUR_MS);
  return [
    ledgerLine(c),
    `覆盖率 (修后可比已结算 ${when(c.comparableFrom, c.settledAt - 1)}–${endHhmm(c.settledAt)} UTC, ${n} 小时): 读 ${share(c.read)} 写 ${share(c.write)}`,
    ...(c.explain ? [`  可比段计量 ${rwText(c.explain.metered)} / 账单 ${rwText({ r: c.billedRead, w: c.billedWritten })} (其中未计量对象 ${rwText(c.unmetered)})`] : []),
    ...inc,
    ...(r.prev ? [] : [unsettledLine(c)]),
    `  回收丢段 ${rwText(c.lost)}${c.lostIn ? ` (同桶里另有 ${rwText(c.lostIn)} 已进入口, 不算丢段)` : ""}`,
    ...backLines(c),
    ...(c.perWake ? [`  唤醒底噪 每次唤醒约 ${rwText(c.perWake)}`] : []),
    ...explainLines(c.explain),
  ];
}
// #1749: 丢段里从计量流水按入口补回的 (不再算丢段), 流水查不到时写原因
const backTop = 5;
function backLines(c) {
  const by = (c.lostBy ?? []).slice(0, backTop).map((x) => `${x.entry} ${rwText(x)}`).join(", ");
  return [
    ...(c.lostBack ? [`  流水补回 ${rwText(c.lostBack)} (丢段按入口从计量流水补回, 上面回收丢段只剩没写进流水的尾巴)${by ? `; 入口: ${by}` : ""}`] : []),
    ...(c.tapeError ? [`  计量流水查不到: ${c.tapeError}`] : []),
  ];
}
// 非主 Hub 实例的账单与计量 (#1399), 有量才打
const partsText = (parts) => (parts ?? []).filter((p) => p.name !== MAIN).map((p) => `${p.name} 账单 ${rwText(p.billed)} 计量 ${rwText(p.metered)}`).join(", ");
// #1396: 解释率 = (计量 + 估算) / 可比已结算账单, 估算单列; 逐小时给残差的归属入口, 没有 explain 不打
function explainLines(x) {
  if (!x) return [];
  const top = (h) => (h.top?.length ? `; 大头 ${h.top.map((t) => `${t.entry} ${rwText(t)}`).join(", ")}` : "");
  const parts = (h) => (partsText(h.parts) ? `; ${partsText(h.parts)}` : "");
  return [
    `  解释率 (计量${x.back ? " + 流水补回" : ""} + 估算) 读 ${share(x.read)} 写 ${share(x.write)}: ${x.back ? `流水补回 ${rwText(x.back)}; ` : ""}估算 唤醒底噪 ${rwText(x.estimate)}; 剩余盲区 ${rwText(x.blind)} (其中未计量对象 ${rwText(x.unmetered)})`,
    `  估算依据: ${x.basis}`,
    ...(x.scan ? [`  计量里的扫描: 游标读 ${fmt(x.scan.read)} 行, 返回 ${fmt(x.scan.returned)} 行, 扫描多读 ${fmt(x.scan.read - x.scan.returned)} 行 (已在计量内, 不是残差)`] : []),
    ...(partsText(x.parts) ? [`  按实例 (可比已结算合计): ${partsText(x.parts)}`] : []),
    ...(x.hours ?? []).map((h) => `  ${when(h.at, x.hours.at(-1).at)} UTC 账单 ${rwText(h.billed)}, 计量 ${rwText(h.metered)}, 估算 ${rwText(h.estimate)}, 盲区 ${rwText(h.blind)}${top(h)}${parts(h)}`),
  ];
}
// #1406: DO 时长对账: 账单 GB-s 对 计量活跃并集 × 0.125 GB, 差额按冷唤醒摊成每次空转; 前 5 个时长入口; 行写残差对闹钟
const gbs = (n) => `${(n ?? 0).toFixed(1)} GB-s`;
const sec = (n) => `${(n ?? 0).toFixed(1)} s`;
const durTop = (xs) => xs.map((x) => `${x.entry} ${sec(x.sec)}${x.cold ? ` (冷唤醒 ${fmt(x.cold)})` : ""}`).join(", ");
/** 行写残差是不是闹钟: 比残差与 setAlarm 写行, 闹钟触发次数 (每次触发若另计 1 行写, 计量里没有)。 */
export function alarmVerdict(a) {
  if (!a || a.blindW <= 0) return "行写没有残差, 不用找闹钟";
  const near = (x) => x > 0 && Math.abs(a.blindW - x) <= a.blindW * 0.2;
  if (near(a.fires)) return `残差约等于闹钟触发次数 (${fmt(a.fires)}), 像是每次触发另计 1 行写, 是闹钟`;
  if (near(a.w)) return `残差约等于 setAlarm 次数 (${fmt(a.w)}), 像是每次 setAlarm 实计 2 行, 是闹钟`;
  const most = Math.min(a.blindW, a.fires + a.w);
  return `闹钟就算触发和 setAlarm 各再计 1 行, 最多解释残差的 ${share(most / a.blindW)}, 剩下 ${fmt(a.blindW - most)} 行不是闹钟`;
}
function durationLines(d) {
  if (!d) return [];
  const head = d.hours.some((h) => h.settled)
    ? `DO 时长对账 (已结算 ${when(d.from, d.to - 1)}–${endHhmm(d.to)} UTC, 按 ${d.gb} GB): 账单 ${gbs(d.billedGbs)}, 计量活跃 ${gbs(d.meteredGbs)} (${share(d.ratio)}), 空转 ${sec(d.idleSec)}, 冷唤醒 ${fmt(d.cold)} 次${d.idlePerCold !== undefined ? `, 每次唤醒空转约 ${sec(d.idlePerCold)}` : ""}; 未计量对象 ${gbs(d.unmeteredGbs)}`
    : `DO 时长对账: 还没有已结算且整小时有时长计量的小时 (上线那小时不全), 下面只列各小时`;
  const lines = [head];
  for (const h of d.hours) {
    const idle = h.idlePerCold !== undefined ? `, 每次空转 ${sec(h.idlePerCold)}` : "";
    lines.push(`  ${when(h.at, d.hours.at(-1).at)} UTC${h.settled ? "" : " (未结算或不全)"} 账单 ${gbs(h.billedGbs)} 计量 ${gbs(h.meteredGbs)} (活跃 ${sec(h.activeSec)}) 冷唤醒 ${fmt(h.cold)} 唤醒 ${fmt(h.wakes)}${idle}; setAlarm 写 ${fmt(h.alarmW)} 闹钟触发 ${fmt(h.alarmFires)} 行写残差 ${fmt(h.blindW)}${h.top.length ? `; 大头 ${durTop(h.top)}` : ""}`);
  }
  if (d.top.length) lines.push(`时长入口前 ${d.top.length}: ${d.top.map((x) => `${x.entry} ${sec(x.sec)} ${gbs(x.gbs)}${x.cold ? ` 冷唤醒 ${fmt(x.cold)}` : ""}`).join(", ")}`);
  lines.push(`闹钟与行写残差 (已结算可比小时): setAlarm 写 ${fmt(d.alarm.w)} 行, 闹钟触发 ${fmt(d.alarm.fires)} 次, 残差 ${fmt(d.alarm.blindW)} 行; ${alarmVerdict(d.alarm)}`);
  return lines;
}

function coverLines(r) {
  if (r.coverError) return [`覆盖率: 账单按对象查不到 (${r.coverError})`];
  const c = r.cover;
  if (!c) return [];
  // 老服务端 (#1394 前) 没有结算口径, 它给的是全天口径, 不打
  const lines = [...(c.mode ? modeLines(r, c) : ["覆盖率: 服务端太旧, 没有可比口径, 不报"]), ...durationLines(c.duration)];
  for (const o of c.objects ?? []) {
    const m = o.meteredRead === undefined ? "没有计量" : `计量读 ${fmt(o.meteredRead)} 写 ${fmt(o.meteredWritten)}`;
    const st = o.status ? ` [${STATUS[o.status] ?? o.status}]` : "";
    const win = o.windowRead === undefined ? "" : `, 可比段 读 ${fmt(o.windowRead)} 写 ${fmt(o.windowWritten)}`;
    const lost = o.lostRead || o.lostWritten ? `, 丢段 读 ${fmt(o.lostRead)} 写 ${fmt(o.lostWritten)}` : "";
    lines.push(`  ${o.name}${st}: 账单读 ${fmt(o.rowsRead)} 写 ${fmt(o.rowsWritten)} 时长 ${fmt(o.duration)} GB-s${win}, ${m}${lost}`);
  }
  return lines;
}

// 来源 protocol/src/v1/cf-usage.ts CF_SQL_OTHER / CF_SQL_LEGACY (#1511): 其他只剩 rest 满了被淘汰的轻入口; 老格式行服务端读出时改名为遗留
const OTHER = "其他";
const LEGACY = "#1496 前遗留";
const restName = (e) => (e === OTHER ? "其他 (淘汰的轻入口)" : e);

// 溢出 rest (#1493) 按写排前 OTHER_TOP: 入口合计与其中最重一条语句
const restText = (rest) =>
  Object.entries(rest)
    .sort((a, b) => b[1].w - a[1].w || b[1].r - a[1].r)
    .filter(([e], i) => i < OTHER_TOP || e === OTHER) // 其他 (#1983) 总列出, 它的按入口拆在后面
    .map(([e, x]) => `${restName(e)} 读 ${fmt(x.r)} 写 ${fmt(x.w)} (最重 ${x.stmt}${x.plugin ? ` [${x.plugin}]` : ""} 写 ${fmt(x.sw)})${byText(x)}`)
    .join(", ");

// 「其他」按入口 (#1983): 读最重的前 OTHER_BY_TOP 个, 与按入口拆得开的读占其他多少
const OTHER_BY_TOP = 8;
const byText = (x) => {
  const by = Object.entries(x.by ?? {});
  if (!by.length) return "";
  const got = by.reduce((n, [, v]) => n + v[1], 0);
  const top = by.sort((a, b) => b[1][1] - a[1][1] || b[1][2] - a[1][2]).slice(0, OTHER_BY_TOP).map(([e, v]) => `${e} 读 ${fmt(v[1])} 写 ${fmt(v[2])}`);
  return ` [按入口 ${by.length} 个, 读覆盖 ${x.r ? ((got / x.r) * 100).toFixed(1) : "100.0"}%: ${top.join("; ")}]`;
};

// 满载推算 (#1511): 全账号按小时账单, 已结算峰值小时 × 24 对红线 (免费额度 10%), 差额正数是超; lost / outside 单列, 不进任何入口
const amountOf = (n, unit) => (unit === "GB-s" ? `${(n ?? 0).toFixed(1)} ${unit}` : `${fmt(n)} ${unit}`);
const signed = (n, unit) => `${n > 0 ? "超" : "余"} ${amountOf(Math.abs(n), unit)}`;
export function fullLines(r) {
  if (r.fullError) return [`满载推算: 查不到 (${r.fullError})`];
  const f = r.full;
  if (!f) return [];
  if (!f.hours) return [`满载推算: 还没有已结算的整点 (账单取于 ${utc(f.at)} UTC, 滞后 20 分钟), 不编数`];
  const lines = [`满载推算 (全账号, 已结算峰值小时 × 24, 红线 = 免费额度 10%; 已结算 ${f.hours} 小时, 到 ${endHhmm(f.settledTo)} UTC):`];
  for (const x of f.items ?? []) {
    if (x.unavailable) {
      lines.push(`  ${x.label}: 查不到 (${x.unavailable})`);
      continue;
    }
    const lost = x.lost ? `; 峰值小时里回收丢段 ${fmt(x.lost)} 行不进任何入口` : "";
    lines.push(`  ${x.label}: 峰值 ${x.peakAt === undefined ? "-" : when(x.peakAt, f.settledTo - 1)} ${amountOf(x.peak, x.unit)}/h → 满载 ${amountOf(x.full, x.unit)}${pct(x.full, x.limit)}, 红线 ${amountOf(x.red, x.unit)}, ${signed(x.gap, x.unit)}${lost}`);
  }
  if (f.lost || f.outside) lines.push(`  不进任何入口 (已在账单里, 按入口相加会漏): 回收丢段 lost ${rwText(f.lost)}, 计量起点前 outside ${rwText(f.outside)}`);
  return lines;
}

// 每次调用的行写 (#2041 第二刀): 同一入口两小时的写入总量随调用次数变, 不比总量; 归一到每次调用 (行写 / hours[].entries 的调用次数), 分子分母同屏
// 来源 protocol/src/v1/quant.ts QUANT_MIN_DEN / QUANT_SAME_LOAD: 调用不到 20 次样本太少, 两小时调用次数小的不到大的 80% 不可比
export const QUANT_MIN_DEN = 20;
export const QUANT_SAME_LOAD = 0.8;
const FLAT_REL = 0.05;
const PER_TOP = 3;
const perNum = (n) => (n > 0 && n < 1 ? Number(n.toPrecision(2)).toString() : n.toLocaleString("en-US", { maximumFractionDigits: 1 }));
const perText = (w, n) => `${perNum(w / n)} 行写/次 (${fmt(w)} 行写 / ${fmt(n)} 次调用)`;
/** 一个入口两小时每次调用的行写: ok 能比 (rel 为相对变化), sample 调用太少, load 两小时调用次数差得多, one 只有一个小时有调用, none 两小时都没记到调用次数 (计量自耗, 其他)。 */
export function perCall(cur, base) {
  if (!cur.n && !base.n) return { cmp: "none" };
  if (!cur.n || !base.n) return { cmp: "one" };
  if (cur.n < QUANT_MIN_DEN || base.n < QUANT_MIN_DEN) return { cmp: "sample" };
  if (Math.min(cur.n, base.n) / Math.max(cur.n, base.n) < QUANT_SAME_LOAD) return { cmp: "load" };
  const a = cur.w / cur.n;
  const b = base.w / base.n;
  return { cmp: "ok", rel: b ? (a - b) / b : a ? Infinity : 0 };
}
// ref: 最新一小时; 对照两小时有一个不在它那个 UTC 日, 两边都写日期 (#2151)
function perCallLines(last, prev, byEntry, which, ref) {
  const dated = utcDay(last.at) !== utcDay(ref) || utcDay(prev.at) !== utcDay(ref);
  const when = (ms) => (dated ? `${mmdd(ms)} ${hhmm(ms)}` : hhmm(ms));
  const a = byEntry(last);
  const b = byEntry(prev);
  const calls = (h, k) => h.entries?.[k] ?? 0;
  const rows = [...new Set([...a.keys(), ...b.keys()])].map((k) => {
    const cur = { w: a.get(k) ?? 0, n: calls(last, k) };
    const base = { w: b.get(k) ?? 0, n: calls(prev, k) };
    return { k, cur, base, ...perCall(cur, base) };
  }).filter((x) => x.cur.w || x.base.w);
  const head = `  每次调用的行写, 同一入口 ${when(last.at)} 对 ${when(prev.at)} UTC (${which}; 调用次数差 20% 以上不可比, 不到 ${QUANT_MIN_DEN} 次样本太少):`;
  const up = rows.filter((x) => x.cmp === "ok" && x.rel >= FLAT_REL).sort((x, y) => y.rel - x.rel).slice(0, PER_TOP);
  const pctText = (r) => (Number.isFinite(r) ? `多 ${(r * 100).toFixed(1)}%, 变差` : "原来每次 0 行写, 变差");
  const out = up.map((x) => `    ${x.k} ${perText(x.cur.w, x.cur.n)}, ${when(prev.at)} ${perText(x.base.w, x.base.n)}, ${pctText(x.rel)}`);
  const count = (c) => rows.filter((x) => x.cmp === c).length;
  const ok = count("ok");
  // 写量最大的不可比入口点名一个, 免得读的人以为它没变
  const big = (c) => rows.filter((x) => x.cmp === c).sort((x, y) => y.cur.w - x.cur.w)[0];
  const load = big("load");
  const sample = big("sample");
  const one = big("one");
  const none = big("none");
  const tail = [
    `${ok} 个入口能比, ${up.length ? `每次调用写涨 5% 以上的前 ${up.length} 个在上面` : "每次调用的行写都没涨 5% 以上"}`,
    ...(load ? [`${count("load")} 个调用次数不同, 不可比 (如 ${load.k} ${fmt(load.cur.n)} 对 ${fmt(load.base.n)} 次调用)`] : []),
    ...(sample ? [`${count("sample")} 个样本太少, 不下结论 (如 ${sample.k} ${fmt(sample.cur.n)} 对 ${fmt(sample.base.n)} 次调用)`] : []),
    ...(one ? [`${count("one")} 个只在一个小时有调用, 不比 (如 ${one.k} ${fmt(one.cur.n)} 对 ${fmt(one.base.n)} 次调用)`] : []),
    ...(none ? [`${count("none")} 个没记到调用次数, 不归一 (如 ${restName(none.k)})`] : []),
  ];
  return [head, ...out, `    ${tail.join("; ")}`];
}

// 小时桶 (#1342): 最近几小时的行读/行写, 每入口每次调用的行写两小时对照 (#2041 第二刀), 按计量峰值小时推算全天行写占比
const WRITE_LIMIT = 100_000;
function hourLines(sql) {
  const hours = sql?.hours ?? [];
  if (!hours.length) return [];
  const lines = ["按小时 (UTC, 计量口径):"];
  const act = (h) => (h.actMs === undefined ? "" : ` 活跃 ${sec(h.actMs / 1000)} 冷唤醒 ${fmt(h.cold ?? 0)} setAlarm 写 ${fmt(h.alarmW ?? 0)}`);
  // #1511: 「其他」(淘汰的轻入口) 写与占比, 老格式遗留写单列; 验收看其他写占比
  const otherOf = (h) => {
    const o = h.rest?.[OTHER];
    const l = (h.rows ?? []).filter((x) => x.entry === LEGACY).reduce((n, x) => n + x.w, 0);
    const share = h.rowsWritten ? ` (${((o?.w ?? 0) / h.rowsWritten * 100).toFixed(1)}%)` : "";
    return `${o ? ` 其他 写 ${fmt(o.w)}${share}` : ""}${l ? ` ${LEGACY} 写 ${fmt(l)}` : ""}`;
  };
  for (const h of hours.slice(-4)) lines.push(`  ${utc(h.at)} 读 ${fmt(h.rowsRead)} 写 ${fmt(h.rowsWritten)} 唤醒 ${fmt(h.wakes)}${act(h)}${otherOf(h)}`);
  // 计量自己的 KV 读写 (meter 入口, #1493): 占计量写多少
  const recent = hours.slice(-4);
  const self = recent.flatMap((h) => (h.rows ?? []).filter((r) => r.entry === "meter"));
  if (self.length) {
    const w = self.reduce((n, r) => n + r.w, 0);
    const all = recent.reduce((n, h) => n + (h.rowsWritten ?? 0), 0);
    lines.push(`  计量自耗 (最近 ${recent.length} 小时): 读 ${fmt(self.reduce((n, r) => n + r.r, 0))} 写 ${fmt(w)}, 占计量写 ${all ? ((w / all) * 100).toFixed(1) : "0.0"}%`);
  }
  // 溢出按入口 (#1493): 语句行封顶挤出去的, 记在真实入口下
  const byEntry = (h) => {
    const m = new Map();
    for (const r of h?.rows ?? []) m.set(r.entry, (m.get(r.entry) ?? 0) + r.w);
    for (const [e, x] of Object.entries(h?.rest ?? {})) m.set(e, (m.get(e) ?? 0) + x.w);
    return m;
  };
  const withRest = hours.findLast((h) => h.rest && Object.keys(h.rest).length);
  if (withRest) lines.push(`  「其他」拆 (最新一小时 ${hhmm(withRest.at)}): ${restText(withRest.rest)}`);
  const last = hours.at(-1);
  const prev = hours.at(-2);
  if (prev) {
    // 最新一小时还在走, 有两个完整小时就比完整的
    const full = hours.length >= 3;
    lines.push(...perCallLines(full ? prev : last, full ? hours.at(-3) : prev, byEntry, full ? "最近两个完整小时" : "最新一小时没收完", last.at));
    // #1511: 满载口径, 取完整小时 (最后一小时还在走) 里写最多的一小时 × 24, 不拿闲时摊平
    // #2151: 计量窗口约 26 小时会跨 UTC 零点, 只取最新一小时那个 UTC 日的完整小时 (与满载推算同一天), 写日期
    const today = hours.slice(0, -1).filter((h) => utcDay(h.at) === utcDay(last.at));
    if (!today.length) lines.push(`  计量峰值小时: ${mmdd(last.at)} UTC 还没有过完的整点, 不推算全天`);
    else {
      const peak = today.reduce((a, h) => (h.rowsWritten > a.rowsWritten ? h : a));
      const perDay = peak.rowsWritten * 24;
      lines.push(`  计量峰值小时 (${mmdd(peak.at)} ${hhmm(peak.at)} UTC, 当天 ${today.length} 个完整小时里) 写 ${fmt(peak.rowsWritten)} × 24 = 全天行写约 ${fmt(perDay)} (免费额度 ${((perDay / WRITE_LIMIT) * 100).toFixed(1)}%)`);
    }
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
  const rest = Object.fromEntries(Object.entries(sql.rest ?? {}).filter(([k]) => !entry || k.includes(entry)));
  if (Object.keys(rest).length) lines.push(`「其他」按入口与语句: ${restText(rest)}`);
  const rs = sql.restores;
  if (rs) lines.push(`恢复来源: 边缘 ${fmt(rs.edge ?? 0)} 库 ${fmt(rs.store ?? 0)} 新起 ${fmt(rs.fresh ?? 0)}${sql.gaps?.length ? `, 丢段 ${sql.gaps.length} 段` : ""}`);
  return lines;
}

// #1519: 按 "谁" (外接令牌 ctx:, Agent key:, 子号 user:, 主人 owner, 系统) 排行; 满载 = 当天最忙一小时 x 24 (小时桶没有它时按今天累计)
const WHO_TOP_ENT = 3;
const whoName = (k, x) => (k === "" ? "系统" : `${k}${x.name ? ` ${x.name}` : ""}`);
export function whoLines(sql, top = TOP_DEFAULT) {
  const by = sql?.byWho;
  if (!by || !Object.keys(by).length) return [];
  const hours = sql.hours ?? [];
  const peak = (k, f) => hours.reduce((m, h) => Math.max(m, h.who?.[k]?.[f] ?? 0), 0) * 24;
  const list = Object.entries(by).map(([k, x]) => ({ k, x, fr: peak(k, "r"), fw: peak(k, "w") }));
  list.sort((a, b) => b.fr - a.fr || b.x.r - a.x.r);
  const sumR = list.reduce((n, a) => n + a.x.r, 0);
  const ent = (x) => (x.top?.length ? `  主要: ${x.top.slice(0, WHO_TOP_ENT).map((t) => `${t.entry} 读 ${fmt(t.r)}${t.w ? ` 写 ${fmt(t.w)}` : ""}`).join(", ")}` : "");
  return [
    `按令牌 / Agent (满载 = 最忙一小时 x 24; 今天合计读 ${fmt(sumR)} 行, 与计量合计一致):`,
    ...list.slice(0, top).map(({ k, x, fr, fw }) => `  满载读 ${fmt(fr)} 写 ${fmt(fw)}  今天读 ${fmt(x.r)} 写 ${fmt(x.w)} ×${fmt(x.n)}${x.ms ? ` 耗时 ${secs(x.ms)}` : ""}  ${whoName(k, x)}${ent(x)}`),
    ...sysLines(by[""], sumR),
  ];
}

// #1639: 归不到令牌的「系统」单列剩多少与每个入口的原因, 不硬凑
const SYS_WHY = [
  [/^init$/, "冷启动载入共享状态, 谁唤醒都要读"],
  [/^meter$/, "计量自身落库"],
  [/^(cron |alarm(?! cloud-agent))/, "定时整理, 不属于某把令牌"],
  [/^ws (close|error)/, "连接断开收尾"],
  [/^alarm cloud-agent/, "闹钟里还没逐条对上回合的部分"],
  [/^POST \/api\/v1\/cloud-agent\/hook/, "验签前 (还不知道是哪条接入)"],
];
const sysWhy = (entry) => SYS_WHY.find(([re]) => re.test(entry))?.[1] ?? "鉴权前或无主请求";
export function sysLines(x, sumR) {
  if (!x || !x.r) return [];
  const pct = sumR ? ((x.r / sumR) * 100).toFixed(1) : "0";
  const why = (x.top ?? []).map((t) => `${t.entry} 读 ${fmt(t.r)}${t.w ? ` 写 ${fmt(t.w)}` : ""} (${sysWhy(t.entry)})`).join(", ");
  return [`  「系统」剩 读 ${fmt(x.r)} 写 ${fmt(x.w)}, 占今天读 ${pct}%; 归不到令牌: ${why}`];
}

// #1423 Q0: DO 请求按脚本 (账单) 与 Hub 入口次数 (计量) 对照; warden 只单列, 不进本部署小计
const ENTRY_TOP = 10;
const WATCH_TAG = "[HxoaWatcher] ";
const SUB_TAG = "[子号 Hub ";
const isHub = (k) => !k.startsWith("[") || k.startsWith(SUB_TAG);
const sumOf = (xs) => xs.reduce((n, [, v]) => n + v, 0);
const gap = (bill, n) => `${fmt(bill)} − ${fmt(n)} = ${fmt(bill - n)}`;
export function doScriptLines(r) {
  const d = r.usage?.doScripts;
  if (!r.usage?.configured || r.usageError) return [];
  if (!d) return [`DO 请求按脚本: ${r.prev ? "前一天的用量没有按脚本拆分" : r.usage.split ? `拆分查不到 (${r.usage.split})` : "服务端太旧, 没有按脚本拆分"}`];
  const self = d.script ?? "本部署";
  const others = d.others.length ? ` (${d.others.slice(0, OTHER_TOP).map((x) => `${x.name} ${fmt(x.used)}`).join(", ")})` : "";
  const lines = [
    `DO 请求按脚本 (账单, 全账号 ${fmt(d.total)}):`,
    d.script ? `  ${self} 小计 ${fmt(d.self)} = Hub ${fmt(d.hub)} + HxoaWatcher ${fmt(d.watcher)}${d.selfOther ? ` + 其他类 ${fmt(d.selfOther)}` : ""}` : "  本部署: 命名空间列表查不到, 拆不出 Hub 与 HxoaWatcher, 全部算在其他",
    `  warden-worker ${fmt(d.warden)} (单列, 不计入 ${self} 小计)`,
    `  其他 ${fmt(d.other)}${others}`,
  ];
  const entries = Object.entries(r.sql?.entries ?? {});
  if (!entries.length || !d.script) return lines;
  const hub = entries.filter(([k]) => isHub(k)).sort((a, b) => b[1] - a[1]);
  const watch = entries.filter(([k]) => k.startsWith(WATCH_TAG));
  lines.push(`  Hub 入口次数前 ${Math.min(ENTRY_TOP, hub.length)} (计量, ${utc(r.sql.since)} UTC 起): ${hub.slice(0, ENTRY_TOP).map(([k, n]) => `${k} ${fmt(n)}`).join(", ")}`);
  lines.push(`  账单 − 计量入口次数: Hub ${gap(d.hub, sumOf(hub))}, HxoaWatcher ${gap(d.watcher, sumOf(watch))} (账单滞后几分钟, 计量起点不在 0 点时差额偏大)`);
  return lines;
}

/** 给人读: 先 CF 账单口径的四项, 再 Hub 的入口与语句明细。 */
export function cfText(r, { top = TOP_DEFAULT, entry } = {}) {
  return [`CF 计量 · ${r.prev ? "前一天" : "当天"}`, ...usageLines(r), ...fullLines(r), ...doScriptLines(r), ...coverLines(r), ...sqlLines(r.sql, top, entry), ...whoLines(r.sql, top), ...hourLines(r.sql)].join("\n");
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
                                       CF 计量 (要 read): 全账号行读, 行写, 请求, DO 时长对照免费额度, 五项满载推算 (已结算峰值小时 × 24) 对 10% 红线的差额与不进入口的 lost, 每小时 DO 时长对账与前 5 个时长入口, 再列 Hub 的入口次数与语句明细 (按读行数), 按令牌 / Agent 的满载排行 (#1519);
                                       --prev 看前一天 (UTC 日); 只在跑时查一次, 服务端用量缓存 10 分钟, 不要定时跑`;
