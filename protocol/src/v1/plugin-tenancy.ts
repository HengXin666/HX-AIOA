// 插件的使用范围与数据归属 (#198, #200): 所有插件 (官方与私有) 一律按账号独享
// 每个账号 (主人与每个子号) 自己启用, 自己配置, 数据只归自己; 没有仅主人可用的插件, 也没有子号只读的共用数据
// 清单只能写 {"audience": "all", "data": "own"}; 写别的市场 CI 与服务端放行都报错
export const TENANCY_AUDIENCES = ["all"] as const;
export const TENANCY_DATA = ["own"] as const;
export type TenancyAudience = (typeof TENANCY_AUDIENCES)[number];
export type TenancyData = (typeof TENANCY_DATA)[number];
export type PluginTenancy = { audience: TenancyAudience; data: TenancyData };
export const TENANCY_FIELD = "tenancy";
/** 唯一合法的声明。 */
export const TENANCY_PER_ACCOUNT: PluginTenancy = { audience: "all", data: "own" };
const TENANCY_JSON = JSON.stringify(TENANCY_PER_ACCOUNT).replace(/,/g, ", ").replace(/:/g, ": ");
export const ERR_TENANCY = `插件一律按账号独享 (每个账号自己启用, 自己配置, 数据归自己): ${TENANCY_FIELD} 只能写 ${TENANCY_JSON}`;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const TENANCY_KEYS = ["audience", "data"];

/** tenancy 字段的格式; 没写返回 null (要不要必填由 checkManifest 判断)。 */
export function tenancyError(raw: Record<string, unknown>): string | null {
  const t = raw[TENANCY_FIELD];
  if (t === undefined) return null;
  if (!isObj(t)) return ERR_TENANCY;
  const extra = Object.keys(t).find((k) => !TENANCY_KEYS.includes(k));
  if (extra) return `${ERR_TENANCY}, 不认识 ${extra}`;
  if (t.audience !== TENANCY_PER_ACCOUNT.audience || t.data !== TENANCY_PER_ACCOUNT.data) return `${ERR_TENANCY}, 现在写的是 ${JSON.stringify(t)}`;
  return null;
}

export const sameTenancy = (a: PluginTenancy | undefined, b: PluginTenancy | undefined): boolean => !!a && !!b && a.audience === b.audience && a.data === b.data;

/** 详情页与 CI 报告上的一句话; 没声明返回 "未声明"。 */
export function tenancyLabel(t: PluginTenancy | undefined): string {
  return t ? "每个账号独享 · 自己启用, 自己配置, 数据归自己" : "未声明";
}
