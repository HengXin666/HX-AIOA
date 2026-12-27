import { edgeHitsOf } from "./bus/edge-read";
import type { Attachment } from "./sockets";
import type { SqlMeter } from "./sql-meter";
import { fetchKey, frameKey, inCall } from "./sql-meter-day";
import { holds, installHolds } from "./sql-meter-hold";

type Fn = (...args: never[]) => unknown;
type Hosted = { meter: SqlMeter };

// 关闭码分桶 (#1165): 1000 正常, 1001 走开 (部署, 关页), 1006 异常断开, 4xxx 本服务自定的
// 再带是哪类连接 (#2198): hxoad 读副本带接入前 8 位, 外接令牌的流, Worker 代等; 人的连接照旧不带
const closeKey = (code: unknown, ws?: unknown) => `ws close ${typeof code === "number" ? code : "?"}${closeWho(ws)}`;

export function closeWho(ws: unknown): string {
  let a: Partial<Attachment> | null = null;
  try {
    a = (ws as { deserializeAttachment?: () => unknown } | undefined)?.deserializeAttachment?.() as Partial<Attachment> | null;
  } catch {
    return "";
  }
  if (!a) return "";
  if (a.relay) return ` · relay${a.hxoa ? ` · ${a.hxoa.slice(0, 8)}` : ""}`;
  if (a.held) return " · 代等";
  if (a.stream) return " · ctx流";
  return "";
}
// kick / wipe 也是 RPC 入口 (#1344): 不套计量时它们唤醒的 init 读写会记到上一个入口名下, wipe 的 deleteAll 行数仍不计 (删号极少, 见 cf-baseline 计量覆盖段)
export const HUB_METHODS = ["fetch", "webSocketMessage", "webSocketClose", "webSocketError", "alarm", "halfHourly", "hxoaWatch", "fileDone", "fileSweep", "mailIn", "mailBatch", "mailPrune", "meterReport", "kick", "wipe"];

/** 给 DO 的入口方法套计量: 每次调用先标入口, 跑完记区间 (墙钟耗时, 小时活跃并集, 冷唤醒, #1406) 并按需落库; 落库失败不影响业务。 */
export function meterHub(cls: { prototype: object }, methods: string[] = HUB_METHODS): void {
  const proto = cls.prototype as Record<string, Fn>;
  const label: Record<string, (args: unknown[]) => string> = {
    fetch: ([req]) => fetchKey(req as Request),
    webSocketMessage: ([, data]) => frameKey(data as string | ArrayBuffer),
    webSocketClose: ([ws, code]) => closeKey(code, ws),
    webSocketError: () => "ws error",
    alarm: () => "alarm",
    halfHourly: () => "cron halfHourly",
  };
  for (const name of methods) {
    const orig = proto[name];
    if (typeof orig !== "function") continue;
    const entry = label[name] ?? (() => `rpc ${name}`);
    proto[name] = async function (this: Hosted, ...args: never[]) {
      installHolds();
      const call = this.meter.enter(entry(args));
      // Worker 捎来的边缘命中数 (#2140) 只记次数, 不占入口区间
      if (name === "fetch") for (const [e, n] of edgeHitsOf(args[0] as unknown as Request)) this.meter.hits.set(e, (this.meter.hits.get(e) ?? 0) + n);
      if (name === "halfHourly") this.meter.hold = true;
      try {
        const out = await inCall(call, () => (orig as (...a: unknown[]) => unknown).apply(this, args));
        if (name === "halfHourly") await this.meter.persist().catch((e: unknown) => console.error("SQL 计量落库失败:", e));
        return out;
      } finally {
        this.meter.span(call);
        // 计量自己写边缘缓存在入口区间之外, 记成持有者 (#1789)
        const own = holds.open("计量落边缘缓存");
        await this.meter.leave().catch((e: unknown) => console.error("SQL 计量落库失败:", e));
        holds.close(own);
        if (name === "halfHourly") this.meter.hold = false;
      }
    } as Fn;
  }
}
