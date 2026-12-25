import type { PDataStore } from "./plugins/pdata";
import { HUB_METHODS } from "./sql-meter-hub";

type Fn = (...args: never[]) => unknown;
// Hub 的 core 与 ctx 不对外 (RPC 只露方法), 包装在运行时按字段取
type Hosted = { core?: { pdata?: PDataStore }; ctx: DurableObjectState };

/**
 * 给 DO 的入口方法套上插件数据的装入与落库 (#1438): 开头还没从 D1 装入 (上次失败过了重试期) 就在 blockConcurrencyWhile 里再装一次,
 * 出口等内存引擎排队的写落 D1; 落库失败只记日志留队列, 不改原返回也不吞原错误。没配 D1 时两步都是空操作。
 */
export function settleHub(cls: { prototype: object }, methods: string[] = HUB_METHODS): void {
  const proto = cls.prototype as Record<string, Fn>;
  for (const name of methods) {
    const orig = proto[name];
    if (typeof orig !== "function") continue;
    proto[name] = async function (this: Hosted, ...args: never[]) {
      const pdata = this.core?.pdata;
      if (pdata?.needsLoad()) await this.ctx.blockConcurrencyWhile(() => pdata.load());
      try {
        return await (orig as (...a: unknown[]) => unknown).apply(this, args);
      } finally {
        await pdata?.settle();
      }
    } as Fn;
  }
}
