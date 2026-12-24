import type { AopSyncPointId } from "@hx-aioa/protocol";
import type { Core } from "../core";
import type { GrantPoints } from "../ctx/grant-points";
import { ApiFail } from "../http";
import { arrange, chainAccounts } from "./chain";
import { mergeSide } from "./merge";
import { defOf, fail, shortOk, snapshot, type ChainAspect, type RunSpec } from "./run";
import type { AopJp } from "./types";

// 同步切点 (#1168 第 2 块, 设计第 3.8 节 "同步切点只收纯内存切面"): 每条消息都过的路径 (入库前, 推送判定, 触发) 不能多等一拍,
// 组链, 排序, 契约合并与 aop.run 同一套; 切面与 next 都同步返回, 空链与没有插件宿主时直接同步调 core:
type SyncNext = (input?: unknown) => unknown;
type In<P extends AopSyncPointId> = GrantPoints[P]["in"];
type Out<P extends AopSyncPointId> = GrantPoints[P]["out"];
const REPLACE = "replace";
const ASYNC = "同步切点上的切面返回了 Promise (这里只收同步的纯内存切面)";
class SyncViolation extends Error {}
const NO_NEXT: SyncNext = () => {
  throw new Error("replace 切面没有 next");
};
const isThen = (v: unknown): v is PromiseLike<unknown> => typeof (v as { then?: unknown } | null)?.then === "function";
const jpOf = (spec: RunSpec, a: ChainAspect): AopJp => ({ self: { id: a.plugin, ...(a.uid ? { uid: a.uid } : {}) }, ...(spec.subject ? { subject: spec.subject } : {}), signal: new AbortController().signal });

/** 一层同步切面: next 至多跑一次; 出错与不许的短路按第 3.8 节降级 (旧切面的出错照旧外抛, 同 aop.run); 返回 Promise 的当出错。 */
function layer(spec: RunSpec, a: ChainAspect, x: unknown, below: (y: unknown) => unknown): unknown {
  const legacy = !a.mode && !a.writes;
  const mode = a.mode ?? "around";
  let called = false;
  let got: unknown;
  const next: SyncNext = (y?: unknown) => {
    if (!called) {
      called = true;
      got = below(y === undefined ? x : mergeSide(spec, a, "in", x, y, legacy));
    }
    return got;
  };
  let r: unknown;
  try {
    r = a.run(x, (mode === REPLACE ? NO_NEXT : next) as never, jpOf(spec, a));
    if (isThen(r)) {
      (r as Promise<unknown>).then(undefined, () => undefined);
      throw new SyncViolation(ASYNC);
    }
  } catch (e) {
    if (legacy && !(e instanceof SyncViolation)) throw e;
    if (called) return got;
    if (e instanceof ApiFail && mode !== "modify" && shortOk(spec, a, x)) throw e;
    fail(spec, a.plugin, e);
    return next();
  }
  if (mode === REPLACE) return r;
  if (!called) {
    if (mode === "modify" || !shortOk(spec, a, x)) {
      fail(spec, a.plugin, mode === "modify" ? "modify 没调 next" : "入参还归属别的插件, 不许短路");
      return next();
    }
    return r;
  }
  return mergeSide(spec, a, "out", got, r, legacy);
}

/** 跑一条排好的同步链 (单测可直接喂链); observe 切面拿只读快照, 返回值不收, 出错只记。 */
export function runChainSync<I, O>(spec: RunSpec, chain: readonly ChainAspect[], input: I, inner: (x: I) => O): O {
  const live = chain.filter((a) => a.mode !== "observe");
  const at = (i: number, x: unknown): unknown => {
    const a = live[i];
    return a ? layer(spec, a, x, (y) => at(i + 1, y)) : inner(x as I);
  };
  const out = at(0, input) as O;
  for (const a of chain.filter((c) => c.mode === "observe")) {
    try {
      const view = snapshot(out);
      const r = a.run(snapshot(input), (() => view) as never, jpOf(spec, a));
      if (isThen(r)) (r as Promise<unknown>).then(undefined, (e) => fail(spec, a.plugin, e));
    } catch (e) {
      fail(spec, a.plugin, e);
    }
  }
  return out;
}

/** 同步切点运行时: 与 aop.run 同样组链 (主体, reach, 来源段, before / after), 最里层是同步的 core:。 */
export function runSync<P extends AopSyncPointId>(core: Core, point: P, input: In<P>, inner: (x: In<P>) => Out<P>): Out<P> {
  if (!core.l2a) return inner(input);
  const def = defOf(point);
  const { subject, accts } = chainAccounts(core, def, input);
  const raw = (core.l2a.aspects?.(point, accts) ?? []) as unknown as ChainAspect[];
  if (!raw.length) return inner(input);
  const spec: RunSpec = { point, ...(def ? { def } : {}), ...(subject ? { subject } : {}) };
  return runChainSync(spec, arrange(raw, point, def, input), input, inner);
}
