// 路由注册表 (#1194): 路径模板只在这里编成正则; 按方法与 "分桶段" 分桶 (建表时挑平均最省的那一段,
// 内核表是 /api/v1/<这一段>, 外接令牌表是 /api/v1/ctx/<这一段>), 一次请求只试同桶与该段是变量的路由,
// 两者按登记顺序合并, 命中结果与整表顺序扫一致。
const ANY = "*";
const NONE = "";
const SEP = " ";
const MAX_SPLIT_SEG = 6;

/** 路径常量里的 {x} 段变成捕获组。 */
export function compilePath(path: string): RegExp {
  return new RegExp(`^${path.replace(/\{[^}]+\}/g, "([^/]+)")}$`);
}

type Entry = { method: string; path: string; re: RegExp };
export type RouteHit<T> = { route: T; m: RegExpExecArray; params: string[] };

/** 第 i 段 ("/" 分隔, 开头空串是第 0 段), 没有这一段为 undefined; 不切数组, 分发热路径上省一次分配。 */
function segAt(path: string, i: number): string | undefined {
  let start = 0;
  for (let k = 0; k < i; k++) {
    const at = path.indexOf("/", start);
    if (at < 0) return undefined;
    start = at + 1;
  }
  const end = path.indexOf("/", start);
  return end < 0 ? path.slice(start) : path.slice(start, end);
}

// 变量段不跨 "/", 能匹配的请求段数与模板相同, 所以模板这一段是字面量时只有这一段相同的请求才可能命中
function keyOf(path: string, at: number): string {
  for (let i = 0; i <= at; i++) if (segAt(path, i)?.includes("{")) return ANY;
  return segAt(path, at) ?? NONE;
}

// 分桶段: 让一次请求平均要试的路由最少的那一段 (同桶大小的平方和 / 总数, 加上该段是变量的条数)
function splitAt(list: readonly Entry[]): number {
  let best = 1;
  let bestCost = Infinity;
  for (let i = 1; i <= MAX_SPLIT_SEG; i++) {
    const sizes = new Map<string, number>();
    for (const r of list) {
      const k = keyOf(r.path, i);
      sizes.set(k, (sizes.get(k) ?? 0) + 1);
    }
    const any = sizes.get(ANY) ?? 0;
    let sq = 0;
    for (const [k, v] of sizes) if (k !== ANY) sq += v * v;
    const cost = sq / Math.max(1, list.length) + any;
    if (cost < bestCost) [best, bestCost] = [i, cost];
  }
  return best;
}

export class RouteTable<T extends Entry> {
  private readonly at: number;
  private readonly order = new Map<T, number>();
  private readonly buckets = new Map<string, T[]>();
  private readonly merged = new Map<string, T[]>();

  constructor(list: readonly T[]) {
    this.at = splitAt(list);
    list.forEach((r, i) => {
      this.order.set(r, i);
      const k = r.method + SEP + keyOf(r.path, this.at);
      const b = this.buckets.get(k);
      if (b) b.push(r);
      else this.buckets.set(k, [r]);
    });
  }

  /** 这个方法与路径要试的路由, 按登记顺序; 只给登记过的段缓存, 任意请求路径撑不大缓存。 */
  candidates(method: string, pathname: string): T[] {
    const id = method + SEP + (segAt(pathname, this.at) ?? NONE);
    const hit = this.merged.get(id);
    if (hit) return hit;
    const own = this.buckets.get(id);
    const any = this.buckets.get(method + SEP + ANY) ?? [];
    if (!own) return any;
    const c = [...own, ...any].sort((a, b) => this.order.get(a)! - this.order.get(b)!);
    this.merged.set(id, c);
    return c;
  }

  find(method: string, pathname: string): RouteHit<T> | null {
    for (const route of this.candidates(method, pathname)) {
      const m = route.re.exec(pathname);
      if (m) return { route, m, params: m.slice(1) };
    }
    return null;
  }
}
