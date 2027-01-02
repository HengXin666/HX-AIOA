// Web 客户端切面运行 (#578 第 0 节, #2624 起): 只在客户端跑的 ui.* 切点 (协议 AOP_POINTS 里 run: "client") 在这里叠切面;
// 插件与内部源码用同一个 around(jp, next): 可改入参, 改结果, 短路, 整个替换; 先登记的在里层, core: 永远最里层。
// 同步切点 (sync: true) 先做; 异步点要用时再加 runAsync, 不另起一套
import { AOP_POINTS, type AopPointId } from "@hx-aioa/protocol";

export type UiJoinPoint<I> = { point: AopPointId; input: I };
/** 一层切面: 拿到切点与入参, 调 next (可换入参) 得到里层结果, 返回自己的结果; 不调 next 就是短路。 */
export type UiAround<I, O> = (jp: UiJoinPoint<I>, next: (input?: I) => O) => O;
type AnyAround = UiAround<unknown, unknown>;

const chains = new Map<AopPointId, AnyAround[]>();

const clientPoint = (point: AopPointId): boolean => AOP_POINTS[point].run !== "server";

/** 在客户端切点上挂一层切面, 返回注销函数; 切点不是客户端运行的直接报错 (写错 id 不静默)。 */
export function aroundUi<I, O>(point: AopPointId, fn: UiAround<I, O>): () => void {
  if (!clientPoint(point)) throw new Error(`${point} 不是客户端切点`);
  const list = chains.get(point) ?? [];
  list.push(fn as AnyAround);
  chains.set(point, list);
  return () => {
    const cur = chains.get(point);
    const i = cur?.indexOf(fn as AnyAround) ?? -1;
    if (cur && i >= 0) cur.splice(i, 1);
  };
}

/** 跑一个同步客户端切点: 最后登记的切面在最外层, core 在最里层。一层切面抛错只跳过它自己 (插件坏了不挡宿主)。 */
export function runUi<I, O>(point: AopPointId, input: I, core: (input: I) => O): O {
  const list = [...(chains.get(point) ?? [])];
  const at = (i: number, inp: I): O => {
    if (i < 0) return core(inp);
    const fn = list[i] as UiAround<I, O>;
    const next = (x?: I) => at(i - 1, x === undefined ? inp : x);
    try {
      return fn({ point, input: inp }, next);
    } catch (e) {
      console.warn(`切面 ${point} 出错, 跳过这一层`, e);
      return next();
    }
  };
  return at(list.length - 1, input);
}

/** 测试用: 清空某个切点上登记的切面。 */
export function resetUi(point: AopPointId): void {
  chains.delete(point);
}
