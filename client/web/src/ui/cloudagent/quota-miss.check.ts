// 额度队列失败不放大自测 (#1625): node --import tsx client/web/src/ui/cloudagent/quota-miss.check.ts (不进应用包)
// 照 quotaQueue.ts 两个 hook 的取法 (sweep 按批补齐过期的, fetchOne 取单个) 模拟部署窗口: 服务先回 503, 之后恢复。
import { CLOUD_QUOTA_WATCH_MS, cloudQuotaDue, type CloudAccountQuota } from "@hx-aioa/protocol";
import { loadBatch, loadOne, readCache, saveEntry, sweepBatches, type QuotaEntry } from "./quotaBus";

let n = 0;
const failed: string[] = [];
function ok(cond: unknown, what: string): void {
  n++;
  console.log(`${cond ? "ok" : "not ok"} ${n} - ${what}`);
  if (!cond) failed.push(what);
}
const store = new Map<string, string>();
Object.assign(globalThis, { sessionStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) } });
let now = 1_800_000_000_000;
Date.now = () => now;

// 同 core/auth.ts 的 ApiError: 状态码 + 服务端回的 code
class Fail extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly code?: string,
  ) {
    super(message);
  }
}
const quota = (id: string, used: number): CloudAccountQuota => ({ accountId: id, meters: [{ key: "day", label: "今日", used, limit: 100 }] }) as unknown as CloudAccountQuota;

// 假服务: down 时整批请求回 503 (部署时 Hub 回的), 否则每个账号给读数; bad 里的账号由网关回它自己的错
let down = false;
let calls = 0;
const bad = new Set<string>();
const fetchBatch = async (_gw: string, ids: readonly string[]) => {
  calls++;
  if (down) throw new Fail(503, "服务正在更新, 请稍后重试", "unavailable");
  return new Map<string, CloudAccountQuota | Error>(ids.map((id) => [id, bad.has(id) ? new Error("云端接口返回 403") : quota(id, 10)]));
};
const fetchOne = async (_gw: string, id: string) => {
  calls++;
  if (down) throw new Fail(503, "服务正在更新, 请稍后重试", "unavailable");
  if (bad.has(id)) throw new Fail(502, "云端接口返回 403", "cloud_agent");
  return quota(id, 20);
};

// 一个界面 (不在看): 内存里的条目 + 照 hook 的 sweep
function view(gw: string, ids: string[]) {
  const mem: Record<string, QuotaEntry> = { ...readCache(gw) };
  const run = async (batch: string[]) => {
    const { entries, missed } = await loadBatch(gw, batch, fetchBatch, (id) => mem[id]);
    Object.assign(mem, entries);
    return !missed;
  };
  const sweep = () => sweepBatches(ids.filter((id) => cloudQuotaDue(mem[id]?.at, Date.now(), false)), run, () => true);
  return { mem, sweep };
}

const ids = Array.from({ length: 20 }, (_, i) => `acc-${i}`);

// 1. 部署窗口里一次整批失败: 不再一路扫完全部账号, 也不按账号写进共用缓存
{
  const gw = "gw-deploy";
  down = true;
  calls = 0;
  const v = view(gw, ids);
  await v.sweep();
  ok(calls === 1, `整批失败后这一轮停下, 只发 1 个请求 (实际 ${calls} 个)`);
  ok(Object.keys(readCache(gw)).length === 0, `失败不进共用缓存 (实际缓存了 ${Object.keys(readCache(gw)).length} 个账号)`);
  ok(ids.every((id) => v.mem[id] === undefined || v.mem[id]!.q === null), "没读到过的账号界面上是取不到");

  // 服务恢复, 原有的 10 分钟定时到点: 全部账号照常算过期重取, 拿到读数
  down = false;
  now += CLOUD_QUOTA_WATCH_MS;
  calls = 0;
  await v.sweep();
  ok(ids.every((id) => v.mem[id]?.q), `恢复后下一次到点全部拿到读数 (拿到 ${ids.filter((id) => v.mem[id]?.q).length} / ${ids.length})`);
  ok(calls === Math.ceil(ids.length / 8), "恢复后按批取, 请求数同正常");
  // 新开的界面 (另一个页面) 读共用缓存, 看到的是读数不是错
  const w = view(gw, ids);
  ok(ids.every((id) => w.mem[id]?.q), "别的界面读共用缓存也是读数");
}

// 2. 有上次读数的账号: 部署窗口里单个失败, 界面沿用上次读数, 缓存时刻不变
{
  const gw = "gw-keep";
  const before = saveEntry(gw, "a", quota("a", 5));
  now += 60_000;
  down = true;
  const e = await loadOne(gw, "a", fetchOne, before);
  ok(e.q !== null, "单个失败时沿用上次读数");
  ok(readCache(gw).a?.at === before.at && readCache(gw).a?.q, "共用缓存里的读数和时刻不变");
  down = false;
}

// 3. 网关回了这个账号自己的错: 照旧按账号缓存 (行为不变, 不加请求)
{
  const gw = "gw-bad";
  bad.add("x");
  const v = view(gw, ["x", "y"]);
  await v.sweep();
  ok(readCache(gw).x?.q === null && readCache(gw).x?.why === "云端接口返回 403", "单项 failed 照旧缓存");
  ok(readCache(gw).y?.q, "同批别的账号照常");
  const e = await loadOne(gw, "z", async (g, id) => (bad.add(id), fetchOne(g, id)), undefined);
  ok(e.q === null && readCache(gw).z?.at === now, "单个请求网关回 cloud_agent 错, 照旧缓存");
  bad.clear();
}

console.log(`# pass ${n - failed.length}\n# fail ${failed.length}`);
if (failed.length) throw new Error(`失败 ${failed.length} 项`);
