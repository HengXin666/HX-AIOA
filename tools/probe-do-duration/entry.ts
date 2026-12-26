// DO 时长探针的 Worker 入口 (只给 tools/probe-do-duration.mjs 用, 不部署): 原样导出服务端, 再给 Hub 的每个入口与挂起计时, 打到 stdout
import { AsyncLocalStorage } from "node:async_hooks";
import worker, { Hub, HxoaWatcher } from "../../server/src/index";
import { HUB_METHODS } from "../../server/src/sql-meter-hub";

type Fn = (...args: unknown[]) => unknown;
type Scope = { label: string };
const TAG = "@@DOPROBE ";
const scope = new AsyncLocalStorage<Scope>();
let seq = 0;
const begin = (kind: string, label: string): number => {
  const id = ++seq;
  console.log(TAG + JSON.stringify({ b: id, kind, label, t: Date.now() }));
  return id;
};
const end = (id: number, label?: string) => console.log(TAG + JSON.stringify({ e: id, t: Date.now(), ...(label ? { label } : {}) }));

function labelOf(name: string, args: unknown[]): string {
  if (name !== "fetch") return name;
  const req = args[0] as Request;
  const url = new URL(req.url);
  const ws = req.headers.get("Upgrade") === "websocket" ? " ws" : "";
  const wait = url.searchParams.get("wait");
  return `fetch ${req.method} ${url.pathname}${ws}${wait !== null ? ` wait=${wait}` : ""}`;
}

// 入口: 套在计量与落库外面, 区间含它们; 闹钟跑完用计量改过的名字 (alarm <定时名>)
const proto = Hub.prototype as unknown as Record<string, Fn>;
for (const name of HUB_METHODS) {
  const orig = proto[name];
  if (typeof orig !== "function") continue;
  proto[name] = async function (this: { meter: { current(): string } }, ...args: unknown[]) {
    const label = labelOf(name, args);
    const id = begin("event", label);
    try {
      return await scope.run({ label }, () => orig.apply(this, args));
    } finally {
      end(id, name === "alarm" ? this.meter.current() : undefined);
    }
  };
}

// 冷启动: 构造函数里 blockConcurrencyWhile 的初始化 (迁移, 插件数据装入)
class ProbeHub extends Hub {
  constructor(ctx: DurableObjectState, env: ConstructorParameters<typeof Hub>[1]) {
    const bcw = ctx.blockConcurrencyWhile.bind(ctx);
    ctx.blockConcurrencyWhile = <T>(fn: () => Promise<T>) => {
      const id = begin("event", "init");
      return scope.run({ label: "init" }, () => bcw(fn)).finally(() => end(id));
    };
    super(ctx, env);
  }
}

// 挂起: 只记 Hub 入口里发起的 (Worker 侧的定时器与 fetch 不在 scope 里)
const g = globalThis as unknown as Record<string, Fn>;
const live = new Map<unknown, number>();
for (const [set, clear, kind] of [["setTimeout", "clearTimeout", "timeout"], ["setInterval", "clearInterval", "interval"]] as const) {
  const origSet = g[set]!;
  const origClear = g[clear]!;
  g[set] = (fn: unknown, ms?: unknown, ...rest: unknown[]) => {
    const s = scope.getStore();
    if (!s || typeof fn !== "function") return origSet(fn, ms, ...rest);
    const id = begin(kind, s.label);
    let h: unknown;
    h = origSet((...a: unknown[]) => {
      if (kind === "timeout" && live.delete(h)) end(id);
      return (fn as Fn)(...a);
    }, ms, ...rest);
    live.set(h, id);
    return h;
  };
  g[clear] = (h: unknown) => {
    const id = live.get(h);
    if (id !== undefined && live.delete(h)) end(id);
    return origClear(h);
  };
}
const origFetch = g.fetch!;
g.fetch = (...args: unknown[]) => {
  const s = scope.getStore();
  if (!s) return origFetch(...args);
  const id = begin("fetch", s.label);
  return (origFetch(...args) as Promise<unknown>).finally(() => end(id));
};

export { ProbeHub as Hub, HxoaWatcher };
export default worker;
