import { edgeHitsOf } from "./bus/edge-read";
import type { SqlMeter } from "./sql-meter";
import { fetchKey, frameKey, inCall } from "./sql-meter-day";
import { holds, installHolds } from "./sql-meter-hold";

type Fn = (...args: never[]) => unknown;
type Hosted = { meter: SqlMeter };

// 关闭码分桶 (#1165): 1000 正常, 1001 走开 (部署, 关页), 1006 异常断开, 4xxx 本服务自定的
const closeKey = (code: unknown) => `ws close ${typeof code === "number" ? code : "?"}`;
// kick / wipe 也是 RPC 入口 (#1344): 不套计量时它们唤醒的 init 读写会记到上一个入口名下, wipe 的 deleteAll 行数仍不计 (删号极少, 见 cf-baseline 计量覆盖段)
export const HUB_METHODS = ["fetch", "webSocketMessage", "webSocketClose", "webSocketError", "alarm", "halfHourly", "hxoaWatch", "fileDone", "fileSweep", "mailIn", "mailBatch", "mailPrune", "meterReport", "kick", "wipe"];

/** 给 DO 的入口方法套计量: 每次调用先标入口, 跑完记区间 (墙钟耗时, 小时活跃并集, 冷唤醒, #1406) 并按需落库; 落库失败不影响业务。 */
export function meterHub(cls: { prototype: object }, methods: string[] = HUB_METHODS): void {
  const proto = cls.prototype as Record<string, Fn>;
  const label: Record<string, (args: unknown[]) => string> = {
    fetch: ([req]) => fetchKey(req as Request),
    webSocketMessage: ([, data]) => frameKey(data as string | ArrayBuffer),
    webSocketClose: ([, code]) => closeKey(code),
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
