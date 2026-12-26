import type { OverviewWho } from "@hx-aioa/protocol";
import type { BotRow } from "./BotBoard";

// Agent 看板的行改成真名并一人一行 (#1667): hxoad 的行名是连接令牌身份名 (接入名去掉中文后的 agent-23, direct-henglian2),
// 总览令牌回应的 who 把连接令牌对应到接入名; Hub 转来的外接行 (ext:ctx:<接入>) 本来就是接入名。显示名相同 (不分大小写) 的并成一行。
// 安卓同口径在 kit/BotWho.kt。

const EXT_CTX = "ext:ctx:";
/** hxoad 自己的懒同步令牌, 不是哪个 Agent */
export const LAZY_SYNC = "hxoa-lazy-sync";
export const LAZY_SYNC_NAME = "工作区同步";
const RANK: Record<BotRow["state"], number> = { working: 0, idle: 1, quiet: 2 };

/** 这一行显示成谁; real 为真是接入名 (不是令牌身份名)。 */
export function nameOf(r: BotRow, who: Record<string, OverviewWho> | undefined): { name: string; real: boolean } {
  if (r.id.startsWith(EXT_CTX)) return { name: r.label, real: true };
  const w = who?.[r.id.split(":")[0] ?? ""];
  if (w) return { name: w.name, real: true };
  return { name: r.label === LAZY_SYNC ? LAZY_SYNC_NAME : r.label, real: false };
}

type Day = NonNullable<BotRow["days"]>[number];

function joinDays(a: Day[], b: Day[]): Day[] {
  const m = new Map<string, Day>();
  for (const d of [...a, ...b]) {
    const o = m.get(d.day);
    m.set(d.day, o ? { day: d.day, ms: o.ms + d.ms, ...(o.segs || d.segs ? { segs: [...(o.segs ?? []), ...(d.segs ?? [])].sort((x, y) => x[0].localeCompare(y[0])) } : {}) } : d);
  }
  return [...m.values()].sort((x, y) => y.day.localeCompare(x.day));
}

function join(a: BotRow, b: BotRow): BotRow {
  const [nw, old] = Date.parse(b.last) > Date.parse(a.last) ? [b, a] : [a, b];
  const [today] = joinDays([a.today], [b.today]);
  return {
    ...nw,
    id: a.id,
    label: a.label,
    state: RANK[a.state] <= RANK[b.state] ? a.state : b.state,
    sessions: a.sessions + b.sessions,
    attention: a.attention + b.attention,
    running: a.running || b.running,
    last: nw.last,
    step: nw.step ?? old.step,
    step_title: nw.step_title ?? old.step_title,
    today: today ?? a.today,
    ...(a.days || b.days ? { days: joinDays(a.days ?? [], b.days ?? []) } : {}),
  };
}

/** 换成真名, 同名 (不分大小写) 的并成一行: 时长相加, 时段合并, 状态取最忙。 */
export function byPerson(rows: BotRow[], who: Record<string, OverviewWho> | undefined): BotRow[] {
  const m = new Map<string, { row: BotRow; real: boolean }>();
  for (const r of rows) {
    const { name, real } = nameOf(r, who);
    const k = name.toLowerCase();
    const o = m.get(k);
    const row = { ...r, label: name };
    // 同一人: 显示名取接入名那一行的写法 (NeKo-PM 而不是令牌的 neko-pm)
    m.set(k, o ? { row: { ...join(o.row, row), label: real && !o.real ? name : o.row.label }, real: o.real || real } : { row, real });
  }
  return [...m.values()].map((x) => x.row);
}
