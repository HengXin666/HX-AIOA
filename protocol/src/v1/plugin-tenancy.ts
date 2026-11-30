// 插件的使用范围与数据归属 (#198): 清单里一眼看出谁能用, 数据归谁; 市场 CI, 服务端放行与运行时按它判断
// audience: owner 仅主人能放行与启用 (子号调接口 403); all 子号也能用
// data: own 每个账号只碰自己的数据 (服务端插件 scope "account", pdata 按账号隔离);
//       shared 共用主人 (部署) 的一份数据 (服务端插件 scope "owner", 只看主人的启用), 只有带服务端代码的插件能写
// members: audience all 且 data shared 时必填, 子号对共用数据能 read 还是 write
export const TENANCY_AUDIENCES = ["owner", "all"] as const;
export const TENANCY_DATA = ["own", "shared"] as const;
export const TENANCY_MEMBERS = ["read", "write"] as const;
export type TenancyAudience = (typeof TENANCY_AUDIENCES)[number];
export type TenancyData = (typeof TENANCY_DATA)[number];
export type TenancyMembers = (typeof TENANCY_MEMBERS)[number];
export type PluginTenancy = { audience: TenancyAudience; data: TenancyData; members?: TenancyMembers };
export const TENANCY_FIELD = "tenancy";

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const inList = (v: unknown, list: readonly string[]) => typeof v === "string" && list.includes(v);
const TENANCY_KEYS = ["audience", "data", "members"];

/** tenancy 字段的格式与组合; 没写返回 null (要不要必填由 checkManifest 判断)。 */
export function tenancyError(raw: Record<string, unknown>): string | null {
  const t = raw[TENANCY_FIELD];
  if (t === undefined) return null;
  if (!isObj(t)) return `${TENANCY_FIELD} 必须是对象, 如 {"audience": "all", "data": "own"}`;
  const extra = Object.keys(t).find((k) => !TENANCY_KEYS.includes(k));
  if (extra) return `${TENANCY_FIELD} 只能写 ${TENANCY_KEYS.join(", ")}, 不认识 ${extra}`;
  if (!inList(t.audience, TENANCY_AUDIENCES)) return `${TENANCY_FIELD}.audience 只能是 ${TENANCY_AUDIENCES.join(" / ")}`;
  if (!inList(t.data, TENANCY_DATA)) return `${TENANCY_FIELD}.data 只能是 ${TENANCY_DATA.join(" / ")}`;
  const needMembers = t.audience === "all" && t.data === "shared";
  if (needMembers && !inList(t.members, TENANCY_MEMBERS)) return `${TENANCY_FIELD}: 子号共用主人的数据时要写 members (${TENANCY_MEMBERS.join(" / ")})`;
  if (!needMembers && t.members !== undefined) return `${TENANCY_FIELD}.members 只在 audience "all" 且 data "shared" 时写`;
  if (t.data === "shared" && raw.server !== true) return `${TENANCY_FIELD}.data "shared" 只给带服务端代码的插件 ("server": true); 通用数据 (pdata) 按账号隔离, 写 "own"`;
  return null;
}

export const sameTenancy = (a: PluginTenancy | undefined, b: PluginTenancy | undefined): boolean =>
  !!a && !!b && a.audience === b.audience && a.data === b.data && a.members === b.members;

/** 服务端插件宿主的 scope 与声明对应: shared = 部署级 (owner), own = 按账号 (account)。 */
export const scopeOfTenancy = (t: PluginTenancy): "owner" | "account" => (t.data === "shared" ? "owner" : "account");

const AUDIENCE_LABEL: Record<TenancyAudience, string> = { owner: "仅主人", all: "所有账号" };
const DATA_LABEL: Record<TenancyData, string> = { own: "每人自己的数据", shared: "共用主人的数据" };
const MEMBERS_LABEL: Record<TenancyMembers, string> = { read: "子号只读", write: "子号可写" };

/** 详情页与 CI 报告上的一句话, 如 "所有账号 · 共用主人的数据 (子号只读)"; 没声明返回 "未声明"。 */
export function tenancyLabel(t: PluginTenancy | undefined): string {
  if (!t) return "未声明";
  const tail = t.members ? ` (${MEMBERS_LABEL[t.members]})` : "";
  return `${AUDIENCE_LABEL[t.audience]} · ${DATA_LABEL[t.data]}${tail}`;
}
