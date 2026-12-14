import type { CloudQuotaAccount, CloudQuotaMeter, CloudQuotaReport } from "@hx-aioa/protocol";

type Obj = Record<string, unknown>;

const obj = (v: unknown): Obj => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Obj) : {});
const str = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);

const PAIRS: Array<{ used: string; limit: string; id: string; label: string; unit: CloudQuotaMeter["unit"] }> = [
  { used: "dailyUsed", limit: "dailyLimit", id: "daily", label: "今日额度", unit: "token" },
  { used: "poolUsed", limit: "poolLimit", id: "pool", label: "周期额度", unit: "token" },
  { used: "usedTokens", limit: "limitTokens", id: "tokens", label: "Token 额度", unit: "token" },
  { used: "used", limit: "limit", id: "used", label: "额度", unit: "count" },
  { used: "used", limit: "total", id: "total", label: "总额度", unit: "count" },
  { used: "spent", limit: "budget", id: "budget", label: "预算", unit: "count" },
];
const RESET_KEYS = ["resetAt", "periodEnd", "renewAt", "expiresAt"];
// 同层有几组字段对时各认各的重置时间: dailyUsed 配 dailyResetsAt (BotArk 转发的 Hark /billing/summary)
const OWN_RESET = ["ResetsAt", "ResetAt"];
const prefixOf = (usedKey: string) => usedKey.replace(/Used$/, "");

function resetAt(raw: Obj, usedKey = ""): number | undefined {
  const prefix = prefixOf(usedKey);
  const own = prefix && prefix !== usedKey ? OWN_RESET.map((s) => prefix + s) : [];
  for (const key of [...own, ...RESET_KEYS]) {
    const n = num(raw[key]);
    if (n !== undefined) return n < 1e12 ? n * 1000 : n;
    const s = str(raw[key]);
    if (s) {
      const t = Date.parse(s);
      if (Number.isFinite(t)) return t;
    }
  }
  return undefined;
}

function collect(value: unknown, out: CloudQuotaMeter[], depth = 0): void {
  if (depth > 8 || value === null || value === undefined) return;
  if (Array.isArray(value)) {
    for (const item of value) collect(item, out, depth + 1);
    return;
  }
  if (typeof value !== "object") return;
  const raw = value as Obj;
  for (const pair of PAIRS) {
    const used = num(raw[pair.used]);
    const limit = num(raw[pair.limit]);
    if (used === undefined || limit === undefined || limit <= 0) continue;
    const id = pair.id;
    if (out.some((m) => m.id === id && m.used === used && m.limit === limit)) continue;
    const reset = resetAt(raw, pair.used);
    out.push({ id, label: pair.label, used, limit, unit: pair.unit, percent: Math.min(100, Math.round((used / limit) * 100)), ...(reset !== undefined ? { resetAt: reset } : {}) });
  }
  for (const [key, item] of Object.entries(raw)) {
    if (typeof item === "object" && item !== null) collect(item, out, depth + 1);
    else if (typeof item === "number" && /(percent|ratio)$/i.test(key) && item >= 0 && item <= 100) {
      // ratio 是 0 到 1 的小数, 换成百分比; 同名但数值不同的各留一条
      const pct = Math.round(/ratio$/i.test(key) && item <= 1 ? item * 100 : item);
      const id = key.replace(/(percent|ratio)$/i, "").toLowerCase() || "percent";
      if (!out.some((m) => m.id === id && m.used === pct)) out.push({ id, label: "使用率", used: pct, limit: 100, unit: "percent", percent: pct });
    }
  }
}

export function normalizeMeters(raw: unknown): CloudQuotaMeter[] {
  const out: CloudQuotaMeter[] = [];
  collect(raw, out);
  return out;
}

export function normalizeQuotaAccount(raw: unknown): CloudQuotaAccount {
  const root = obj(raw);
  const accountId = str(root.accountId);
  const name = str(root.name) || str(root.displayName);
  const label = name ? { name } : {};
  if (root.error) {
    const error = obj(root.error);
    return { accountId, ...label, meters: [], error: str(error.message) || str(root.error) || "额度查询失败" };
  }
  return { accountId, ...label, meters: normalizeMeters(root.quota ?? raw) };
}

export function normalizeQuotaReport(raw: unknown): CloudQuotaReport {
  const root = obj(raw);
  const rows = Array.isArray(root.quotas)
    ? root.quotas
    : root.accountId
      ? [root]
      : root.quota !== undefined || root.meters !== undefined || Object.keys(root).some((key) => /used|limit/i.test(key))
        ? [{ accountId: "default", quota: root.quota ?? root }]
        : [];
  // 失败的账号即使没有 accountId 也留着, 让界面能看到哪条出错
  const accounts = rows.map(normalizeQuotaAccount).filter((a) => a.accountId || a.error);
  const totals = new Map<string, CloudQuotaMeter>();
  for (const account of accounts) {
    for (const meter of account.meters) {
      const prev = totals.get(meter.id);
      if (!prev) {
        totals.set(meter.id, { ...meter });
        continue;
      }
      // 百分比不能相加, 取最高的那个 (最接近用完的账号)
      if (meter.unit === "percent") {
        if (meter.used > prev.used) totals.set(meter.id, { ...meter });
        continue;
      }
      const used = prev.used + meter.used;
      const limit = prev.limit + meter.limit;
      totals.set(meter.id, { ...prev, used, limit, percent: limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : undefined });
    }
  }
  return { accounts, totals: [...totals.values()] };
}