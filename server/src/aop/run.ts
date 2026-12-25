import { AOP_POINTS, aopOpDef, type AopOpPoint, type AopPointDef, type AopPointId } from "@hx-aioa/protocol";
import type { Core } from "../core";
import type { GrantPoint, GrantPoints } from "../ctx/grant-points";
import { ApiFail } from "../http";
import { arrange, chainAccounts, type Ranked } from "./chain";
import { aopWarn, claimOf, mergeSide } from "./merge";
import { runSync } from "./sync";
import type { AopJp } from "./types";

// 通用切面运行时 (#578 P1, #1168, 设计 docs/design/aop.md 第 3 节): 业务代码只经 aop.run 调切点, 默认实现是最里层的 core: (inner)
type In<P extends GrantPoint> = GrantPoints[P]["in"];
type Out<P extends GrantPoint> = GrantPoints[P]["out"];
type AnyNext = (input?: any) => Promise<any>;
export type ChainAspect = Ranked & { uid?: string; run: (input: any, next: AnyNext, jp?: AopJp) => unknown };
// claim 覆盖只给单测与插件自定义切点用; 内置切点的 claim 写在登记表
export type RunSpec = { point: string; def?: AopPointDef; subject?: string; claim?: (input: unknown) => readonly string[] };

const DEFS: Readonly<Record<string, AopPointDef>> = AOP_POINTS;
// 登记表与服务端切点类型是同一套键 (CLI 的 agent.dispatch.fail 只在登记表); 漏登记或多登记编不过
type CliPoint = "agent.dispatch.fail";
type Same<T extends [never, never]> = T;
// op.<id>.<段> 是模板切点, 契约按段登记在 AOP_OP_POINTS (op.*.<段>)
export type AopKeysMatch = Same<[Exclude<GrantPoint, AopPointId | AopOpPoint>, Exclude<AopPointId, GrantPoint | CliPoint>]>;
/** 切点的契约: 内置切点查登记表, op 切点按段查模板。 */
export const defOf = (point: string): AopPointDef | undefined => DEFS[point] ?? aopOpDef(point);
const NO_NEXT: AnyNext = () => Promise.reject(new Error("replace 切面没有 next"));
const BUDGET = "超时";
class AopTimeout extends Error {}
/** 同步起跑 (与直调一样的先后), 同步抛错也收成被拒的 Promise。 */
function attempt<T>(fn: () => T | Promise<T>): Promise<T> {
  try {
    return Promise.resolve(fn());
  } catch (e) {
    return Promise.reject(e);
  }
}
const REPLACE = "replace";

/** 只算切面自己的时间: 调 next 时停表, next 落定后接着算; 到点触发 jp.signal 并让切面这一层按超时处理。 */
function clock(ms: number | undefined, ctl: AbortController) {
  let left = ms ?? 0;
  let since = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let fire: (e: Error) => void = () => undefined;
  const timeout = new Promise<never>((_, rej) => (fire = rej));
  timeout.catch(() => undefined);
  const start = () => {
    if (!ms || left <= 0) return;
    since = Date.now();
    timer = setTimeout(() => {
      ctl.abort();
      fire(new AopTimeout(BUDGET));
    }, left);
  };
  const pause = () => {
    if (timer === undefined) return;
    clearTimeout(timer);
    timer = undefined;
    left -= Date.now() - since;
  };
  start();
  return { pause, resume: start, stop: () => (pause(), (left = 0)), race: <T>(p: Promise<T>) => (ms ? Promise.race([p, timeout]) : p) };
}

export function fail(spec: RunSpec, plugin: string, e: unknown): void {
  console.error(`切面 ${plugin} 在 ${spec.point} 上出错, 按第 3.8 节降级:`, e instanceof Error ? e.message : e);
}

/** 一层切面: next 至多跑一次 (再调拿同一个 Promise); 出错, 超时, 不许的短路都降级成用它收到的入参调 next。 */
async function layer(spec: RunSpec, a: ChainAspect, x: unknown, below: (y: unknown) => Promise<unknown>): Promise<unknown> {
  const legacy = !a.mode && !a.writes;
  const mode = a.mode ?? "around";
  const ctl = new AbortController();
  const jp: AopJp = { self: { id: a.plugin, ...(a.uid ? { uid: a.uid } : {}) }, ...(spec.subject ? { subject: spec.subject } : {}), signal: ctl.signal };
  const t = clock(a.budgetMs ?? spec.def?.budgetMs, ctl);
  let called: Promise<unknown> | null = null;
  const next: AnyNext = (y?: unknown) => {
    if (!called) {
      t.pause();
      called = attempt(() => below(y === undefined ? x : mergeSide(spec, a, "in", x, y, legacy)));
      called.then(t.resume, t.resume);
    }
    return called;
  };
  let r: unknown;
  try {
    r = await t.race(attempt(() => a.run(x, mode === REPLACE ? NO_NEXT : next, jp)));
  } catch (e) {
    t.stop();
    // 旧切面的出错照旧往外抛 (现有插件靠它回 403 / 409); 明确拦下 (ApiFail) 算短路, 其余按第 3.8 节: next 前当它不存在, next 后用 next 已给的结果
    if (legacy && !(e instanceof AopTimeout)) throw e;
    if (called) return called;
    if (e instanceof ApiFail && mode !== "modify" && shortOk(spec, a, x)) throw e;
    fail(spec, a.plugin, e);
    return next();
  }
  t.stop();
  if (mode === REPLACE) return r;
  if (!called) {
    if (mode === "modify") {
      fail(spec, a.plugin, "modify 没调 next");
      return next();
    }
    if (!shortOk(spec, a, x)) {
      fail(spec, a.plugin, "入参还归属别的插件, 不许短路");
      return next();
    }
    return r;
  }
  return mergeSide(spec, a, "out", await called, r, legacy);
}

/** 短路只在 claim (入参) 正好只有它自己时合法; 归属取不到时不限 (第 3.4 节, 兼容现有插件)。 */
export function shortOk(spec: RunSpec, a: ChainAspect, x: unknown): boolean {
  const owners = spec.claim ? [...spec.claim(x)] : claimOf(spec.def, x);
  return !owners.length || (owners.length === 1 && owners[0] === a.plugin);
}

export function snapshot<T>(v: T): T {
  try {
    const c = structuredClone(v);
    const freeze = (o: unknown): void => {
      if (typeof o !== "object" || o === null || Object.isFrozen(o)) return;
      Object.freeze(o);
      for (const k of Object.keys(o)) freeze((o as Record<string, unknown>)[k]);
    };
    freeze(c);
    return c;
  } catch {
    return v;
  }
}

/** observe 切面不进链: 链跑完后拿入参与最终结果的只读快照, next() 回最终结果, 返回值不收, 出错只记。 */
async function observe(spec: RunSpec, list: readonly ChainAspect[], input: unknown, out: unknown): Promise<void> {
  const x = snapshot(input);
  const r = Promise.resolve(snapshot(out));
  for (const a of list) {
    const ctl = new AbortController();
    const t = clock(a.budgetMs ?? spec.def?.budgetMs, ctl);
    const jp: AopJp = { self: { id: a.plugin, ...(a.uid ? { uid: a.uid } : {}) }, ...(spec.subject ? { subject: spec.subject } : {}), signal: ctl.signal };
    await t.race(attempt(() => a.run(x, () => r, jp))).catch((e) => fail(spec, a.plugin, e));
    t.stop();
  }
}

/** 跑一条排好的链 (单测可直接喂链); replace 之里的切面不跑, 它出错时才轮到里面。不包多余的 async, 空链与直调 core: 一样快。 */
export function runChain<I, O>(spec: RunSpec, chain: readonly ChainAspect[], input: I, inner: (x: I) => Promise<O>): Promise<O> {
  const live = chain.filter((a) => a.mode !== "observe");
  const reps = live.filter((a) => a.mode === REPLACE);
  if (reps.length > 1) aopWarn(spec.point, reps[1]!.plugin, "与外层的 replace 冲突, 不会运行");
  const at = (i: number, x: unknown): Promise<unknown> => {
    const a = live[i];
    return a ? layer(spec, a, x, (y) => at(i + 1, y)) : inner(x as I);
  };
  const out = at(0, input) as Promise<O>;
  const watch = chain.filter((a) => a.mode === "observe");
  return watch.length ? out.then(async (r) => (await observe(spec, watch, input, r), r)) : out;
}

/** 切点运行时: 链 = 主体账号启用的切面 + 按切点 reach 能进的账号启用的切面 (主体取不到时退回任一账号启用), 按来源段与 before / after 排, 最里层是 inner (core:)。 */
export const aop = {
  points: DEFS,
  runSync,
  run<P extends GrantPoint>(core: Core, point: P, input: In<P>, inner: (x: In<P>) => Promise<Out<P>>): Promise<Out<P>> {
    // 没有插件宿主的 Core (单测, 工具) 只跑 core:
    if (!core.l2a) return inner(input);
    const def = defOf(point);
    const { subject, accts } = chainAccounts(core, def, input);
    const raw = (core.l2a.aspects?.(point, accts) ?? []) as ChainAspect[];
    if (!raw.length) return inner(input);
    const spec: RunSpec = { point, ...(def ? { def } : {}), ...(subject ? { subject } : {}) };
    return runChain(spec, arrange(raw, point, def, input), input, inner);
  },
  /** 这个入参此刻在这个切点上只跑 core: (没有启用的切面); 读副本 (#21337) 据此判能不能在 VPS 照协议的 core 规则答。 */
  bare(core: Core, point: GrantPoint, input: unknown): boolean {
    if (!core.l2a) return true;
    return !(core.l2a.aspects?.(point, chainAccounts(core, defOf(point), input).accts) ?? []).length;
  },
};
