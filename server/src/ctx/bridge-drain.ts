import type { BridgeLast } from "./bridge-last";
import type { BridgeOpen } from "./bridge-open";
import type { BridgeVps } from "./bridge-vps";

// 已不在的令牌的转发行摊开删 (#1869): 原来每天的清理一次按 gid 删光 (12-26 那一小时 141 把令牌 669 行写, 顶成全天峰值小时);
// 改成清理时只把这批 gid 记成一行待删单 (ctx_mark), 每半小时的 cron 取其中约 1/SLOTS 删, 一天内删完, 行与索引的写总数不变, 不再挤在一个小时;
// 删的时刻只会比改前晚 (执行记录, 统计看得到的不比改前少); 待删单没删完下次清理并进去, 新单按剩下的重新均分
export const MARK_DRAIN = "bridge-drain-1869";
// 每天 48 个半点, 留两个余量, 下次清理前删完
const SLOTS = 46;
type Drain = { left: string[]; per: number };

function read(sql: SqlStorage): Drain {
  const v = sql.exec<{ v: string }>("SELECT v FROM ctx_mark WHERE k = ?", MARK_DRAIN).toArray()[0]?.v;
  const d = v ? (JSON.parse(v) as Partial<Drain>) : null;
  return { left: Array.isArray(d?.left) ? d.left : [], per: Math.max(1, Number(d?.per) || 1) };
}

function write(sql: SqlStorage, d: Drain): void {
  if (d.left.length) sql.exec("INSERT INTO ctx_mark (k, v) VALUES (?, ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v", MARK_DRAIN, JSON.stringify(d));
  else sql.exec("DELETE FROM ctx_mark WHERE k = ?", MARK_DRAIN);
}

/** 每天的清理: 这批已不在的令牌并进待删单 (一行写), 每半小时删多少按总数重新均分。 */
export function queueDrain(sql: SqlStorage, gids: Iterable<string>): void {
  const add = [...gids];
  if (!add.length) return;
  const left = [...new Set([...read(sql).left, ...add])];
  write(sql, { left, per: Math.ceil(left.length / SLOTS) });
}

/** 每半小时: 待删单里取一份, 删这几把令牌的转发行, 叠层与内存表跟着去掉 (不整个作废, 免得重读); 返回写了几行。 */
export function drainGone(sql: SqlStorage, m: { vp: BridgeVps; bo: BridgeOpen; lb: BridgeLast; flush: () => void }): number {
  const d = read(sql);
  if (!d.left.length) return 0;
  const take = d.left.slice(0, d.per);
  const dead = new Set(take);
  m.flush();
  m.vp.prune((r) => dead.has(r.gid));
  let n = 0;
  for (const gid of take) n += sql.exec("DELETE FROM ctx_bridge WHERE gid = ?", gid).rowsWritten;
  m.bo.drop(dead);
  for (const gid of take) m.lb.stale(gid);
  write(sql, { ...d, left: d.left.slice(d.per) });
  return n;
}
