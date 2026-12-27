import { CTX_RELAY_FALLBACK_HEADER, type CtxGrant } from "@hx-aioa/protocol";
import type { Core } from "../core";
import type { TopicReach } from "./topic-scope";

// 读副本首读回落能不能跨令牌共用 (#2101 先量): 副本按令牌各存一份, 新令牌第一次读必回主 Hub (miss_new)。
// 只在回落 (miss_*) 的读上给入口名加一段, 不改回应:
//   "· 有任务群": 这把令牌此刻有任务群, 读防护随任务群变, 按规矩不能共用;
//   "· 可共用": 10 分钟内同一颁发人, 同一范围, 都没任务群, 都不是议题范围令牌的另一把令牌回落读过同一个地址 (同路径同参数) —— 共用了就能省下的上限;
//   都不是的不加。记录只在实例内存 (冷唤醒丢了只会少算), 最多 MAX 条。
const SHARE_MS = 10 * 60_000;
const MAX = 512;
const TASK = "有任务群";
const SHARE = "可共用";
const seen = new Map<string, { gid: string; at: number }>();

/** 同一个读者等价类 + 同一个地址的键: 颁发人, 范围, 路径与排序后的参数 (task 参数本身就在里面)。 */
export function shareKey(g: Pick<CtxGrant, "uid" | "scope">, url: URL): string {
  const q = [...url.searchParams.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `${g.uid}|${JSON.stringify(g.scope)}|${url.pathname}?${new URLSearchParams(q).toString()}`;
}

/** 回落读这次该加的那一段 (不是回落读给空串); now 与表可在测试里换。 */
export function shareMark(req: Request, url: URL, g: Pick<CtxGrant, "id" | "uid" | "scope">, tasks: readonly string[], reach: TopicReach | null, now = Date.now(), table = seen): string {
  if (!(req.headers.get(CTX_RELAY_FALLBACK_HEADER) ?? "").startsWith("miss_")) return "";
  if (tasks.length) return TASK;
  if (reach && !reach.stream) return "";
  const key = shareKey(g, url);
  const prev = table.get(key);
  table.delete(key);
  if (table.size >= MAX) table.delete(table.keys().next().value as string);
  table.set(key, { gid: g.id, at: now });
  return prev && prev.gid !== g.id && now - prev.at <= SHARE_MS ? SHARE : "";
}

/** 给这次入口名加上那一段。 */
export function markShare(core: Core, req: Request, url: URL, g: CtxGrant, tasks: readonly string[], reach: TopicReach | null): void {
  const mark = shareMark(req, url, g, tasks, reach);
  if (mark && core.meter) core.meter.relabel(`${core.meter.current()} · ${mark}`);
}
